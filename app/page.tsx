"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  setDoc,
} from "firebase/firestore";

import { db } from "../lib/firebase";

import {
  calculateWeekExecution,
  matchSessionToRuns,
  matchTrainingWeek,
  type MatchableRun,
  type ManualSessionStatus,
  type SessionMatchResult,
} from "../lib/session-matching";

import {
  calculateSub3Confidence,
  type ConfidencePillar,
} from "../lib/sub3-confidence";

import {
  buildWeeklyTrainingAssessment,
  type WeeklyTrainingAssessment,
} from "../lib/training-intelligence";

import WeeklyTrainingVerdict from "./components/WeeklyTrainingVerdict";

type Run = MatchableRun;

type PlannedDistance = {
  minimumKm: number | null;
  maximumKm: number | null;
  display: string;
};

type PlannedSession = {
  id: string;
  sourceRowNumber: number;
  weekEndingDate: string;
  plannedDate: string;
  dayName: string;
  dayIndex: number;
  rawText: string;
  title: string;
  sessionType: string;
  isRestDay: boolean;
  isKeySession: boolean;
  distance: PlannedDistance;
  targetPaceText: string | null;
};

type TrainingWeek = {
  id: string;
  sourceRowNumber: number;
  weekEndingDate: string;
  weekStartingDate: string;
  totalVolumeText: string;
  totalVolumeKm: number | null;
  performanceText: string;
  phase: string | null;
  sessions: PlannedSession[];
};

type TrainingPlanResponse = {
  success: boolean;
  parsedWeekCount?: number;
  parsedSessionCount?: number;
  availableYears?: number[];
  firstWeek?: string | null;
  finalWeek?: string | null;
  warning?: string | null;
  weeks?: TrainingWeek[];
  sessions?: PlannedSession[];
  error?: string;
};

const MALAGA_RACE_NAME = "Malaga Marathon";
const MALAGA_RACE_DATE = "2026-11-08";
const MARATHON_DISTANCE_KM = 42.195;
const TARGET_TIME = "2:59:59";
const BLOCK_START_DATE = "2026-07-20";

function timeToSeconds(value: string) {
  if (!value) return null;

  const parts = value.split(":").map(Number);

  if (parts.some((part) => Number.isNaN(part))) {
    return null;
  }

  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }

  if (parts.length === 3) {
    return (
      parts[0] * 3600 +
      parts[1] * 60 +
      parts[2]
    );
  }

  return null;
}

