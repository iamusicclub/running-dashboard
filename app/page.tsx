"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import RunNotes from "./components/RunNotes";
import WeeklyVolume from "./components/WeeklyVolume";
import JournalChart from "./components/JournalChart";
import StravaRunAssessment from "./components/StravaRunAssessment";
import { summariseStravaRun } from "../lib/strava-run-summary";
import WorkoutSplitEditor, {
  blockDraft,
  parseBlock,
  type BlockDraft,
} from "./components/WorkoutSplitEditor";
import {
  blockKinds,
  checkedPlan,
  describeTarget,
  type WorkoutBlock,
  type AssessmentPlan,
} from "../lib/workout-plan";
import {
  assessTrend,
  duration,
  editableDistance,
  formatNumber,
  fullDate,
  labelType,
  paceBand,
  paceText,
  perKm,
  progress,
  sessionTypes,
  shortDate,
  shiftDay,
  trendDescriptions,
  ukDay,
  withEdit,
  type Assessment,
  type Metric,
  type PlanEdit,
  type Point,
  type SessionType,
  type TrainingWeek,
  type Trend,
} from "../lib/journal";
import {
  matchTrainingWeek,
  type MatchablePlannedSession,
  type MatchableRun,
} from "../lib/session-matching";
import type {
  StravaAssessmentStatus,
  StravaRun,
  StravaSplit,
} from "../lib/strava-activity";

const editsKey = "run-journal-plan-edits-v1";
const notesKey = "run-journal-run-notes-v1";
const syncInterval = 30 * 60 * 1000;
const metricOptions = {
  pace: "Pace",
  heart: "Heart rate",
  elevation: "Elevation",
};
const trendOptions = {
  speed: "Speed",
  aerobic: "Aerobic fitness",
  distance: "Distance",
};
const displays = {
  pace: paceText,
  heart: (value: number) => Math.round(value) + " bpm",
  elevation: (value: number) => Math.round(value) + " m",
};
type StravaDetail = {
  run: StravaRun;
  splits: StravaSplit[];
  canAssess: boolean;
  assessmentStatus: StravaAssessmentStatus;
  athleteId: number | null;
};
type PlanDraft = Omit<PlanEdit, "blocks" | "description"> & {
  description: string;
  blocks: BlockDraft[];
};

function plannedBlocksLabel(blocks: WorkoutBlock[]) {
  return blocks
    .map((block) => {
      const pace = block.target.pace?.map(paceText);
      const target = pace
        ? ` at ${pace[0] === pace[1] ? pace[0] : pace.join("–")}/km`
        : "";
      const recovery = block.recovery
        ? `, ${describeTarget(block.recovery)} recovery`
        : "";
      return `${blockKinds[block.kind]} ${block.repeats > 1 ? `${block.repeats} × ` : ""}${describeTarget(block.target)}${target}${recovery}`;
    })
    .join(" · ");
}

