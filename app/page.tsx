"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JournalChart from "./components/JournalChart";
import StravaRunAssessment from "./components/StravaRunAssessment";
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
} from "../lib/workout-plan";
import {
  assessTrend,
  assessWorkout,
  duration,
  formatNumber,
  fullDate,
  labelType,
  paceBand,
  paceText,
  perKm,
  progress,
  readTcx,
  sessionDistance,
  sessionTypes,
  shortDate,
  trendDescriptions,
  ukDay,
  withEdit,
  workoutTotals,
  type Assessment,
  type Metric,
  type PlanEdit,
  type Point,
  type SessionType,
  type TrainingWeek,
  type Trend,
  type Workout,
} from "../lib/journal";
import { demoToday, demoWeek, demoWorkouts } from "../lib/journal-demo";
import {
  matchTrainingWeek,
  type MatchablePlannedSession,
  type MatchableRun,
} from "../lib/session-matching";
import type { StravaRun, StravaSplit } from "../lib/strava-activity";

const workoutsKey = "run-journal-tcx-v1";
const editsKey = "run-journal-plan-edits-v1";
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
};
type PlanDraft = Omit<PlanEdit, "blocks"> & { blocks: BlockDraft[] };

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

function Metrics({
  metres,
  seconds,
  elapsed = false,
}: {
  metres: number;
  seconds: number;
  elapsed?: boolean;
}) {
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
        <dt>{elapsed ? "Recorded time" : "Moving time"}</dt>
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

function editableDistance(session: MatchablePlannedSession) {
  const { minimumKm: minimum, maximumKm: maximum } = session.distance;
  if (minimum !== null && maximum !== null && minimum !== maximum)
    return `${minimum}–${maximum}`;
  return String(minimum ?? maximum ?? "");
}

function planPace(session: MatchablePlannedSession) {
  const band = paceBand(session.targetPaceText);
  if (!band) return session.targetPaceText ?? "—";
  return (
    (band[0] === band[1] ? paceText(band[0]) : band.map(paceText).join("–")) +
    " /km"
  );
}

function matchingRun(run: Workout): MatchableRun {
  const total = workoutTotals(run);
  return {
    id: run.id,
    name: run.name,
    date: run.date,
    distance: (total.distance / 1000).toFixed(2),
    time: duration(total.seconds),
    runType: run.type,
    avgHr: total.heart?.toString() ?? "",
    elevation: "",
    distanceMeters: total.distance,
    movingTimeSeconds: total.seconds,
    paceSecondsPerKm: total.pace,
    averageHeartrate: total.heart,
    laps: run.laps.map((lap) => ({
      distance: lap.metres,
      elapsed_time: lap.seconds,
      average_heartrate: lap.heart,
    })),
  };
}

const localType = (type: string): SessionType =>
  type in sessionTypes ? (type as SessionType) : "other";
const activityConsent =
  "Connecting shows your recent Strava runs, dates, pace, heart rate and elevation. The dashboard fetches these directly from Strava while open. Disconnect here to end this browser session, or revoke the app in Strava settings.";

export default function HomePage() {
  const [mode, setMode] = useState<"live" | "demo">();
  const [weeks, setWeeks] = useState<TrainingWeek[]>([]);
  const [planError, setPlanError] = useState("");
  const [planLoaded, setPlanLoaded] = useState(false);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [edits, setEdits] = useState<Record<string, PlanEdit>>({});
  const [weekOffset, setWeekOffset] = useState(0);
  const [source, setSource] = useState<"strava" | "imported">("strava");
  const [connected, setConnected] = useState(false);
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
  const [importStatus, setImportStatus] = useState("");
  const [workoutId, setWorkoutId] = useState("");
  const [metric, setMetric] = useState<Metric>("pace");
  const [trend, setTrend] = useState<Trend>("speed");
  const [range, setRange] = useState(6);
  const editor = useRef<HTMLDialogElement>(null);
  const [editRows, setEditRows] = useState<MatchablePlannedSession[]>([]);
  const [draft, setDraft] = useState<Record<string, PlanDraft>>({});
  const [editError, setEditError] = useState("");
  const syncRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const lastAttempt = useRef(0);
  const demo = mode === "demo";
  const today = demo ? demoToday : ukDay(new Date());

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const preview = params.get("demo") === "1";
    setMode(preview ? "demo" : "live");
    setWorkouts(preview ? demoWorkouts : stored<Workout[]>(workoutsKey, []));
    setEdits(preview ? {} : stored<Record<string, PlanEdit>>(editsKey, {}));
    if (preview) {
      setWeeks([demoWeek]);
      setPlanLoaded(true);
      setSource("imported");
    } else if (params.get("strava") === "failed") {
      setStravaError(
        "The Strava connection did not complete. You can try again.",
      );
    }
  }, []);

  useEffect(() => {
    if (mode !== "live") return;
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
  }, [mode]);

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
      const data = await getData<{ runs: StravaRun[] }>("/api/strava/sync", {
        method: "POST",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setStravaRuns(data.runs);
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
    if (!connected || demo) return;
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
  }, [connected, demo, sync]);

  useEffect(() => {
    setStravaDetail(undefined);
    if (!connected || !stravaId || source !== "strava") return;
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
  }, [connected, source, stravaId, stravaRuns]);

  async function disconnect() {
    syncRequest.current?.abort();
    detailRequest.current?.abort();
    try {
      await getData("/api/strava/connect", { method: "DELETE" });
      setConnected(false);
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
  const matched = useMemo(
    () =>
      matchTrainingWeek(
        sessions,
        workouts
          .filter(
            (run) =>
              week &&
              run.date >= week.weekStartingDate &&
              run.date <= week.weekEndingDate,
          )
          .map(matchingRun),
      ),
    [sessions, workouts, week],
  );
  const planKm = sessions
    .filter((session) => !session.isRestDay)
    .reduce((total, session) => total + (sessionDistance(session) ?? 0), 0);
  const imported = workouts.find((run) => run.id === workoutId) ?? workouts[0];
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
  const assessmentBody = JSON.stringify({
    plan: chosenPlan
      ? {
          type: localType(chosenPlan.sessionType),
          pace: paceBand(chosenPlan.targetPaceText),
          blocks: chosenBlocks,
        }
      : null,
  });
  const assessmentCacheKey = viewedRun
    ? `${viewedRun.id}:${assessmentBody}`
    : "";
  const workoutWeek = imported
    ? weeks.find(
        (week) =>
          week.weekStartingDate <= imported.date &&
          week.weekEndingDate >= imported.date,
      )
    : undefined;
  const rawWorkoutSession = workoutWeek?.sessions.find(
    (session) => session.plannedDate === imported?.date,
  );
  const workoutSession = rawWorkoutSession
    ? withEdit(rawWorkoutSession, edits[rawWorkoutSession.id])
    : undefined;

  function openEdit() {
    setEditError("");
    setEditRows(sessions);
    setDraft(
      Object.fromEntries(
        sessions.map((session) => [
          session.id,
          {
            type: localType(session.sessionType),
            distance: editableDistance(session),
            blocks: (edits[session.id]?.blocks ?? []).map(blockDraft),
            pace:
              paceBand(session.targetPaceText)
                ?.map(paceText)
                .filter(
                  (value, i, values) => i === 0 || values[i - 1] !== value,
                )
                .join("–") ?? "",
          },
        ]),
      ),
    );
    editor.current?.showModal();
  }

  function savePlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const updated = { ...edits };
    for (const session of editRows) {
      const value = draft[session.id];
      const original = week?.sessions.find((item) => item.id === session.id);
      if (!original) continue;
      const distance = value.distance.trim();
      const pace = value.pace.trim();
      if (
        distance &&
        !/^\d{1,3}(?:\.\d{1,2})?(?:\s*[-–]\s*\d{1,3}(?:\.\d{1,2})?)?$/.test(
          distance,
        )
      ) {
        setEditError(`${session.dayName}: use a distance like 8 or 8–10.`);
        return;
      }
      if (
        pace &&
        (!/^\d{1,2}:[0-5]\d(?:\s*[-–]\s*\d{1,2}:[0-5]\d)?$/.test(pace) ||
          !paceBand(pace))
      ) {
        setEditError(
          `${session.dayName}: use a pace like 4:30 or 4:30–4:45 per km.`,
        );
        return;
      }
      const oldBand = paceBand(original.targetPaceText);
      const newBand = paceBand(pace);
      let blocks: WorkoutBlock[];
      try {
        blocks = checkedPlan({
          type: value.type,
          pace: newBand,
          blocks: value.blocks.map(parseBlock),
        })!.blocks;
      } catch (error) {
        setEditError(`${session.dayName}: ${statusMessage(error)}`);
        return;
      }
      if (
        blocks.length === 0 &&
        value.type === original.sessionType &&
        distance === editableDistance(original) &&
        JSON.stringify(oldBand) === JSON.stringify(newBand)
      ) {
        delete updated[session.id];
      } else {
        updated[session.id] = { type: value.type, distance, pace, blocks };
      }
    }
    try {
      if (!demo) localStorage.setItem(editsKey, JSON.stringify(updated));
      setEdits(updated);
      editor.current?.close();
    } catch {
      setEditError("The browser could not save the plan edits.");
    }
  }

  function saveWorkouts(next: Workout[]) {
    if (!demo) localStorage.setItem(workoutsKey, JSON.stringify(next));
    setWorkouts(next);
  }

  async function importFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    setImportStatus("Reading TCX files…");
    const results = await Promise.allSettled(
      files.map((file) => readTcx(file)),
    );
    const parsed = results.flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    );
    const errors = results.flatMap((result, index) =>
      result.status === "rejected"
        ? [`${files[index].name}: ${statusMessage(result.reason)}`]
        : [],
    );
    const records = new Map(workouts.map((run) => [run.id, run]));
    for (const run of parsed) {
      const original = records.get(run.id);
      const planned = weeks
        .find(
          (week) =>
            week.weekStartingDate <= run.date &&
            week.weekEndingDate >= run.date,
        )
        ?.sessions.find((session) => run.date === session.plannedDate);
      const type =
        original?.type ??
        (planned
          ? localType(withEdit(planned, edits[planned.id]).sessionType)
          : "other");
      records.set(run.id, { ...run, type });
    }
    try {
      if (parsed.length) {
        saveWorkouts(
          [...records.values()].sort((a, b) => b.id.localeCompare(a.id)),
        );
        setWorkoutId(parsed[0].id);
        setSource("imported");
      }
      setImportStatus(
        [
          `${parsed.length} ${parsed.length === 1 ? "run" : "runs"} imported or updated.`,
          ...errors,
        ].join(" "),
      );
    } catch {
      setImportStatus(
        "The browser could not save the import. Try importing fewer files.",
      );
    }
  }

  function updateRunType(type: SessionType) {
    if (!imported) return;
    try {
      saveWorkouts(
        workouts.map((run) =>
          run.id === imported.id ? { ...run, type } : run,
        ),
      );
    } catch {
      setImportStatus("The browser could not save the session type.");
    }
  }

  const series = useMemo(
    () => progress(workouts, trend, range, today),
    [workouts, trend, range, today],
  );
  const last = series.filter((point) => point.value !== null).at(-1);
  const formatTrend = trend === "distance" ? formatNumber : paceText;
  const canSwitch = weeks.length > 1;
  const weeklyTitle =
    currentWeek === weekIndex ? "This week’s plan" : "Weekly plan";
  const importedPoints: Point[] = (imported?.laps ?? []).map((lap, index) => ({
    label: `Lap ${index + 1}`,
    value: metric === "pace" ? perKm(lap.metres, lap.seconds) : lap[metric],
  }));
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
  const targetBand =
    imported &&
    ["easy", "recovery", "steady", "long-run"].includes(imported.type)
      ? paceBand(workoutSession?.targetPaceText)
      : null;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#">
            <span className="logo" aria-hidden="true" />
            Run Journal
          </a>
          <nav aria-label="On this page">
            <a href="#plan">Plan</a>
            <a href="#runs">Runs</a>
            <a href="#progress">Progress</a>
          </nav>
          {demo ? (
            <a className="top-link" href="/">
              Exit sample view
            </a>
          ) : (
            <a className="top-link" href="/?demo=1">
              Sample view
            </a>
          )}
        </div>
      </header>
      <main>
        <header className="masthead">
          <h1>Training overview</h1>
          <p className="mast-date">
            {week
              ? `${shortDate(week.weekStartingDate)} – ${fullDate(week.weekEndingDate)}`
              : fullDate(today)}
            {demo ? " · Sample data" : ""}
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
              {sessions.length > 0 && (
                <button className="action" type="button" onClick={openEdit}>
                  Edit plan
                </button>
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
                <div className="plan-summary">
                  <p>
                    <strong>{formatNumber(planKm)} km planned</strong> ·{" "}
                    {
                      matched.filter((match) => match.status === "completed")
                        .length
                    }{" "}
                    of {sessions.filter((session) => !session.isRestDay).length}{" "}
                    sessions matched as complete from imports
                  </p>
                </div>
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
                          : match?.matchedRunIds.length
                            ? match.statusLabel
                            : "Unmatched";
                      return (
                        <tr key={session.id}>
                          <td>{session.dayName.slice(0, 3)}</td>
                          <th scope="row" title={session.rawText}>
                            {session.title}
                            {blocks.length > 0 && (
                              <div className="run-meta">
                                {plannedBlocksLabel(blocks)}
                              </div>
                            )}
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
              </>
            )}
          </div>
        </section>

        <section id="runs" aria-labelledby="runs-title">
          <div className="section-head">
            <div className="section-title">
              <h2 id="runs-title">Run analysis</h2>
            </div>
            <Controls
              label="Activity source"
              options={
                demo
                  ? { imported: "Sample workouts" }
                  : { strava: "Strava", imported: "Imported workouts" }
              }
              value={source}
              set={(value) => {
                setSource(value as "strava" | "imported");
                setMetric("pace");
              }}
            />
          </div>
          {source === "strava" ? (
            <div className="section-rule">
              {stravaError && (
                <p className="notice" role="status">
                  {stravaError}
                </p>
              )}
              {connected ? (
                <>
                  <div className="connection-row">
                    <span role="status">
                      {syncStatus || "Strava connected"}
                    </span>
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
                                  {session.dayName.slice(0, 3)} ·{" "}
                                  {session.title}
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
                          planBody={assessmentBody}
                          assessment={stravaAssessments[assessmentCacheKey]}
                          onResult={saveAssessment}
                        />
                      ) : (
                        <aside
                          className="narrative"
                          aria-label="Strava activity details"
                        >
                          <p className="label">Activity details</p>
                          <h3>{viewedRun.name}</h3>
                          <p>
                            {viewedRun.averageHeartRate === null
                              ? "No average heart rate recorded."
                              : `Average heart rate ${Math.round(viewedRun.averageHeartRate)} bpm.`}
                            {viewedRun.ascentMetres === null
                              ? ""
                              : ` Total elevation gain ${Math.round(viewedRun.ascentMetres)} m.`}
                          </p>
                          <p>
                            Import a workout directly from your watch to compare
                            it with your plan and get a training assessment.
                          </p>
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
                    </div>
                  ) : (
                    <p className="empty-chart">
                      {syncStatus === "Checking for new runs…"
                        ? "Loading runs…"
                        : "No runs found in the latest Strava activities."}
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
          ) : (
            <div className="section-rule">
              {!demo && (
                <div className="connection-row">
                  <span>
                    TCX activity files exported directly from your watch or
                    Garmin Connect
                  </span>
                  <label className="action file-action">
                    Import TCX
                    <input
                      type="file"
                      accept=".tcx,application/xml,text/xml"
                      multiple
                      onChange={importFiles}
                    />
                  </label>
                </div>
              )}
              {importStatus && (
                <p className="notice" role="status">
                  {importStatus}
                </p>
              )}
              {imported ? (
                <div className="analysis-grid">
                  <div className="chart-panel">
                    <div className="inline-actions run-pickers">
                      <label className="sr-only" htmlFor="workout-select">
                        Imported run
                      </label>
                      <select
                        id="workout-select"
                        value={imported.id}
                        onChange={(event) => setWorkoutId(event.target.value)}
                      >
                        {workouts.map((run) => (
                          <option key={run.id} value={run.id}>
                            {shortDate(run.date)} · {run.name}
                          </option>
                        ))}
                      </select>
                      <label className="sr-only" htmlFor="workout-type">
                        Imported run session type
                      </label>
                      <select
                        id="workout-type"
                        value={imported.type}
                        onChange={(event) =>
                          updateRunType(event.target.value as SessionType)
                        }
                      >
                        {Object.entries(sessionTypes)
                          .filter(
                            ([key]) =>
                              key !== "rest" && key !== "cross-training",
                          )
                          .map(([key, text]) => (
                            <option key={key} value={key}>
                              {text}
                            </option>
                          ))}
                      </select>
                    </div>
                    <h3 className="run-heading">{imported.name}</h3>
                    <p className="run-meta">
                      {fullDate(imported.date)} · {labelType(imported.type)}
                    </p>
                    <Metrics
                      metres={workoutTotals(imported).distance}
                      seconds={workoutTotals(imported).seconds}
                      elapsed
                    />
                    <Controls
                      label="Run chart metric"
                      options={metricOptions}
                      value={metric}
                      set={(value) => setMetric(value as Metric)}
                    />
                    <JournalChart
                      key={`import-${imported.id}-${metric}`}
                      label={metricOptions[metric]}
                      points={importedPoints}
                      format={displays[metric]}
                      band={metric === "pace" ? targetBand : null}
                      invert={metric === "pace"}
                      bars={metric !== "heart"}
                    />
                    {metric === "pace" && targetBand && (
                      <p className="run-meta">
                        <span className="band-key" /> Target pace{" "}
                        {planPace(workoutSession!)}
                      </p>
                    )}
                  </div>
                  <Narrative
                    label="Run assessment"
                    assessment={assessWorkout(imported, workoutSession)}
                  />
                </div>
              ) : (
                <p className="empty-chart">
                  Import your first run to see lap charts and a training
                  assessment.
                </p>
              )}
            </div>
          )}
        </section>

        <section id="progress" aria-labelledby="progress-title">
          <div className="section-head">
            <div className="section-title">
              <h2 id="progress-title">Training progress</h2>
              <span className="source">Imported workouts</span>
            </div>
          </div>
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
        </section>

        <footer className="footer">
          <span>Plan edits and TCX imports are saved in this browser.</span>
          {connected && (
            <a href="https://www.strava.com/settings/apps">
              Manage Strava app access
            </a>
          )}
        </footer>
      </main>

      <dialog ref={editor} aria-labelledby="editor-title">
        <form onSubmit={savePlan}>
          <h2 id="editor-title">Edit weekly plan</h2>
          <p className="dialog-copy">
            Adjust the plan in Run Journal. The source sheet stays read-only.
          </p>
          {editRows.map((session) => {
            const value = draft[session.id];
            if (!value) return null;
            function change(
              key: keyof PlanDraft,
              text: PlanDraft[keyof PlanDraft],
            ) {
              setDraft((previous) => ({
                ...previous,
                [session.id]: { ...previous[session.id], [key]: text },
              }));
            }
            return (
              <div className="edit-session" key={session.id}>
                <div className="edit-row">
                  <strong>{session.dayName.slice(0, 3)}</strong>
                  <label>
                    Session type
                    <select
                      value={value.type}
                      onChange={(event) => change("type", event.target.value)}
                      aria-label={`${session.dayName} session type`}
                    >
                      {Object.entries(sessionTypes).map(([key, text]) => (
                        <option value={key} key={key}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Distance km
                    <input
                      inputMode="text"
                      maxLength={15}
                      value={value.distance}
                      aria-label={`${session.dayName} distance`}
                      onChange={(event) =>
                        change("distance", event.target.value)
                      }
                    />
                  </label>
                  <label>
                    Pace /km
                    <input
                      maxLength={15}
                      value={value.pace}
                      aria-label={`${session.dayName} pace`}
                      onChange={(event) => change("pace", event.target.value)}
                    />
                  </label>
                </div>
                <WorkoutSplitEditor
                  day={session.dayName}
                  blocks={value.blocks}
                  onChange={(blocks) => change("blocks", blocks)}
                />
              </div>
            );
          })}
          {editError && (
            <p role="alert" className="notice">
              {editError}
            </p>
          )}
          <div className="dialog-actions">
            <button
              className="action secondary"
              type="button"
              onClick={() => editor.current?.close()}
            >
              Cancel
            </button>
            <button className="action primary" type="submit">
              Save plan
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