function secondsToTime(value: number | null) {
  if (
    value === null ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    return "N/A";
  }

  const rounded = Math.round(value);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor(
    (rounded % 3600) / 60
  );
  const seconds = rounded % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(
      2,
      "0"
    )}:${String(seconds).padStart(2, "0")}`;
  }

  return `${minutes}:${String(seconds).padStart(
    2,
    "0"
  )}`;
}

function formatPace(value: number | null) {
  if (
    value === null ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    return "N/A";
  }

  const rounded = Math.round(value);
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;

  return `${minutes}:${String(seconds).padStart(
    2,
    "0"
  )} /km`;
}

function parseDate(value: string) {
  if (!value) return null;

  const cleanValue = value.slice(0, 10);

  const [year, month, day] = cleanValue
    .split("-")
    .map(Number);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return null;
  }

  const date = new Date(
    year,
    month - 1,
    day
  );

  date.setHours(0, 0, 0, 0);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date;
}

function dateKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function startOfToday() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return today;
}

function getDaysBetween(
  later: Date,
  earlier: Date
) {
  const laterCopy = new Date(later);
  const earlierCopy = new Date(earlier);

  laterCopy.setHours(0, 0, 0, 0);
  earlierCopy.setHours(0, 0, 0, 0);

  return Math.round(
    (laterCopy.getTime() -
      earlierCopy.getTime()) /
      86400000
  );
}

function getDaysAgo(value: string) {
  const date = parseDate(value);

  if (!date) return 9999;

  return getDaysBetween(
    startOfToday(),
    date
  );
}

function getDaysToRace() {
  const raceDate = parseDate(
    MALAGA_RACE_DATE
  );

  if (!raceDate) return null;

  return getDaysBetween(
    raceDate,
    startOfToday()
  );
}

function getTrainingWeekNumber() {
  const blockStart = parseDate(
    BLOCK_START_DATE
  );

  if (!blockStart) return 0;

  const today = startOfToday();

  if (today < blockStart) {
    return 0;
  }

  const weekNumber =
    Math.floor(
      getDaysBetween(
        today,
        blockStart
      ) / 7
    ) + 1;

  return Math.min(
    16,
    Math.max(1, weekNumber)
  );
}

function getTrainingPhase(
  weekNumber: number
) {
  if (weekNumber <= 0) return "Pre-block";
  if (weekNumber <= 4) return "Base";
  if (weekNumber <= 10) return "Quality";
  if (weekNumber <= 13) return "Sharpen";

  return "Taper";
}

function getRunDistanceKm(run: Run) {
  if (
    typeof run.distanceMeters === "number" &&
    run.distanceMeters > 0
  ) {
    return run.distanceMeters / 1000;
  }

  const parsed = Number.parseFloat(
    run.distance || "0"
  );

  return Number.isFinite(parsed) &&
    parsed > 0
    ? parsed
    : 0;
}

function getRunTimeSeconds(run: Run) {
  if (
    typeof run.movingTimeSeconds === "number" &&
    run.movingTimeSeconds > 0
  ) {
    return run.movingTimeSeconds;
  }

  return timeToSeconds(run.time) || 0;
}

function getRunPaceSeconds(run: Run) {
  if (
    typeof run.paceSecondsPerKm === "number" &&
    run.paceSecondsPerKm > 0
  ) {
    return run.paceSecondsPerKm;
  }

  const distanceKm =
    getRunDistanceKm(run);

  const timeSeconds =
    getRunTimeSeconds(run);

  if (!distanceKm || !timeSeconds) {
    return null;
  }

  return timeSeconds / distanceKm;
}

function formatDisplayDate(value: string) {
  const date = parseDate(value);

  if (!date) return "Date not set";

  return date.toLocaleDateString(
    "en-GB",
    {
      day: "numeric",
      month: "long",
      year: "numeric",
    }
  );
}

function formatWeekLabel(
  week: TrainingWeek | null
) {
  if (!week) {
    return "Current week";
  }

  return `${formatDisplayDate(
    week.weekStartingDate
  )} - ${formatDisplayDate(
    week.weekEndingDate
  )}`;
}

function getMonday(date: Date) {
  const result = new Date(date);
  const currentDay = result.getDay();

  const offset =
    currentDay === 0
      ? -6
      : 1 - currentDay;

  result.setHours(0, 0, 0, 0);

  result.setDate(
    result.getDate() + offset
  );

  return result;
}

function getCurrentWeekDates() {
  const monday = getMonday(new Date());

  return Array.from(
    { length: 7 },
    (_, index) => {
      const date = new Date(monday);

      date.setDate(
        monday.getDate() + index
      );

      return date;
    }
  );
}

function findCurrentTrainingWeek(
  weeks: TrainingWeek[]
) {
  const todayKey = dateKey(new Date());

  return (
    weeks.find(
      (week) =>
        todayKey >=
          week.weekStartingDate &&
        todayKey <=
          week.weekEndingDate
    ) || null
  );
}

function getSessionTypeLabel(
  sessionType: string
) {
  const labels: Record<string, string> = {
    recovery: "Recovery",
    easy: "Easy",
    steady: "Steady",
    tempo: "Tempo",
    threshold: "Threshold",
    interval: "Intervals",
    "marathon-pace": "Marathon pace",
    "long-run": "Long run",
    race: "Race effort",
    rest: "Rest",
    "cross-training": "Cross training",
    other: "Session",
  };

  return labels[sessionType] || "Session";
}

function getMatchStatusClass(
  result: SessionMatchResult | null
) {
  if (!result) return "";

  if (
    result.status === "completed" ||
    result.status === "rest"
  ) {
    return "day-status-completed";
  }

  if (result.status === "partial") {
    return "day-status-partial";
  }

  if (result.status === "missed") {
    return "day-status-missed";
  }

  if (result.status === "unverified") {
    return "day-status-today";
  }

  return "";
}

function getConfidenceBadgeClass(
  score: number
) {
  if (score >= 80) {
    return "status-badge-success";
  }

  if (score >= 65) {
    return "status-badge-primary";
  }

  if (score >= 50) {
    return "status-badge-warning";
  }

  return "status-badge-danger";
}

function getConfidenceStatusLabel(
  score: number
) {
  if (score >= 90) {
    return "Very high confidence";
  }

  if (score >= 80) {
    return "On track";
  }

  if (score >= 65) {
    return "Goal remains realistic";
  }

  if (score >= 50) {
    return "Building";
  }

  return "Evidence developing";
}

function getPillarToneClass(
  pillar: ConfidencePillar
) {
  if (pillar.score >= 85) {
    return "confidence-pillar-strong";
  }

  if (pillar.score >= 70) {
    return "confidence-pillar-positive";
  }

  if (pillar.score >= 50) {
    return "confidence-pillar-developing";
  }

  return "confidence-pillar-risk";
}

export default function HomePage() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [sessionReviews, setSessionReviews] = useState<
    Record<string, ManualSessionStatus>
  >({});
  const [savingReviewId, setSavingReviewId] = useState("");

  const [
    trainingWeeks,
    setTrainingWeeks,
  ] = useState<TrainingWeek[]>([]);

  const [loading, setLoading] =
    useState(true);

  const [loadError, setLoadError] =
    useState("");

  const [planWarning, setPlanWarning] =
    useState("");

  useEffect(() => {
    async function loadDashboard() {
      try {
        setLoading(true);
        setLoadError("");
        setPlanWarning("");

        const runsRequest = getDocs(
          query(
            collection(db, "runs"),
            orderBy("date", "desc")
          )
        );

        const reviewsRequest = getDocs(
          collection(db, "trainingSessionReviews")
        );

        const planRequest = fetch(
          "/api/training-plan",
          {
            cache: "no-store",
          }
        ).then(async (response) => {
          const result =
            (await response.json()) as TrainingPlanResponse;

          if (
            !response.ok ||
            !result.success
          ) {
            throw new Error(
              result.error ||
                "The coach training plan could not be loaded."
            );
          }

          return result;
        });

        const [
          runsSnapshot,
          reviewsSnapshot,
          planResponse,
        ] = await Promise.all([
          runsRequest,
          reviewsRequest,
          planRequest,
        ]);

        const loadedRuns: Run[] =
          runsSnapshot.docs.map(
            (document) => {
              const data =
                document.data();

              return {
                id: document.id,
                date: data.date || "",
                distance: String(
                  data.distance || ""
                ),
                time: String(
                  data.time || ""
                ),
                runType:
                  data.runType || "",
                avgHr: String(
                  data.avgHr || ""
                ),
                elevation: String(
                  data.elevation || ""
                ),
                name: data.name || "",
                notes: data.notes || "",
                source: data.source || "",

                distanceMeters:
                  typeof data.distanceMeters ===
                  "number"
                    ? data.distanceMeters
                    : undefined,

                movingTimeSeconds:
                  typeof data.movingTimeSeconds ===
                  "number"
                    ? data.movingTimeSeconds
                    : undefined,

                paceSecondsPerKm:
                  typeof data.paceSecondsPerKm ===
                  "number"
                    ? data.paceSecondsPerKm
                    : null,

                averageHeartrate:
                  typeof data.averageHeartrate ===
                  "number"
                    ? data.averageHeartrate
                    : null,

                workoutType:
                  typeof data.workoutType ===
                  "number"
                    ? data.workoutType
                    : null,

                laps: Array.isArray(data.laps)
                  ? data.laps
                  : undefined,
              };
            }
          );

        setRuns(loadedRuns);

        const loadedReviews: Record<string, ManualSessionStatus> = {};
        reviewsSnapshot.docs.forEach((document) => {
          const status = document.data().manualStatus;
          if (status === "completed" || status === "partial" || status === "missed") {
            loadedReviews[document.id] = status;
          }
        });
        setSessionReviews(loadedReviews);

        setTrainingWeeks(
          planResponse.weeks || []
        );

        if (planResponse.warning) {
          setPlanWarning(
            planResponse.warning
          );
        }
      } catch (error) {
        setLoadError(
          error instanceof Error
            ? error.message
            : "Project Sub-3 could not be loaded."
        );
      } finally {
        setLoading(false);
      }
    }

    loadDashboard();
  }, []);

  const currentTrainingWeek =
    useMemo(
      () =>
        findCurrentTrainingWeek(
          trainingWeeks
        ),
      [trainingWeeks]
    );

  const todayKey = dateKey(new Date());

  const todaySession =
    currentTrainingWeek?.sessions.find(
      (session) =>
        session.plannedDate === todayKey
    ) || null;

  const currentWeekDates = useMemo(
    () => getCurrentWeekDates(),
    []
  );

  const runsByDate = useMemo(() => {
    const map = new Map<
      string,
      Run[]
    >();

    runs.forEach((run) => {
      const key = run.date.slice(0, 10);

      if (!key) return;

      const existingRuns =
        map.get(key) || [];

      existingRuns.push(run);
      map.set(key, existingRuns);
    });

    return map;
  }, [runs]);

  const sessionsByDate = useMemo(() => {
    const map = new Map<
      string,
      PlannedSession
    >();

    currentTrainingWeek?.sessions.forEach(
      (session) => {
        map.set(
          session.plannedDate,
          session
        );
      }
    );

    return map;
  }, [currentTrainingWeek]);

  const weeklyMatches = useMemo(
    () =>
      currentTrainingWeek
        ? matchTrainingWeek(
            currentTrainingWeek.sessions,
            runs
          ).map((result) => {
            const manualStatus = sessionReviews[result.sessionId] ?? null;
            return manualStatus
              ? {
                  ...result,
                  manualStatus,
                  status: manualStatus,
                  statusLabel:
                    manualStatus === "completed"
                      ? "Completed"
                      : manualStatus === "partial"
                      ? "Partially completed"
                      : "Missed",
                }
              : result;
          })
        : [],
    [currentTrainingWeek, runs, sessionReviews]
  );

  async function saveSessionReview(
    sessionId: string,
    manualStatus: Exclude<ManualSessionStatus, null>
  ) {
    setSavingReviewId(sessionId);
    try {
      await setDoc(
        doc(db, "trainingSessionReviews", sessionId),
        { sessionId, manualStatus, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      setSessionReviews((current) => ({
        ...current,
        [sessionId]: manualStatus,
      }));
    } finally {
      setSavingReviewId("");
    }
  }

  const matchesByDate = useMemo(() => {
    const map = new Map<
      string,
      SessionMatchResult
    >();

    weeklyMatches.forEach((result) => {
      map.set(
        result.plannedDate,
        result
      );
    });

    return map;
  }, [weeklyMatches]);

  const todayMatch = useMemo(
    () =>
      todaySession
        ? matchSessionToRuns(
            todaySession,
            runs
          )
        : null,
    [todaySession, runs]
  );

  const weekExecution = useMemo(
    () =>
      calculateWeekExecution(
        weeklyMatches
      ),
    [weeklyMatches]
  );

  const currentWeekRuns = useMemo(() => {
    if (!currentTrainingWeek) {
      return [];
    }

    return runs.filter((run) => {
      const runDate =
        run.date.slice(0, 10);

      return (
        runDate >=
          currentTrainingWeek.weekStartingDate &&
        runDate <=
          currentTrainingWeek.weekEndingDate
      );
    });
  }, [currentTrainingWeek, runs]);

  const weeklyAssessment: WeeklyTrainingAssessment =
    useMemo(
      () =>
        buildWeeklyTrainingAssessment({
          runs: currentWeekRuns,
          plannedSessions:
            currentTrainingWeek?.sessions || [],
          matches: weeklyMatches,
        }),
      [
        currentWeekRuns,
        currentTrainingWeek,
        weeklyMatches,
      ]
    );

  const sub3Confidence = useMemo(
    () =>
      calculateSub3Confidence({
        runs,
        sessionMatches: weeklyMatches,
        plannedSessions:
          currentTrainingWeek?.sessions ||
          [],
        predictedMarathonSeconds: null,
        raceDate: MALAGA_RACE_DATE,
        today: todayKey,
      }),
    [
      runs,
      weeklyMatches,
      currentTrainingWeek,
      todayKey,
    ]
  );

  const latestRun = runs[0] || null;

  const recent28DayRuns = runs.filter(
    (run) => {
      const daysAgo =
        getDaysAgo(run.date);

      return (
        daysAgo >= 0 &&
        daysAgo <= 28
      );
    }
  );

  const weeklyMileage =
    recent28DayRuns.reduce(
      (sum, run) =>
        sum + getRunDistanceKm(run),
      0
    ) / 4;

  const longestRecentRun = runs
    .filter((run) => {
      const daysAgo =
        getDaysAgo(run.date);

      return (
        daysAgo >= 0 &&
        daysAgo <= 42
      );
    })
    .reduce(
      (maximum, run) =>
        Math.max(
          maximum,
          getRunDistanceKm(run)
        ),
      0
    );

  const targetSeconds =
    timeToSeconds(TARGET_TIME) ||
    10799;

  const targetPace = formatPace(
    targetSeconds /
      MARATHON_DISTANCE_KM
  );

  const trainingWeekNumber =
    getTrainingWeekNumber();

  const trainingPhase =
    currentTrainingWeek?.phase ||
    getTrainingPhase(
      trainingWeekNumber
    );

  const daysToRace =
    getDaysToRace();

  if (loading) {
    return (
      <div className="loading-state">
        <div className="loading-spinner" />

        <p>
          Loading Project Sub-3...
        </p>
      </div>
    );
  }

  if (loadError) {
    return (
      <section className="dark-card error-card">
        <p className="page-eyebrow">
          Project Sub-3
        </p>

        <h1>
          Mission Control could not load
        </h1>

        <p>{loadError}</p>
      </section>
    );
  }

  return (
    <div className="page-stack project-dashboard">
      {planWarning && (
        <div className="plan-warning">
          <strong>
            Training-plan note:
          </strong>{" "}
          {planWarning}
        </div>
      )}

      <section className="dark-card hero-card">
        <div className="hero-main">
          <div>
            <p className="hero-kicker">
              Project Sub-3
              <span>/</span>
              Malaga 2026
            </p>

            <h1>{MALAGA_RACE_NAME}</h1>

            <p className="hero-description">
              Execute the coach&apos;s plan,
              develop marathon-specific
              endurance and arrive in Malaga
              ready to run under three hours.
            </p>
          </div>

          <div className="countdown-card">
            <p>Race countdown</p>

            <div className="countdown-value">
              <strong>
                {daysToRace === null
                  ? "-"
                  : Math.max(
                      0,
                      daysToRace
                    )}
              </strong>

              <span>days</span>
            </div>

            <small>
              {formatDisplayDate(
                MALAGA_RACE_DATE
              )}
            </small>
          </div>
        </div>

        <div className="hero-footer">
          <div className="hero-status">
            <span
              className={`status-badge ${getConfidenceBadgeClass(
                sub3Confidence.score
              )}`}
            >
              {getConfidenceStatusLabel(
                sub3Confidence.score
              )}
            </span>

            <p>
              {sub3Confidence.summary}
            </p>
          </div>

          <div className="target-summary">
            <div>
              <span>Target</span>

              <strong>
                {TARGET_TIME}
              </strong>
            </div>

            <div>
              <span>
                Required pace
              </span>

              <strong>
                {targetPace}
              </strong>
            </div>

            <div>
              <span>
                Training block
              </span>

              <strong>
                {trainingWeekNumber > 0
                  ? `Week ${trainingWeekNumber} of 16`
                  : "Starts Monday"}
              </strong>
            </div>
          </div>
        </div>

        <div className="hero-kpi-strip">
          <div>
            <span>Weekly mileage</span>
            <strong>
              {weeklyMileage.toFixed(1)} km
            </strong>
          </div>

          <div>
            <span>Longest recent run</span>
            <strong>
              {longestRecentRun.toFixed(1)} km
            </strong>
          </div>

          <div>
            <span>Weekly execution</span>
            <strong>
              {weekExecution.completionPercentage}%
            </strong>
          </div>

          <div>
            <span>Plan completion</span>
            <strong>
              {weekExecution.completedCount} /{" "}
              {weekExecution.dueCount}
            </strong>
          </div>
        </div>
      </section>

      <section className="headline-grid">
        <div className="surface-card today-card">
          <div className="section-header">
            <div>
              <p className="section-label">
                Coach plan
              </p>

              <h2>
                Today&apos;s session
              </h2>
            </div>

            {todaySession && (
              <span
                className={`status-badge ${
                  todaySession.isRestDay
                    ? "status-badge-neutral"
                    : todaySession.isKeySession
                    ? "status-badge-warning"
                    : "status-badge-primary"
                }`}
              >
                {getSessionTypeLabel(
                  todaySession.sessionType
                )}
              </span>
            )}
          </div>

          {todaySession ? (
            <div className="today-session">
              <h3>
                {todaySession.title}
              </h3>

              {todaySession.distance
                .display && (
                <p className="session-distance">
                  {
                    todaySession.distance
                      .display
                  }
                </p>
              )}

              <div className="coach-instructions">
                {todaySession.rawText
                  .split("\n")
                  .filter(Boolean)
                  .map(
                    (
                      line,
                      index
                    ) => (
                      <p
                        key={`${line}-${index}`}
                      >
                        {line}
                      </p>
                    )
                  )}
              </div>

              {todaySession.targetPaceText && (
                <div className="session-target">
                  <span>
                    Target guidance
                  </span>

                  <strong>
                    {
                      todaySession.targetPaceText
                    }
                  </strong>
                </div>
              )}

              {todayMatch && (
                <div className="execution-panel">
    <div className="execution-panel-heading">
  <div>
    <span>Plan versus Strava</span>
    <strong>{todayMatch.statusLabel}</strong>
  </div>

  <div className="execution-score">
    {todayMatch.statusLabel}
  </div>
</div>

<p className="execution-verdict">
                    {todayMatch.verdict}
                  </p>

                  <p className="execution-detail">
                    {todayMatch.detail}
                  </p>

                  {todayMatch.components
                    .filter(
                      (component) =>
                        component.available &&
                        component.key !==
                          "session-type"
                    )
                    .map(
                      (component) => (
                        <div
                          key={
                            component.key
                          }
                          className="execution-component"
                        >
                          <div>
                            <span>
                              {
                                component.label
                              }
                            </span>

                            <strong>
                              {
                                component.explanation
                              }
                            </strong>
                          </div>

                          <b>
                            {Math.round(
                              component.score
                            )}
                          </b>
                        </div>
                      )
                    )}
                </div>
              )}
            </div>
          ) : currentTrainingWeek ? (
            <div className="empty-session">
              <h3>
                Awaiting coach plan
              </h3>

              <p>
                The current week exists in
                Google Sheets, but
                today&apos;s session has not
                yet been populated.
              </p>
            </div>
          ) : (
            <div className="empty-session">
              <h3>
                No current week found
              </h3>

              <p>
                No coach-plan week currently
                covers today&apos;s date.
              </p>
            </div>
          )}
        </div>

        <div className="surface-card score-card">
          <div className="section-header">
            <div>
              <p className="section-label">
                Headline metric
              </p>

              <h2>
                Sub-3 Confidence
              </h2>
            </div>

            <span
              className={`status-badge ${getConfidenceBadgeClass(
                sub3Confidence.score
              )}`}
            >
              {sub3Confidence.label}
            </span>
          </div>

          <div
            className="score-ring"
            style={{
              background: `conic-gradient(
                #2563eb 0deg,
                #2563eb ${
                  sub3Confidence.score *
                  3.6
                }deg,
                #e2e8f0 ${
                  sub3Confidence.score *
                  3.6
                }deg,
                #e2e8f0 360deg
              )`,
            }}
          >
            <div>
              <strong>
                {sub3Confidence.score}
              </strong>

              <span>/100</span>
            </div>
          </div>

          <p className="score-summary">
            {sub3Confidence.summary}
          </p>

          <div className="confidence-highlights">
            <div>
              <span>
                Biggest strength
              </span>

              <strong>
                {
                  sub3Confidence.biggestStrength
                }
              </strong>
            </div>

            <div>
              <span>
                Biggest risk
              </span>

              <strong>
                {
                  sub3Confidence.biggestRisk
                }
              </strong>
            </div>

            <div>
              <span>
                Next milestone
              </span>

              <strong>
                {
                  sub3Confidence.nextMilestone
                }
              </strong>
            </div>
          </div>
        </div>
      </section>

      <section className="surface-card evidence-card">
        <div className="section-header">
          <div>
            <p className="section-label">
              Transparent scoring
            </p>

            <h2>
              Evidence behind the confidence
            </h2>
          </div>

          <strong className="evidence-total">
            {sub3Confidence.score}/100
          </strong>
        </div>

        <div className="confidence-pillars">
          {sub3Confidence.pillars.map(
            (pillar) => (
              <article
                key={pillar.key}
                className={`confidence-pillar ${getPillarToneClass(
                  pillar
                )}`}
              >
                <div className="confidence-pillar-heading">
                  <div>
                    <span>
                      {pillar.label}
                    </span>

                    <strong>
                      {pillar.score}
                    </strong>
                  </div>

                  <small>
                    {Math.round(
                      pillar.weight * 100
                    )}
                    % weight
                  </small>
                </div>

                <div className="confidence-progress">
                  <i
                    style={{
                      width: `${pillar.score}%`,
                    }}
                  />
                </div>

                <h3>
                  {pillar.headline}
                </h3>

                <p>
                  {pillar.detail}
                </p>
              </article>
            )
          )}
        </div>
      </section>

      <section className="surface-card week-card">
        <div className="section-header">
          <div>
            <p className="section-label">
              Coach plan versus Strava
            </p>

            <h2>This week</h2>
          </div>

          <div className="week-header-summary">
            <span className="status-badge status-badge-neutral">
              {trainingPhase}
            </span>

        <span className="week-score">
  {weekExecution.completionPercentage}% complete
</span>
          </div>
        </div>

        <div className="week-grid">
          {currentWeekDates.map(
            (date) => {
              const key = dateKey(date);

              const plannedSession =
                sessionsByDate.get(key) ||
                null;

              const dayRuns =
                runsByDate.get(key) ||
                [];

              const matchResult =
                matchesByDate.get(key) ||
                null;

              const isToday =
                key === todayKey;

              return (
                <article
                  key={key}
                  className={`week-day ${
                    isToday
                      ? "week-day-today"
                      : ""
                  }`}
                >
                  <div className="week-day-heading">
                    <span>
                      {date.toLocaleDateString(
                        "en-GB",
                        {
                          weekday:
                            "short",
                        }
                      )}
                    </span>

                    <strong>
                      {date.getDate()}
                    </strong>
                  </div>

                  <div
                    className={`day-status ${getMatchStatusClass(
                      matchResult
                    )}`}
                  >
                    <i />

                    {matchResult?.manualStatus
                      ? matchResult.statusLabel
                      : matchResult?.status === "upcoming"
                      ? "Upcoming"
                      : matchResult?.status === "rest"
                      ? "Rest day"
                      : plannedSession
                      ? "Awaiting review"
                      : "Awaiting plan"}
                  </div>

                  <p className="planned-title">
                    {plannedSession
                      ? plannedSession.title
                      : "Awaiting plan"}
                  </p>

                  {plannedSession
                    ?.distance.display && (
                    <small>
                      {
                        plannedSession
                          .distance.display
                      }
                    </small>
                  )}

                  {plannedSession &&
                    !plannedSession.isRestDay &&
                    matchResult?.status !== "upcoming" && (
                      <div className="week-review-buttons">
                        {(["completed", "partial", "missed"] as const).map(
                          (status) => (
                            <button
                              type="button"
                              key={status}
                              data-status={status}
                              className={
                                matchResult?.manualStatus === status
                                  ? "is-selected"
                                  : ""
                              }
                              disabled={savingReviewId === plannedSession.id}
                              onClick={() =>
                                saveSessionReview(plannedSession.id, status)
                              }
                            >
                              {status === "completed"
                                ? "Done"
                                : status === "partial"
                                ? "Partial"
                                : "Missed"}
                            </button>
                          )
                        )}
                      </div>
                    )}

                  {dayRuns.length > 0 && (
                    <div className="completed-run">
                      <span>
                        Strava
                      </span>

                      <strong>
                        {dayRuns
                          .reduce(
                            (
                              sum,
                              run
                            ) =>
                              sum +
                              getRunDistanceKm(
                                run
                              ),
                            0
                          )
                          .toFixed(1)}{" "}
                        km
                      </strong>
                    </div>
                  )}
                </article>
              );
            }
          )}
        </div>
      </section>

      <WeeklyTrainingVerdict
        assessment={weeklyAssessment}
        weekLabel={formatWeekLabel(
          currentTrainingWeek
        )}
        phaseLabel={trainingPhase}
      />

      <section className="surface-card latest-card">
        <div className="section-header">
          <div>
            <p className="section-label">
              Most recent activity
            </p>

            <h2>
              Latest Strava run
            </h2>
          </div>

          <Link
            href="/runs"
            className="ghost-button"
          >
            Open training log
          </Link>
        </div>

        {latestRun ? (
          <div className="latest-layout">
            <div className="latest-heading">
              <span className="status-badge status-badge-primary">
                {latestRun.runType ||
                  "Run"}
              </span>

              <h3>
                {latestRun.name ||
                  "Completed run"}
              </h3>

              <p>
                {formatDisplayDate(
                  latestRun.date
                )}
              </p>
            </div>

            <div className="latest-stats">
              <div>
                <span>Distance</span>

                <strong>
                  {getRunDistanceKm(
                    latestRun
                  ).toFixed(2)}{" "}
                  km
                </strong>
              </div>

              <div>
                <span>Time</span>

                <strong>
                  {secondsToTime(
                    getRunTimeSeconds(
                      latestRun
                    )
                  )}
                </strong>
              </div>

              <div>
                <span>Pace</span>

                <strong>
                  {formatPace(
                    getRunPaceSeconds(
                      latestRun
                    )
                  )}
                </strong>
              </div>

              <div>
                <span>
                  Average HR
                </span>

                <strong>
                  {latestRun.averageHeartrate ||
                    latestRun.avgHr ||
                    "N/A"}
                </strong>
              </div>
            </div>
          </div>
        ) : (
          <div className="empty-session">
            <p>
              No Strava run data is
              currently available.
            </p>
          </div>
        )}
      </section>

      <style jsx>{`
        .project-dashboard {
          gap: 20px;
        }

        .loading-state {
          min-height: 65vh;
          display: grid;
          place-items: center;
          align-content: center;
          gap: 14px;
          color: var(
            --colour-slate-500
          );
        }

        .loading-state p {
          margin: 0;
        }

        .loading-spinner {
          width: 34px;
          height: 34px;
          border: 3px solid
            var(--colour-slate-200);
          border-top-color:
            var(--colour-blue-600);
          border-radius: 999px;
          animation: spin 800ms
            linear infinite;
        }

        .error-card {
          min-height: 320px;
          padding: 36px;
          display: grid;
          align-content: center;
        }

        .error-card h1 {
          margin: 8px 0 12px;
          font-size: 40px;
        }

        .error-card p:last-child {
          max-width: 700px;
          margin: 0;
          color: var(
            --colour-slate-300
          );
        }

        .plan-warning {
          padding: 13px 15px;
          color: #92400e;
          border: 1px solid
            #fde68a;
          border-radius: 11px;
          background: #fffbeb;
          font-size: 12px;
        }

        .hero-card {
          padding: clamp(
            24px,
            3vw,
            36px
          );
        }

        .hero-main {
          display: grid;
          grid-template-columns:
            minmax(0, 1fr) auto;
          gap: 32px;
        }

        .hero-kicker {
          margin: 0;
          color: var(
            --colour-blue-400
          );
          font-size: 11px;
          font-weight: 780;
          letter-spacing: 0.13em;
          text-transform: uppercase;
        }

        .hero-kicker span {
          margin: 0 7px;
          color: var(
            --colour-slate-500
          );
        }

        .hero-card h1 {
          margin: 15px 0 0;
          color: #ffffff;
          font-size: clamp(
            38px,
            6vw,
            66px
          );
          font-weight: 790;
          letter-spacing: -0.06em;
          line-height: 0.98;
        }

        .hero-description {
          max-width: 700px;
          margin: 17px 0 0;
          color: var(
            --colour-slate-300
          );
          line-height: 1.7;
        }

        .countdown-card {
          min-width: 190px;
          padding: 19px;
          border: 1px solid
            rgba(
              96,
              165,
              250,
              0.24
            );
          border-radius: 15px;
          background: rgba(
            255,
            255,
            255,
            0.045
          );
        }

        .countdown-card > p {
          margin: 0;
          color: var(
            --colour-slate-400
          );
          font-size: 10px;
          font-weight: 760;
          letter-spacing: 0.09em;
          text-transform: uppercase;
        }

        .countdown-value {
          margin-top: 9px;
          display: flex;
          align-items: flex-end;
          gap: 8px;
        }

        .countdown-value strong {
          color: #ffffff;
          font-size: 52px;
          letter-spacing: -0.065em;
          line-height: 0.95;
        }

        .countdown-value span {
          padding-bottom: 6px;
          color: var(
            --colour-blue-400
          );
          font-size: 11px;
          font-weight: 750;
          text-transform: uppercase;
        }

        .countdown-card small {
          margin-top: 12px;
          display: block;
          color: var(
            --colour-slate-400
          );
        }

        .hero-footer {
          margin-top: 28px;
          padding-top: 22px;
          display: flex;
          align-items: flex-end;
          justify-content:
            space-between;
          gap: 24px;
          border-top: 1px solid
            rgba(
              148,
              163,
              184,
              0.14
            );
        }

        .hero-status {
          max-width: 650px;
        }

        .hero-status p {
          margin: 11px 0 0;
          color: var(
            --colour-slate-300
          );
          line-height: 1.6;
        }

        .target-summary {
          display: flex;
          gap: 30px;
          text-align: right;
        }

        .target-summary span {
          display: block;
          color: var(
            --colour-slate-400
          );
          font-size: 9px;
          font-weight: 740;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }

        .target-summary strong {
          margin-top: 5px;
          display: block;
          color: #ffffff;
          font-size: 16px;
        }

        .headline-grid {
          display: grid;
          grid-template-columns:
            minmax(0, 1.2fr)
            minmax(340px, 0.8fr);
          gap: 20px;
        }

        .today-card,
        .score-card,
        .evidence-card,
        .week-card,
        .latest-card {
          padding: 22px;
        }

        .section-header {
          display: flex;
          align-items: flex-start;
          justify-content:
            space-between;
          gap: 16px;
        }

        .section-header h2 {
          margin: 5px 0 0;
          color: var(
            --colour-slate-950
          );
          font-size: 20px;
          font-weight: 730;
          letter-spacing: -0.025em;
        }

        .today-session,
        .empty-session {
          margin-top: 24px;
        }

        .today-session h3,
        .empty-session h3 {
          margin: 0;
          color: var(
            --colour-slate-950
          );
          font-size: clamp(
            25px,
            4vw,
            37px
          );
          font-weight: 760;
          letter-spacing: -0.045em;
        }

        .session-distance {
          margin: 8px 0 0;
          color: var(
            --colour-blue-600
          );
          font-size: 18px;
          font-weight: 730;
        }

        .coach-instructions {
          margin-top: 20px;
          padding: 17px;
          border-radius: 13px;
          background: var(
            --colour-slate-50
          );
        }

        .coach-instructions p {
          margin: 0 0 6px;
          color: var(
            --colour-slate-700
          );
        }

        .coach-instructions p:last-child {
          margin-bottom: 0;
        }

        .session-target {
          margin-top: 14px;
          display: flex;
          align-items: center;
          justify-content:
            space-between;
          gap: 14px;
        }

        .session-target span {
          color: var(
            --colour-slate-500
          );
          font-size: 10px;
          font-weight: 730;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }

        .session-target strong {
          color: var(
            --colour-slate-950
          );
        }

        .execution-panel {
          margin-top: 20px;
          padding: 17px;
          border: 1px solid
            var(--colour-border);
          border-radius: 14px;
          background: #ffffff;
        }

        .execution-panel-heading {
          display: flex;
          align-items: center;
          justify-content:
            space-between;
          gap: 16px;
        }

        .execution-panel-heading span {
          display: block;
          color: var(
            --colour-slate-500
          );
          font-size: 9px;
          font-weight: 750;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }

        .execution-panel-heading strong {
          margin-top: 5px;
          display: block;
          color: var(
            --colour-slate-950
          );
          font-size: 17px;
        }

        .execution-score {
          min-width: 62px;
          height: 62px;
          display: grid;
          place-items: center;
          border-radius: 50%;
          font-size: 21px;
          font-weight: 800;
        }

        .execution-score small {
          margin-left: -8px;
          font-size: 10px;
        }

        .execution-score-success {
          color: #166534;
          background: #dcfce7;
        }

        .execution-score-primary {
          color: #1d4ed8;
          background: #dbeafe;
        }

        .execution-score-warning {
          color: #92400e;
          background: #fef3c7;
        }

        .execution-score-neutral {
          color: #475569;
          background: #f1f5f9;
        }

        .execution-verdict {
          margin: 16px 0 0;
          color: var(
            --colour-slate-950
          );
          font-weight: 720;
        }

        .execution-detail {
          margin: 7px 0 0;
          color: var(
            --colour-slate-600
          );
          line-height: 1.6;
        }

        .execution-component {
          margin-top: 13px;
          padding-top: 13px;
          display: flex;
          align-items: flex-start;
          justify-content:
            space-between;
          gap: 14px;
          border-top: 1px solid
            var(--colour-border);
        }

        .execution-component span {
          display: block;
          color: var(
            --colour-slate-500
          );
          font-size: 9px;
          font-weight: 750;
          letter-spacing: 0.06em;
          text-transform: uppercase;
        }

        .execution-component strong {
          margin-top: 4px;
          display: block;
          color: var(
            --colour-slate-700
          );
          font-size: 11px;
          font-weight: 550;
          line-height: 1.5;
        }

        .execution-component b {
          color: var(
            --colour-slate-950
          );
          font-size: 14px;
        }

        .empty-session p {
          max-width: 650px;
          margin: 11px 0 0;
          color: var(
            --colour-slate-600
          );
          line-height: 1.65;
        }

        .score-card {
          display: grid;
          align-content: start;
          justify-items: center;
        }

        .score-card .section-header {
          width: 100%;
        }

        .score-ring {
          width: 168px;
          height: 168px;
          margin-top: 25px;
          padding: 12px;
          display: grid;
          place-items: center;
          border-radius: 999px;
        }

        .score-ring > div {
          width: 100%;
          height: 100%;
          display: grid;
          place-items: center;
          align-content: center;
          border-radius: 999px;
          background: #ffffff;
        }

        .score-ring strong {
          color: var(
            --colour-slate-950
          );
          font-size: 52px;
          letter-spacing: -0.065em;
          line-height: 0.9;
        }

        .score-ring span {
          margin-top: 8px;
          color: var(
            --colour-slate-500
          );
          font-size: 11px;
          font-weight: 680;
        }

        .score-summary {
          max-width: 330px;
          margin: 20px 0 0;
          color: var(
            --colour-slate-600
          );
          text-align: center;
          line-height: 1.6;
        }

        .confidence-highlights {
          width: 100%;
          margin-top: 22px;
          display: grid;
          gap: 9px;
        }

        .confidence-highlights > div {
          padding: 12px 13px;
          border-radius: 11px;
          background: var(
            --colour-slate-50
          );
        }

        .confidence-highlights span {
          display: block;
          color: var(
            --colour-slate-500
          );
          font-size: 8px;
          font-weight: 750;
          letter-spacing: 0.07em;
          text-transform: uppercase;
        }

        .confidence-highlights strong {
          margin-top: 5px;
          display: block;
          color: var(
            --colour-slate-950
          );
          font-size: 11px;
          line-height: 1.45;
        }

        .evidence-total {
          color: var(
            --colour-blue-600
          );
          font-size: 25px;
          letter-spacing: -0.04em;
        }

        .confidence-pillars {
          margin-top: 20px;
          display: grid;
          grid-template-columns:
            repeat(
              3,
              minmax(0, 1fr)
            );
          gap: 12px;
        }

        .confidence-pillar {
          padding: 16px;
          border: 1px solid
            var(--colour-border);
          border-radius: 13px;
          background: var(
            --colour-slate-50
          );
        }

        .confidence-pillar-heading {
          display: flex;
          align-items: flex-start;
          justify-content:
            space-between;
          gap: 12px;
        }

        .confidence-pillar-heading span {
          display: block;
          color: var(
            --colour-slate-600
          );
          font-size: 10px;
          font-weight: 720;
        }

        .confidence-pillar-heading strong {
          margin-top: 4px;
          display: block;
          color: var(
            --colour-slate-950
          );
          font-size: 26px;
          letter-spacing: -0.04em;
        }

        .confidence-pillar-heading small {
          color: var(
            --colour-slate-500
          );
          font-size: 8px;
          font-weight: 680;
          text-transform: uppercase;
        }

        .confidence-progress {
          height: 6px;
          margin-top: 13px;
          overflow: hidden;
          border-radius: 999px;
          background: var(
            --colour-slate-200
          );
        }

        .confidence-progress i {
          height: 100%;
          display: block;
          border-radius: inherit;
          background: var(
            --colour-blue-600
          );
        }

        .confidence-pillar-strong
          .confidence-progress
          i {
          background: #16a34a;
        }

        .confidence-pillar-positive
          .confidence-progress
          i {
          background: #2563eb;
        }

        .confidence-pillar-developing
          .confidence-progress
          i {
          background: #f59e0b;
        }

        .confidence-pillar-risk
          .confidence-progress
          i {
          background: #dc2626;
        }

        .confidence-pillar h3 {
          margin: 15px 0 0;
          color: var(
            --colour-slate-950
          );
          font-size: 12px;
          line-height: 1.4;
        }

        .confidence-pillar p {
          margin: 7px 0 0;
          color: var(
            --colour-slate-600
          );
          font-size: 10px;
          line-height: 1.55;
        }

        .metrics-grid {
          display: grid;
          grid-template-columns:
            repeat(
              4,
              minmax(0, 1fr)
            );
          gap: 16px;
        }

        .metric-card {
          min-height: 142px;
          padding: 20px;
        }

        .metric-card
          .metric-value {
          margin: 17px 0 8px;
        }

        .week-header-summary {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .week-score {
          padding: 6px 10px;
          border-radius: 999px;
          font-size: 10px;
          font-weight: 740;
        }

        .week-grid {
          margin-top: 21px;
          display: grid;
          grid-template-columns:
            repeat(
              7,
              minmax(0, 1fr)
            );
          gap: 9px;
        }

        .week-day {
          min-height: 210px;
          padding: 13px;
          border: 1px solid
            var(--colour-border);
          border-radius: 13px;
          background: var(
            --colour-slate-50
          );
        }

        .week-day-today {
          border-color: rgba(
            37,
            99,
            235,
            0.48
          );
          background: var(
            --colour-blue-50
          );
        }

        .week-day-heading {
          display: flex;
          align-items: baseline;
          justify-content:
            space-between;
        }

        .week-day-heading span {
          color: var(
            --colour-slate-500
          );
          font-size: 10px;
          font-weight: 760;
          letter-spacing: 0.07em;
          text-transform: uppercase;
        }

        .week-day-heading strong {
          color: var(
            --colour-slate-950
          );
          font-size: 22px;
        }

        .day-status {
          margin-top: 15px;
          display: flex;
          align-items: center;
          gap: 6px;
          color: var(
            --colour-slate-500
          );
          font-size: 9px;
          font-weight: 690;
          text-transform: uppercase;
        }

        .day-status i {
          width: 7px;
          height: 7px;
          border-radius: 999px;
          background: var(
            --colour-slate-300
          );
        }

        .day-status-completed i {
          background: var(
            --colour-success-500
          );
        }

        .day-status-today i {
          background: var(
            --colour-blue-600
          );
        }

        .day-status-partial i {
          background: #f59e0b;
        }

        .day-status-missed i {
          background: #dc2626;
        }

        .planned-title {
          margin: 13px 0 0;
          color: var(
            --colour-slate-950
          );
          font-size: 11px;
          font-weight: 680;
          line-height: 1.4;
        }

        .week-day small {
          margin-top: 5px;
          display: block;
          color: var(
            --colour-slate-500
          );
        }

        .day-execution-score {
          margin-top: 14px;
          display: flex;
          align-items: baseline;
          justify-content:
            space-between;
          gap: 10px;
        }

        .day-execution-score span {
          color: var(
            --colour-slate-500
          );
          font-size: 8px;
          font-weight: 730;
          text-transform: uppercase;
        }

        .day-execution-score strong {
          color: var(
            --colour-slate-950
          );
          font-size: 13px;
        }

        .completed-run {
          margin-top: 12px;
          padding-top: 11px;
          border-top: 1px solid
            var(--colour-border);
        }

        .completed-run span {
          display: block;
          color: var(
            --colour-success-600
          );
          font-size: 9px;
          font-weight: 730;
          text-transform: uppercase;
        }

        .completed-run strong {
          margin-top: 4px;
          display: block;
          color: var(
            --colour-slate-950
          );
          font-size: 12px;
        }

        .latest-layout {
          margin-top: 21px;
          display: grid;
          grid-template-columns:
            minmax(220px, 1fr)
            minmax(0, 2fr);
          gap: 25px;
          align-items: end;
        }

        .latest-heading h3 {
          margin: 13px 0 0;
          color: var(
            --colour-slate-950
          );
          font-size: 24px;
          letter-spacing: -0.035em;
        }

        .latest-heading p {
          margin: 5px 0 0;
          color: var(
            --colour-slate-500
          );
        }

        .latest-stats {
          display: grid;
          grid-template-columns:
            repeat(
              4,
              minmax(0, 1fr)
            );
          gap: 10px;
        }

        .latest-stats div {
          padding: 14px;
          border-radius: 11px;
          background: var(
            --colour-slate-50
          );
        }

        .latest-stats span {
          display: block;
          color: var(
            --colour-slate-500
          );
          font-size: 9px;
          font-weight: 730;
          letter-spacing: 0.06em;
          text-transform: uppercase;
        }

        .latest-stats strong {
          margin-top: 6px;
          display: block;
          color: var(
            --colour-slate-950
          );
          font-size: 14px;
        }

        @keyframes spin {
          to {
            transform: rotate(
              360deg
            );
          }
        }

        @media (
          max-width: 1180px
        ) {
          .metrics-grid {
            grid-template-columns:
              repeat(
                2,
                minmax(0, 1fr)
              );
          }

          .confidence-pillars {
            grid-template-columns:
              repeat(
                2,
                minmax(0, 1fr)
              );
          }

          .week-grid {
            grid-template-columns:
              repeat(
                4,
                minmax(0, 1fr)
              );
          }
        }

        @media (
          max-width: 900px
        ) {
          .headline-grid {
            grid-template-columns: 1fr;
          }

          .hero-main {
            grid-template-columns: 1fr;
          }

          .countdown-card {
            max-width: 240px;
          }

          .hero-footer {
            align-items: flex-start;
            flex-direction: column;
          }

          .target-summary {
            width: 100%;
            justify-content:
              space-between;
            text-align: left;
          }
        }

        @media (
          max-width: 680px
        ) {
          .confidence-pillars {
            grid-template-columns: 1fr;
          }

          .week-grid {
            grid-template-columns:
              repeat(
                2,
                minmax(0, 1fr)
              );
          }

          .latest-layout {
            grid-template-columns: 1fr;
          }

          .latest-stats {
            grid-template-columns:
              repeat(
                2,
                minmax(0, 1fr)
              );
          }

          .target-summary {
            flex-direction: column;
            gap: 15px;
          }

          .week-header-summary {
            align-items: flex-end;
            flex-direction: column;
          }
        }

        @media (
          max-width: 460px
        ) {
          .metrics-grid,
          .latest-stats {
            grid-template-columns: 1fr;
          }
        }

        /* Mission-control dashboard composition */
        .project-dashboard {
          display: grid;
          grid-template-columns:
            minmax(0, 1.15fr)
            minmax(420px, 0.85fr);
          grid-template-areas:
            "race race"
            "today week"
            "confidence week"
            "evidence evidence"
            "verdict verdict"
            "latest latest";
          gap: 18px;
        }

        .project-dashboard > .plan-warning {
          grid-column: 1 / -1;
        }

        .hero-card {
          grid-area: race;
          min-height: 0;
          padding: 22px 26px;
          overflow: hidden;
          background:
            radial-gradient(
              circle at 78% -40%,
              rgba(56, 189, 248, 0.34),
              transparent 35%
            ),
            linear-gradient(
              118deg,
              #071a38 0%,
              #0b2f67 62%,
              #075985 100%
            );
          box-shadow:
            0 20px 46px rgba(2, 12, 27, 0.2),
            inset 0 1px 0 rgba(255, 255, 255, 0.08);
        }

        .hero-card::after {
          width: 430px;
          height: 430px;
          right: -150px;
          bottom: -350px;
          border: 54px solid rgba(255, 255, 255, 0.045);
          background: transparent;
        }

        .hero-main {
          grid-template-columns:
            minmax(0, 1fr)
            auto;
          align-items: center;
          gap: 28px;
        }

        .hero-card h1 {
          margin-top: 7px;
          font-size: clamp(28px, 3vw, 40px);
        }

        .hero-description {
          display: none;
        }

        .hero-kicker {
          font-size: 10px;
          letter-spacing: 0.16em;
        }

        .countdown-card {
          min-width: 144px;
          padding: 13px 17px;
          border-color: rgba(255, 255, 255, 0.14);
          border-radius: 14px;
          background: rgba(2, 12, 27, 0.24);
          backdrop-filter: blur(12px);
        }

        .countdown-value strong {
          font-size: 34px;
        }

        .hero-footer {
          margin-top: 18px;
          padding-top: 16px;
          align-items: center;
        }

        .hero-status {
          max-width: 430px;
        }

        .hero-status p {
          display: none;
        }

        .target-summary {
          flex: 1;
          justify-content: flex-end;
          gap: clamp(24px, 4vw, 54px);
        }

        .target-summary div {
          position: relative;
        }

        .target-summary div + div::before {
          content: "";
          position: absolute;
          top: 2px;
          bottom: 2px;
          left: calc(clamp(24px, 4vw, 54px) / -2);
          width: 1px;
          background: rgba(255, 255, 255, 0.13);
        }

        .headline-grid {
          display: contents;
        }

        .today-card {
          grid-area: today;
          position: relative;
          min-width: 0;
          min-height: 410px;
          padding: 28px;
          overflow: hidden;
          color: #ffffff;
          border: 1px solid rgba(96, 165, 250, 0.18);
          background:
            linear-gradient(
              180deg,
              rgba(7, 23, 52, 0.22),
              rgba(7, 23, 52, 0.94)
            ),
            radial-gradient(
              circle at 90% 0%,
              rgba(37, 99, 235, 0.58),
              transparent 42%
            ),
            linear-gradient(
              145deg,
              #12366f,
              #071a38 68%
            );
          box-shadow: 0 22px 50px rgba(2, 12, 27, 0.2);
        }

        .today-card::before {
          content: "";
          position: absolute;
          inset: auto -8% -38% 32%;
          height: 68%;
          border-radius: 50% 50% 0 0;
          opacity: 0.42;
          background:
            repeating-linear-gradient(
              105deg,
              transparent 0 26px,
              rgba(125, 211, 252, 0.16) 27px 29px
            );
          transform: rotate(-8deg);
          pointer-events: none;
        }

        .today-card > * {
          position: relative;
          z-index: 1;
        }

        .today-card .section-label,
        .today-card .section-header h2 {
          color: #ffffff;
        }

        .today-card .section-label {
          opacity: 0.65;
        }

        .today-session h3 {
          max-width: 680px;
          margin-top: 28px;
          color: #ffffff;
          font-size: clamp(30px, 4vw, 50px);
          line-height: 0.98;
          letter-spacing: -0.055em;
        }

        .session-distance {
          color: #7dd3fc;
          font-size: 18px;
        }

        .coach-instructions {
          max-width: 660px;
          padding: 17px 19px;
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 14px;
          color: rgba(255, 255, 255, 0.86);
          background: rgba(2, 12, 27, 0.28);
          backdrop-filter: blur(10px);
        }

        .session-target {
          border-color: rgba(125, 211, 252, 0.22);
          background: rgba(14, 116, 144, 0.24);
        }

        .session-target span {
          color: rgba(255, 255, 255, 0.62);
        }

        .session-target strong {
          color: #ffffff;
        }

        .execution-panel {
          border-color: rgba(255, 255, 255, 0.1);
          background: rgba(2, 12, 27, 0.42);
        }

        .execution-panel span,
        .execution-detail {
          color: rgba(255, 255, 255, 0.65);
        }

        .execution-panel strong,
        .execution-verdict,
        .execution-component strong {
          color: #ffffff;
        }

        .execution-component {
          border-top-color: rgba(255, 255, 255, 0.09);
        }

        .score-card {
          grid-area: confidence;
          min-height: 0;
          padding: 22px 24px;
          display: grid;
          grid-template-columns: auto 112px;
          gap: 12px 22px;
          align-items: center;
          border: 1px solid #dbeafe;
          background:
            radial-gradient(
              circle at 100% 0,
              rgba(37, 99, 235, 0.11),
              transparent 42%
            ),
            #ffffff;
        }

        .score-card .section-header {
          align-self: end;
        }

        .score-ring {
          grid-column: 2;
          grid-row: 1 / span 2;
          width: 104px;
          height: 104px;
          margin: 0;
        }

        .score-ring::before {
          inset: 9px;
        }

        .score-ring strong {
          font-size: 31px;
        }

        .score-summary {
          margin: 0;
          text-align: left;
        }

        .confidence-highlights {
          grid-column: 1 / -1;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          margin-top: 6px;
          padding-top: 16px;
        }

        .week-card {
          grid-area: week;
          min-width: 0;
          padding: 26px;
          border: 1px solid rgba(96, 165, 250, 0.15);
          color: #ffffff;
          background:
            linear-gradient(
              155deg,
              #0b2348,
              #07162f
            );
          box-shadow: 0 22px 50px rgba(2, 12, 27, 0.17);
        }

        .week-card .section-header h2,
        .week-card .week-score {
          color: #ffffff;
        }

        .week-card .section-label {
          color: #7dd3fc;
        }

        .week-grid {
          grid-template-columns: 1fr;
          gap: 9px;
          margin-top: 18px;
        }

        .week-day {
          min-height: 0;
          padding: 12px 14px;
          display: grid;
          grid-template-columns: 48px minmax(0, 1fr);
          column-gap: 13px;
          align-items: center;
          border-color: rgba(148, 163, 184, 0.12);
          background: rgba(255, 255, 255, 0.035);
        }

        .week-day-today {
          border-color: rgba(96, 165, 250, 0.66);
          background:
            linear-gradient(
              90deg,
              rgba(37, 99, 235, 0.3),
              rgba(37, 99, 235, 0.09)
            );
          box-shadow: inset 3px 0 0 #60a5fa;
        }

        .week-day-heading {
          grid-row: 1 / span 4;
          padding-right: 9px;
          border-right: 1px solid rgba(148, 163, 184, 0.12);
        }

        .week-day-heading span {
          color: rgba(255, 255, 255, 0.55);
        }

        .week-day-heading strong,
        .planned-title,
        .completed-run strong {
          color: #ffffff;
        }

        .day-status,
        .week-day small {
          color: rgba(255, 255, 255, 0.62);
        }

        .day-status,
        .planned-title,
        .week-day > small,
        .week-review-buttons,
        .completed-run {
          grid-column: 2;
        }

        .day-status {
          margin-top: 0;
        }

        .planned-title {
          margin-top: 3px;
          font-size: 14px;
          line-height: 1.28;
        }

        .week-day > small {
          margin-top: 2px;
        }

        .week-review-buttons {
          margin-top: 7px;
          max-width: 100%;
        }

        .week-review-buttons button {
          min-width: 0;
          padding-inline: 9px;
          color: rgba(255, 255, 255, 0.68);
          border-color: rgba(148, 163, 184, 0.18);
          background: rgba(255, 255, 255, 0.045);
        }

        .week-review-buttons button[data-status="completed"].is-selected {
          color: #ffffff;
          border-color: #22c55e;
          background: #16a34a;
          box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.2);
        }

        .week-review-buttons button[data-status="partial"].is-selected {
          color: #ffffff;
          border-color: #f59e0b;
          background: #d97706;
          box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.2);
        }

        .week-review-buttons button[data-status="missed"].is-selected {
          color: #ffffff;
          border-color: #ef4444;
          background: #dc2626;
          box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.2);
        }

        .completed-run {
          margin-top: 6px;
          padding-top: 6px;
          border-top-color: rgba(148, 163, 184, 0.1);
        }

        .metrics-grid {
          grid-area: metrics;
          gap: 12px;
        }

        .metric-card {
          position: relative;
          overflow: hidden;
          border: 1px solid #dbeafe;
          box-shadow: 0 10px 24px rgba(15, 23, 42, 0.055);
        }

        .metric-card::after {
          content: "";
          position: absolute;
          inset: auto 18px 0;
          height: 3px;
          border-radius: 3px 3px 0 0;
          background: linear-gradient(90deg, #2563eb, #38bdf8);
        }

        .evidence-card {
          grid-area: evidence;
        }

        .project-dashboard > :global(.weekly-verdict-card) {
          grid-area: verdict;
        }

        .latest-card {
          grid-area: latest;
        }

        /* Unified blue dashboard surfaces */
        .score-card,
        .metric-card,
        .evidence-card,
        .latest-card {
          color: #ffffff;
          border-color: rgba(96, 165, 250, 0.18);
          background:
            radial-gradient(
              circle at 100% 0,
              rgba(37, 99, 235, 0.2),
              transparent 38%
            ),
            linear-gradient(145deg, #0b2f67, #071a38 72%);
          box-shadow: 0 18px 42px rgba(2, 12, 27, 0.16);
        }

        .score-card .section-header h2,
        .evidence-card .section-header h2,
        .latest-card .section-header h2,
        .metric-card strong,
        .confidence-pillar-heading strong,
        .confidence-pillar h3 {
          color: #ffffff;
        }

        .score-card .section-label,
        .evidence-card .section-label,
        .latest-card .section-label,
        .metric-card span,
        .metric-card p,
        .score-summary,
        .confidence-pillar-heading span,
        .confidence-pillar-heading small,
        .confidence-pillar p {
          color: rgba(255, 255, 255, 0.66);
        }

        .score-ring > div {
          background: #0a234b;
        }

        .score-ring strong {
          color: #ffffff;
        }

        .score-ring span {
          color: rgba(255, 255, 255, 0.58);
        }

        .hero-kpi-strip {
          position: relative;
          z-index: 1;
          margin-top: 19px;
          padding-top: 17px;
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          border-top: 1px solid rgba(255, 255, 255, 0.12);
        }

        .hero-kpi-strip > div {
          min-width: 0;
          padding: 0 20px;
          border-left: 1px solid rgba(255, 255, 255, 0.1);
        }

        .hero-kpi-strip > div:first-child {
          padding-left: 0;
          border-left: 0;
        }

        .hero-kpi-strip > div:last-child {
          padding-right: 0;
        }

        .hero-kpi-strip span {
          display: block;
          overflow: hidden;
          color: rgba(255, 255, 255, 0.56);
          font-size: 8px;
          font-weight: 760;
          letter-spacing: 0.08em;
          text-overflow: ellipsis;
          text-transform: uppercase;
          white-space: nowrap;
        }

        .hero-kpi-strip strong {
          margin-top: 5px;
          display: block;
          color: #ffffff;
          font-size: 19px;
          letter-spacing: -0.035em;
          line-height: 1;
        }

        .confidence-highlights > div,
        .confidence-pillar {
          border: 1px solid rgba(125, 211, 252, 0.12);
          background: rgba(255, 255, 255, 0.055);
        }

        .confidence-highlights span {
          color: #7dd3fc;
        }

        .confidence-highlights strong {
          color: #ffffff;
        }

        .evidence-total {
          color: #60a5fa;
        }

        .confidence-progress {
          background: rgba(255, 255, 255, 0.12);
        }

        @media (max-width: 1120px) {
          .project-dashboard {
            grid-template-columns: minmax(0, 1fr);
            grid-template-areas:
              "race"
              "today"
              "confidence"
              "week"
              "evidence"
              "verdict"
              "latest";
          }

          .week-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }

          .headline-grid {
            display: contents;
          }
        }

        @media (max-width: 760px) {
          .hero-main,
          .hero-footer {
            display: grid;
            grid-template-columns: 1fr auto;
          }

          .target-summary {
            grid-column: 1 / -1;
            justify-content: space-between;
            text-align: left;
          }

          .hero-kpi-strip {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            row-gap: 16px;
          }

          .hero-kpi-strip > div {
            padding: 0 15px;
          }

          .hero-kpi-strip > div:nth-child(3) {
            padding-left: 0;
            border-left: 0;
          }

          .score-card {
            grid-template-columns: minmax(0, 1fr) 96px;
          }

          .score-ring {
            width: 92px;
            height: 92px;
          }

          .week-grid {
            grid-template-columns: 1fr;
          }
        }

        @media (max-width: 560px) {
          .project-dashboard {
            gap: 13px;
          }

          .hero-card,
          .today-card,
          .score-card,
          .week-card {
            padding: 19px;
          }

          .hero-kpi-strip {
            margin-top: 16px;
          }

          .hero-main {
            grid-template-columns: 1fr;
          }

          .countdown-card {
            width: 100%;
            max-width: none;
          }

          .hero-footer {
            grid-template-columns: 1fr;
          }

          .target-summary {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 15px;
          }

          .target-summary div + div::before {
            display: none;
          }

          .today-card {
            min-height: 0;
          }

          .today-session h3 {
            font-size: 34px;
          }

          .score-card {
            display: block;
          }

          .score-ring {
            margin: 20px auto;
          }

          .confidence-highlights {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </div>
  );
}