function Controls({
  label,
  options,
  value,
  set,
}: {
  label: string;
  options: Record<string, string>;
  value: string;
  set: (value: string) => void;
}) {
  return (
    <div className="segmented" aria-label={label}>
      {Object.entries(options).map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => set(key)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Narrative({
  label,
  assessment,
}: {
  label: string;
  assessment: Assessment;
}) {
  return (
    <aside className="narrative" aria-label={label}>
      <p className="label">{label}</p>
      <h3>{assessment.title}</h3>
      <p>{assessment.evidence}</p>
      <p>{assessment.meaning}</p>
      <p className="takeaway">
        <strong>What to check next</strong> {assessment.next}
      </p>
    </aside>
  );
}

function Metrics({ metres, seconds }: { metres: number; seconds: number }) {
  const pace = perKm(metres, seconds);
  return (
    <dl className="metrics">
      <div>
        <dt>Distance</dt>
        <dd>
          {formatNumber(metres / 1000)} <small>km</small>
        </dd>
      </div>
      <div>
        <dt>Avg pace</dt>
        <dd>
          {pace === null ? "—" : paceText(pace)} <small>/km</small>
        </dd>
      </div>
      <div>
        <dt>Moving time</dt>
        <dd>{duration(seconds)}</dd>
      </div>
    </dl>
  );
}

function stored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

async function getData<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const result = (await response.json()) as T & { error?: string };
  if (!response.ok)
    throw new DataError(result.error ?? "The request failed.", response.status);
  return result;
}

class DataError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function statusMessage(error: unknown) {
  return error instanceof Error ? error.message : "The request failed.";
}

function planPace(session: MatchablePlannedSession) {
  const band = paceBand(session.targetPaceText);
  if (!band) return session.targetPaceText ?? "—";
  return (
    (band[0] === band[1] ? paceText(band[0]) : band.map(paceText).join("–")) +
    " /km"
  );
}

function matchingRun(run: StravaRun): MatchableRun {
  return {
    id: String(run.id),
    name: run.name,
    date: run.date,
    distance: (run.distanceMeters / 1000).toFixed(2),
    time: duration(run.movingSeconds),
    runType: "",
    avgHr: run.averageHeartRate?.toString() ?? "",
    elevation: run.ascentMetres?.toString() ?? "",
    source: "strava",
    distanceMeters: run.distanceMeters,
    movingTimeSeconds: run.movingSeconds,
    paceSecondsPerKm: perKm(run.distanceMeters, run.movingSeconds),
    averageHeartrate: run.averageHeartRate,
    workoutType: run.workoutType,
  };
}

function plannedDuration(session: MatchablePlannedSession) {
  if (!["easy", "recovery", "steady", "long-run"].includes(session.sessionType)) return null;
  const durationMatch = session.rawText.match(/^\s*(\d{1,3})(?:\s*(?:[-–—/]|to)\s*(\d{1,3}))?\s*(?:minutes?|mins?)\b/i);
  if (!durationMatch) return null;
  const first = Number(durationMatch[1]) * 60;
  const last = Number(durationMatch[2] ?? durationMatch[1]) * 60;
  return first > 0 && last >= first && last <= 28800 ? [first, last] as const : null;
}

function assessmentStatusText(detail: StravaDetail | undefined, error: string) {
  if (!detail)
    return error
      ? "Activity details are unavailable."
      : "Loading activity details…";
  if (detail.assessmentStatus === "ready")
    return "Loading the training plan for your assessment…";
  if (detail.assessmentStatus === "account-mismatch")
    return "This Strava account does not match the athlete configured for AI assessments.";
  if (detail.assessmentStatus === "owner-unavailable")
    return "Strava did not return an owner for this activity.";
  return "AI assessment needs an OpenAI API key and athlete ID in the hosting settings.";
}

const localType = (type: string): SessionType =>
  Object.hasOwn(sessionTypes, type) ? (type as SessionType) : "other";
const activityConsent =
  "Connecting shows your recent Strava runs, dates, pace, heart rate and elevation. The dashboard fetches these from Strava while open. For the configured account, workout metrics and planned targets go to OpenAI for assessments. You can disconnect here or revoke access in Strava.";

export default function HomePage() {
  const [weeks, setWeeks] = useState<TrainingWeek[]>([]);
  const [planError, setPlanError] = useState("");
  const [planLoaded, setPlanLoaded] = useState(false);
  const [edits, setEdits] = useState<Record<string, PlanEdit>>({});
  const [weekOffset, setWeekOffset] = useState(0);
  const [connected, setConnected] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [stravaRuns, setStravaRuns] = useState<StravaRun[]>([]);
  const [stravaId, setStravaId] = useState("");
  const [stravaDetail, setStravaDetail] = useState<StravaDetail>();
  const [stravaAssessments, setStravaAssessments] = useState<
    Record<string, Assessment>
  >({});
  const [planForRun, setPlanForRun] = useState<Record<number, string>>({});
  const saveAssessment = useCallback((key: string, result: Assessment) => {
    setStravaAssessments((previous) =>
      Object.fromEntries([
        ...Object.entries(previous).slice(-39),
        [key, result],
      ]),
    );
  }, []);
  const [syncStatus, setSyncStatus] = useState("");
  const [stravaError, setStravaError] = useState("");
  const [metric, setMetric] = useState<Metric>("pace");
  const [trend, setTrend] = useState<Trend>("distance");
  const [range, setRange] = useState(6);
  const editor = useRef<HTMLDialogElement>(null);
  const [editingSession, setEditingSession] = useState<MatchablePlannedSession | null>(null);
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [runNotes, setRunNotes] = useState<Record<string, string>>({});
  const [editError, setEditError] = useState("");
  const syncRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const lastAttempt = useRef(0);
  const today = ukDay(new Date());

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setEdits(stored<Record<string, PlanEdit>>(editsKey, {}));
    setRunNotes(stored<Record<string, string>>(notesKey, {}));
    if (params.get("strava") === "failed") {
      setStravaError(
        "The Strava connection did not complete. You can try again.",
      );
    }
    const controller = new AbortController();
    getData<{ weeks: TrainingWeek[] }>("/api/training-plan", {
      signal: controller.signal,
    })
      .then((data) => {
        setWeeks(data.weeks ?? []);
        setPlanLoaded(true);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setPlanError(statusMessage(error));
          setPlanLoaded(true);
        }
      });
    getData<{ connected: boolean }>("/api/strava/sync", {
      signal: controller.signal,
    })
      .then((data) => setConnected(data.connected))
      .catch((error) => {
        if (!controller.signal.aborted) setStravaError(statusMessage(error));
      });
    return () => controller.abort();
  }, []);

  const sync = useCallback(async (force = false) => {
    if (
      syncRequest.current ||
      (!force && Date.now() - lastAttempt.current < syncInterval)
    )
      return;
    const controller = new AbortController();
    syncRequest.current = controller;
    lastAttempt.current = Date.now();
    setSyncStatus("Checking for new runs…");
    setStravaError("");
    try {
      const data = await getData<{
        runs: StravaRun[];
        historyTruncated: boolean;
      }>("/api/strava/sync", {
        method: "POST",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setStravaRuns(data.runs);
      setHistoryLoaded(true);
      setHistoryTruncated(data.historyTruncated);
      setStravaId((previous) =>
        data.runs.some((run) => String(run.id) === previous)
          ? previous
          : String(data.runs[0]?.id ?? ""),
      );
      setSyncStatus(
        `Updated ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof DataError && error.status === 401) {
        setConnected(false);
        setHistoryLoaded(false);
        setHistoryTruncated(false);
        setStravaRuns([]);
        setStravaAssessments({});
        setStravaDetail(undefined);
      }
      setStravaError(statusMessage(error));
      setSyncStatus("");
    } finally {
      if (syncRequest.current === controller) syncRequest.current = null;
    }
  }, []);

  useEffect(() => {
    if (!connected) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void sync();
    };
    onVisible();
    const interval = window.setInterval(onVisible, syncInterval);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [connected, sync]);

  useEffect(() => {
    setStravaDetail(undefined);
    if (!connected || !stravaId) return;
    const controller = new AbortController();
    detailRequest.current = controller;
    getData<StravaDetail>(
      `/api/strava/sync?activity=${encodeURIComponent(stravaId)}`,
      { method: "POST", signal: controller.signal },
    )
      .then((data) => {
        if (!controller.signal.aborted) setStravaDetail(data);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof DataError && error.status === 401) {
          setConnected(false);
          setHistoryLoaded(false);
          setHistoryTruncated(false);
          setStravaRuns([]);
          setStravaAssessments({});
        }
        if (error instanceof DataError && error.status === 404) {
          const remaining = stravaRuns.filter(
            (run) => String(run.id) !== stravaId,
          );
          setStravaRuns(remaining);
          setStravaId(String(remaining[0]?.id ?? ""));
        }
        setStravaError(statusMessage(error));
      });
    return () => controller.abort();
  }, [connected, stravaId, stravaRuns]);

  async function disconnect() {
    syncRequest.current?.abort();
    detailRequest.current?.abort();
    try {
      await getData("/api/strava/connect", { method: "DELETE" });
      setConnected(false);
      setHistoryLoaded(false);
      setHistoryTruncated(false);
      setStravaRuns([]);
      setStravaId("");
      setStravaAssessments({});
      setPlanForRun({});
      setStravaDetail(undefined);
      setSyncStatus("");
      setStravaError("");
    } catch (error) {
      setStravaError(statusMessage(error));
    }
  }

  const currentWeek = weeks.findIndex(
    (week) => week.weekStartingDate <= today && week.weekEndingDate >= today,
  );
  const defaultWeek =
    currentWeek >= 0
      ? currentWeek
      : Math.max(
          0,
          weeks.findLastIndex((week) => week.weekEndingDate < today),
        );
  const weekIndex = Math.max(
    0,
    Math.min(weeks.length - 1, defaultWeek + weekOffset),
  );
  const week = weeks[weekIndex];
  const sessions = useMemo(
    () =>
      (week?.sessions ?? []).map((session) =>
        withEdit(session, edits[session.id]),
      ),
    [week, edits],
  );
  const runsByDate = useMemo(() => {
    const grouped = new Map<string, MatchableRun[]>();
    for (const run of stravaRuns) {
      const day = grouped.get(run.date) ?? [];
      day.push(matchingRun(run));
      grouped.set(run.date, day);
    }
    return grouped;
  }, [stravaRuns]);

  const matchesByWeek = useMemo(
    () =>
      new Map(
        weeks.map((week) => {
          const runs = Array.from(
            { length: 7 },
            (_, day) =>
              runsByDate.get(shiftDay(week.weekStartingDate, day)) ?? [],
          ).flat();
          const planned = week.sessions.map((session) =>
            withEdit(session, edits[session.id]),
          );
          return [week.id, matchTrainingWeek(planned, runs)];
        }),
      ),
    [weeks, runsByDate, edits],
  );
  const matched = week ? (matchesByWeek.get(week.id) ?? []) : [];
  const earliestVisibleRun = stravaRuns.at(-1)?.date;
  const oldestWeek = shiftDay(today, -(26 * 7 - 1));
  const weekHasHistory =
    historyLoaded &&
    !!week &&
    week.weekStartingDate >= oldestWeek &&
    (!historyTruncated ||
      (!!earliestVisibleRun && week.weekStartingDate > earliestVisibleRun));

  const plannedTypes = useMemo(() => {
    const types = new Map<number, SessionType>();
    for (const matches of matchesByWeek.values()) {
      for (const match of matches) {
        for (const id of match.matchedRunIds) {
          types.set(Number(id), localType(match.plannedSession.sessionType));
        }
      }
    }
    return types;
  }, [matchesByWeek]);

  const viewedRun =
    stravaRuns.find((run) => String(run.id) === stravaId) ?? stravaRuns[0];
  const detail =
    viewedRun?.id === stravaDetail?.run.id ? stravaDetail : undefined;
  const runWeek = viewedRun
    ? weeks.find(
        (week) =>
          week.weekStartingDate <= viewedRun.date &&
          week.weekEndingDate >= viewedRun.date,
      )
    : undefined;
  const comparisonSessions = (runWeek?.sessions ?? [])
    .map((session) => withEdit(session, edits[session.id]))
    .filter(
      (session) =>
        !session.isRestDay && session.sessionType !== "cross-training",
    );
  const selectedPlanId = viewedRun
    ? (planForRun[viewedRun.id] ??
      comparisonSessions.find(
        (session) => session.plannedDate === viewedRun.date,
      )?.id ??
      "")
    : "";
  const chosenPlan = comparisonSessions.find(
    (session) => session.id === selectedPlanId,
  );
  const chosenBlocks = chosenPlan ? (edits[chosenPlan.id]?.blocks ?? []) : [];
  const assessmentPlan: AssessmentPlan | null = chosenPlan ? {
    type: localType(chosenPlan.sessionType),
    pace: paceBand(chosenPlan.targetPaceText),
    blocks: chosenBlocks,
    durationSeconds: chosenBlocks.length ? null : plannedDuration(chosenPlan),
    distanceKm: [chosenPlan.distance.minimumKm, chosenPlan.distance.maximumKm],
  } : null;
  const runNote = viewedRun ? runNotes[viewedRun.id] ?? "" : "";
  const assessmentBody = JSON.stringify({ plan: assessmentPlan, notes: runNote });
  const assessmentCacheKey = viewedRun
    ? `${viewedRun.id}:${assessmentBody}`
    : "";
  useEffect(() => {
    const dialog = editor.current;
    if (editingSession && dialog && !dialog.open) dialog.showModal();
  }, [editingSession]);

  function openEdit(session: MatchablePlannedSession) {
    const original = week?.sessions.find((item) => item.id === session.id);
    if (!original) return;
    setEditError("");
    setEditingSession(original);
    const pace = paceBand(session.targetPaceText);
    setDraft({
      description: session.rawText,
      type: localType(session.sessionType),
      distance: editableDistance(session),
      blocks: (edits[session.id]?.blocks ?? []).map(blockDraft),
      pace: pace ? [...new Set(pace.map(paceText))].join("–") : "",
    });
  }

  function changeDraft<K extends keyof PlanDraft>(key: K, value: PlanDraft[K]) {
    setDraft((previous) => previous ? { ...previous, [key]: value } : previous);
  }

  function savePlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingSession || !draft) return;
    const description = draft.description;
    const distance = draft.distance.trim();
    const pace = draft.pace.trim();
    if (!description.trim()) {
      setEditError("Enter a session description.");
      return;
    }
    if (
      distance &&
      !/^\d{1,3}(?:\.\d{1,2})?(?:\s*[-–]\s*\d{1,3}(?:\.\d{1,2})?)?$/.test(distance)
    ) {
      setEditError("Use a distance like 8 or 8–10 km.");
      return;
    }
    const newBand = paceBand(pace);
    if (
      pace &&
      (!/^\d{1,2}:[0-5]\d(?:\s*[-–]\s*\d{1,2}:[0-5]\d)?$/.test(pace) || !newBand)
    ) {
      setEditError("Use a pace like 4:30 or 4:30–4:45 per km.");
      return;
    }
    let blocks: WorkoutBlock[];
    try {
      blocks = checkedPlan({
        type: draft.type,
        pace: newBand,
        blocks: draft.blocks.map(parseBlock),
      })!.blocks;
    } catch (error) {
      setEditError(statusMessage(error));
      return;
    }
    const updated = { ...edits };
    const descriptionChanged = description !== editingSession.rawText;
    if (
      !descriptionChanged &&
      blocks.length === 0 &&
      draft.type === localType(editingSession.sessionType) &&
      distance === editableDistance(editingSession) &&
      JSON.stringify(paceBand(editingSession.targetPaceText)) === JSON.stringify(newBand)
    ) {
      delete updated[editingSession.id];
    } else {
      updated[editingSession.id] = {
        type: draft.type,
        distance,
        pace,
        blocks,
        ...(descriptionChanged ? { description } : {}),
      };
    }
    try {
      localStorage.setItem(editsKey, JSON.stringify(updated));
      setEdits(updated);
      editor.current?.close();
    } catch {
      setEditError("The browser could not save the plan edits.");
    }
  }

  function saveRunNote(activityId: number, note: string) {
    const updated = { ...stored<Record<string, string>>(notesKey, {}) };
    if (note) updated[activityId] = note;
    else delete updated[activityId];
    localStorage.setItem(notesKey, JSON.stringify(updated));
    setRunNotes(updated);
  }

  const series = useMemo(
    () => progress(stravaRuns, plannedTypes, trend, range, today),
    [stravaRuns, plannedTypes, trend, range, today],
  );
  const last = series.filter((point) => point.value !== null).at(-1);
  const formatTrend = trend === "distance" ? formatNumber : paceText;
  const canSwitch = weeks.length > 1;
  const weeklyTitle =
    currentWeek === weekIndex ? "This week’s plan" : "Weekly plan";
  const stravaPoints: Point[] = (detail?.splits ?? []).map((split) => ({
    label: `Split ${split.number} · ${Math.round(split.distanceMetres)} m`,
    shortLabel: `${split.number} km`,
    value:
      metric === "pace"
        ? perKm(split.distanceMetres, split.movingSeconds)
        : metric === "heart"
          ? split.averageHeartRate
          : split.elevationChange,
  }));
  return (
    <>
      <header className="journal-header">
        <div className="journal-header-inner">
          <p className="journal-wordmark">
            <span className="journal-logo" aria-hidden="true" />
            Scott Coulter’s Run Journal
          </p>
        </div>
      </header>
      <main>
        <header className="masthead">
          <h1>Training overview</h1>
          <p className="mast-date">
            {week
              ? `${shortDate(week.weekStartingDate)} – ${fullDate(week.weekEndingDate)}`
              : fullDate(today)}
          </p>
        </header>

        <section id="plan" aria-labelledby="plan-title">
          <div className="section-head">
            <div className="section-title">
              <h2 id="plan-title">{weeklyTitle}</h2>
              <span className="source">Google Sheets</span>
            </div>
            <div className="inline-actions">
              {canSwitch && (
                <select
                  aria-label="Training week"
                  value={weekIndex}
                  onChange={(event) =>
                    setWeekOffset(Number(event.target.value) - defaultWeek)
                  }
                >
                  {weeks.map((item, index) => (
                    <option key={item.id} value={index}>
                      Week ending {fullDate(item.weekEndingDate)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          <div className="section-rule">
            {planError ? (
              <p className="empty-chart" role="status">
                Plan unavailable. {planError}
              </p>
            ) : !planLoaded ? (
              <p className="empty-chart">Loading the weekly plan…</p>
            ) : !week || !sessions.length ? (
              <p className="empty-chart">
                No sessions found in the current plan.
              </p>
            ) : (
              <>
                <table className="plan-table">
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th>Session</th>
                      <th>Distance</th>
                      <th>Target pace</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((session) => {
                      const match = matched.find(
                        (item) => item.sessionId === session.id,
                      );
                      const blocks = edits[session.id]?.blocks ?? [];
                      const status = session.isRestDay
                        ? "Rest"
                        : session.plannedDate > today
                          ? "Planned"
                          : !weekHasHistory
                            ? "—"
                            : match?.matchedRunIds.length
                              ? match.statusLabel
                              : "Unmatched";
                      return (
                        <tr key={session.id}>
                          <td>{session.dayName.slice(0, 3)}</td>
                          <th scope="row">
                            <button
                              type="button"
                              className="plan-session"
                              aria-haspopup="dialog"
                              onClick={() => openEdit(session)}
                            >
                              <span className="session-description">{session.rawText}</span>
                              {blocks.length > 0 && (
                                <span className="run-meta">{plannedBlocksLabel(blocks)}</span>
                              )}
                            </button>
                          </th>
                          <td>{session.distance.display || "—"}</td>
                          <td>{planPace(session)}</td>
                          <td
                            className={
                              match?.status === "completed" ? "done" : ""
                            }
                          >
                            {status}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <WeeklyVolume
                  key={week.id}
                  weekStart={week.weekStartingDate}
                  today={today}
                  sessions={sessions}
                  runs={stravaRuns}
                  completedSessions={matched
                    .filter((match) => match.status === "completed")
                    .map((match) => match.sessionId)}
                  hasHistory={weekHasHistory}
                  historyMessage={connected
                    ? historyLoaded
                      ? "Strava history does not cover this full week."
                      : "Waiting for Strava history."
                    : "Connect Strava to see your actual mileage."}
                />
              </>
            )}
          </div>
        </section>

        <section id="runs" aria-labelledby="runs-title">
          <div className="section-head">
            <div className="section-title">
              <h2 id="runs-title">Run analysis</h2>
            </div>
            <span className="source">Strava</span>
          </div>
          <div className="section-rule">
            {stravaError && (
              <p className="notice" role="status">
                {stravaError}
              </p>
            )}
            {connected ? (
              <>
                <div className="connection-row">
                  <span role="status">{syncStatus || "Strava connected"}</span>
                  <div className="inline-actions">
                    <button
                      className="action"
                      type="button"
                      onClick={() => void sync(true)}
                      disabled={syncStatus === "Checking for new runs…"}
                    >
                      Sync now
                    </button>
                    <button
                      className="action secondary"
                      type="button"
                      onClick={() => void disconnect()}
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
                {viewedRun ? (
                  <div className="analysis-grid">
                    <div className="chart-panel">
                      <label className="sr-only" htmlFor="strava-run-select">
                        Strava run
                      </label>
                      <select
                        id="strava-run-select"
                        value={String(viewedRun.id)}
                        onChange={(event) => setStravaId(event.target.value)}
                      >
                        {stravaRuns.map((item) => (
                          <option value={String(item.id)} key={item.id}>
                            {shortDate(item.date)} · {item.name}
                          </option>
                        ))}
                      </select>
                      <h3 className="run-heading">{viewedRun.name}</h3>
                      <p className="run-meta">{fullDate(viewedRun.date)}</p>
                      {detail?.canAssess && comparisonSessions.length > 0 && (
                        <div className="run-plan-picker">
                          <label htmlFor="run-plan">Compare with plan</label>
                          <select
                            id="run-plan"
                            value={chosenPlan?.id ?? ""}
                            onChange={(event) => {
                              const value = event.target.value;
                              setPlanForRun((previous) => ({
                                ...previous,
                                [viewedRun.id]: value,
                              }));
                            }}
                          >
                            <option value="">No planned session</option>
                            {comparisonSessions.map((session) => (
                              <option key={session.id} value={session.id}>
                                {session.dayName.slice(0, 3)} · {session.title}
                              </option>
                            ))}
                          </select>
                          {chosenBlocks.length > 0 && (
                            <p className="run-meta">
                              {plannedBlocksLabel(chosenBlocks)}
                            </p>
                          )}
                        </div>
                      )}
                      <Metrics
                        metres={viewedRun.distanceMeters}
                        seconds={viewedRun.movingSeconds}
                      />
                      <Controls
                        label="Run chart metric"
                        options={metricOptions}
                        value={metric}
                        set={(value) => setMetric(value as Metric)}
                      />
                      {detail ? (
                        <JournalChart
                          key={`strava-${viewedRun.id}-${metric}`}
                          label={metricOptions[metric]}
                          points={stravaPoints}
                          format={displays[metric]}
                          invert={metric === "pace"}
                          bars={metric !== "heart"}
                        />
                      ) : (
                        <p className="empty-chart">
                          {stravaError
                            ? "Splits are unavailable."
                            : "Loading splits…"}
                        </p>
                      )}
                    </div>
                    {detail?.canAssess && planLoaded ? (
                      <StravaRunAssessment
                        key={assessmentCacheKey}
                        activityId={viewedRun.id}
                        requestBody={assessmentBody}
                        summary={summariseStravaRun(detail.run, detail.splits, assessmentPlan)}
                        assessment={stravaAssessments[assessmentCacheKey]}
                        onResult={saveAssessment}
                      />
                    ) : (
                      <aside
                        className="narrative"
                        aria-label="Strava activity details"
                      >
                        <p className="label">AI run assessment</p>
                        <p role="status">
                          {assessmentStatusText(detail, stravaError)}
                        </p>
                        <p>
                          {viewedRun.averageHeartRate === null
                            ? "No average heart rate recorded."
                            : `Average heart rate ${Math.round(viewedRun.averageHeartRate)} bpm.`}
                          {viewedRun.ascentMetres === null
                            ? ""
                            : ` Total elevation gain ${Math.round(viewedRun.ascentMetres)} m.`}
                        </p>
                        {detail?.athleteId != null &&
                          detail.assessmentStatus !== "ready" && (
                            <p>
                              Connected Strava athlete ID{" "}
                              <code>{detail.athleteId}</code>
                            </p>
                          )}
                        <p>
                          <a
                            className="action"
                            href={`https://www.strava.com/activities/${viewedRun.id}`}
                          >
                            View activity on Strava
                          </a>
                        </p>
                      </aside>
                    )}
                    <RunNotes
                      key={viewedRun.id}
                      value={runNote}
                      canAssess={detail?.canAssess ?? false}
                      onSave={(note) => saveRunNote(viewedRun.id, note)}
                    />
                  </div>
                ) : (
                  <p className="empty-chart">
                    {syncStatus === "Checking for new runs…"
                      ? "Loading runs…"
                      : "No Strava runs in the last six months."}
                  </p>
                )}
              </>
            ) : (
              <div className="connect-panel">
                <p>{activityConsent}</p>
                <a className="action" href="/api/strava/connect">
                  Connect Strava
                </a>
              </div>
            )}
          </div>
        </section>

        <section id="progress" aria-labelledby="progress-title">
          <div className="section-head">
            <div className="section-title">
              <h2 id="progress-title">Training progress</h2>
              <span className="source">Strava</span>
            </div>
          </div>
          {historyLoaded ? (
            <>
              {historyTruncated && (
                <p className="notice">
                  Strava returned a partial history. Earlier weeks may be
                  incomplete.
                </p>
              )}
              <div className="analysis-grid section-rule">
                <div className="chart-panel">
                  <div className="progress-top">
                    <Controls
                      label="Progress metric"
                      options={trendOptions}
                      value={trend}
                      set={(value) => setTrend(value as Trend)}
                    />
                    <Controls
                      label="Time range"
                      options={{ "6": "6 weeks", "26": "6 months" }}
                      value={String(range)}
                      set={(value) => setRange(Number(value))}
                    />
                  </div>
                  {last?.value != null && (
                    <div className="metric-value">
                      {formatTrend(last.value)}{" "}
                      <small>{trend === "distance" ? "km" : "/km"}</small>
                    </div>
                  )}
                  <p className="run-meta">{trendDescriptions[trend]}</p>
                  <JournalChart
                    key={`${trend}-${range}`}
                    label={trendOptions[trend]}
                    points={series}
                    format={formatTrend}
                    invert={trend !== "distance"}
                    bars={trend === "distance"}
                  />
                </div>
                <Narrative
                  label="Progress assessment"
                  assessment={assessTrend(series, trend)}
                />
              </div>
            </>
          ) : (
            <p className="empty-chart section-rule">
              {connected
                ? stravaError
                  ? "Strava history is unavailable."
                  : "Loading Strava history…"
                : "Connect Strava to see your training progress."}
            </p>
          )}
        </section>

        <footer className="footer">
          <span>Plan edits are saved in this browser.</span>
          {connected && (
            <a href="https://www.strava.com/settings/apps">
              Manage Strava app access
            </a>
          )}
        </footer>
      </main>

      <dialog
        ref={editor}
        aria-labelledby="editor-title"
        onClose={() => {
          setEditingSession(null);
          setDraft(null);
        }}
      >
        {editingSession && draft && (
          <form onSubmit={savePlan}>
            <h2 id="editor-title">Edit {editingSession.dayName} session</h2>
            <p className="dialog-copy">
              {fullDate(editingSession.plannedDate)} · Edits are saved in this browser.
            </p>
            <label className="text-field">
              Session description
              <textarea
                rows={4}
                value={draft.description}
                onChange={(event) => changeDraft("description", event.target.value)}
                required
              />
            </label>
            <div className="edit-row">
              <label>
                Session type
                <select
                  value={draft.type}
                  onChange={(event) => changeDraft("type", event.target.value as SessionType)}
                >
                  {Object.entries(sessionTypes).map(([key, text]) => (
                    <option value={key} key={key}>{text}</option>
                  ))}
                </select>
              </label>
              <label>
                Distance km
                <input
                  maxLength={15}
                  value={draft.distance}
                  onChange={(event) => changeDraft("distance", event.target.value)}
                />
              </label>
              <label>
                Pace /km
                <input
                  maxLength={15}
                  value={draft.pace}
                  onChange={(event) => changeDraft("pace", event.target.value)}
                />
              </label>
            </div>
            <WorkoutSplitEditor
              day={editingSession.dayName}
              blocks={draft.blocks}
              onChange={(blocks) => changeDraft("blocks", blocks)}
            />
            {editError && <p role="alert" className="notice">{editError}</p>}
            <div className="dialog-actions">
              <button
                className="action secondary"
                type="button"
                onClick={() => editor.current?.close()}
              >
                Cancel
              </button>
              <button className="action primary" type="submit">Save session</button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
