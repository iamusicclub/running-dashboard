import type { MatchablePlannedSession } from "./session-matching";
import type { WorkoutBlock } from "./workout-plan";
import type { StravaRun } from "./strava-activity";

export type TrainingWeek = {
  id: string;
  weekEndingDate: string;
  weekStartingDate: string;
  sessions: MatchablePlannedSession[];
};

export const sessionTypes = {
  easy: "Easy run",
  recovery: "Recovery",
  threshold: "Threshold",
  interval: "Intervals",
  tempo: "Tempo",
  steady: "Steady",
  "long-run": "Long run",
  "marathon-pace": "Marathon pace",
  race: "Race",
  "cross-training": "Cross-training",
  rest: "Rest",
  other: "Other",
};
export type SessionType = keyof typeof sessionTypes;
export type PlanEdit = {
  type: SessionType;
  distance: string;
  pace: string;
  blocks?: WorkoutBlock[];
  description?: string;
};
export type Metric = "pace" | "heart" | "elevation";
export type Trend = "speed" | "aerobic" | "distance";
export type Point = {
  label: string;
  shortLabel?: string;
  value: number | null;
};
export type Assessment = {
  title: string;
  evidence: string;
  meaning: string;
  next: string;
};

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});
const fullDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  dateStyle: "long",
});
export const shortDate = (day: string) =>
  dateFormatter.format(new Date(day + "T12:00:00Z"));
export const fullDate = (day: string) =>
  fullDateFormatter.format(new Date(day + "T12:00:00Z"));
export const utcDay = (date: Date) => date.toISOString().slice(0, 10);
export const ukDay = (date: Date) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" }).format(date);
export function shiftDay(day: string, days: number) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return utcDay(date);
}
export const formatNumber = (value: number) =>
  value.toLocaleString("en-GB", { maximumFractionDigits: 1 });

export function paceText(seconds: number) {
  const whole = Math.round(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}
export function duration(seconds: number) {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  return hours
    ? hours + ":" + paceText(whole % 3600).padStart(5, "0")
    : paceText(whole);
}
export const perKm = (metres: number, seconds: number) =>
  metres > 0 && seconds > 0 ? (1000 * seconds) / metres : null;
export function paceBand(text: string | null | undefined) {
  const matches = Array.from(
    (text ?? "").matchAll(/\b(\d{1,2}):([0-5]\d)\b/g),
    (match) => Number(match[1]) * 60 + Number(match[2]),
  );
  if (
    !matches.length ||
    matches.length > 2 ||
    matches.some((value) => value < 120 || value > 1200)
  )
    return null;
  return [Math.min(...matches), Math.max(...matches)] as const;
}
export const labelType = (type: string) =>
  sessionTypes[type as SessionType] ?? type;
export const sessionDistance = (session: MatchablePlannedSession) =>
  session.distance.maximumKm ?? session.distance.minimumKm;

export function editableDistance(session: MatchablePlannedSession) {
  const { minimumKm: minimum, maximumKm: maximum } = session.distance;
  if (minimum !== null && maximum !== null && minimum !== maximum)
    return `${minimum}–${maximum}`;
  return String(minimum ?? maximum ?? "");
}

export function withEdit(
  session: MatchablePlannedSession,
  edit?: PlanEdit,
): MatchablePlannedSession {
  if (!edit) return session;
  const [a, b = a] = edit.distance
    .trim()
    .replace(/–/g, "-")
    .split("-")
    .map((part) => Number(part.trim()));
  const low = Math.min(a, b),
    high = Math.max(a, b);
  return {
    ...session,
    rawText: edit.description ?? session.rawText,
    title:
      edit.description?.trim().split("\n", 1)[0] ??
      (edit.type === session.sessionType ? session.title : labelType(edit.type)),
    sessionType: edit.type,
    isRestDay: edit.type === "rest",
    isKeySession: [
      "threshold",
      "interval",
      "tempo",
      "marathon-pace",
      "long-run",
      "race",
    ].includes(edit.type),
    distance:
      edit.distance === editableDistance(session)
        ? session.distance
        : edit.distance
          ? { minimumKm: low, maximumKm: high, display: edit.distance + " km" }
          : { minimumKm: null, maximumKm: null, display: "" },
    targetPaceText:
      edit.pace ||
      (paceBand(session.targetPaceText) ? null : session.targetPaceText),
  };
}

const quality = new Set<SessionType>([
  "threshold",
  "interval",
  "tempo",
  "marathon-pace",
  "race",
]);
const easy = new Set<SessionType>(["easy", "recovery"]);
const median = (values: number[]) => {
  const ordered = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2
    ? ordered[mid]
    : (ordered[mid - 1] + ordered[mid]) / 2;
};

export function progress(
  runs: StravaRun[],
  plannedTypes: ReadonlyMap<number, SessionType>,
  trend: Trend,
  range: number,
  today: string,
) {
  const weekday = new Date(today + "T12:00:00Z").getUTCDay();
  const last = shiftDay(today, (7 - weekday) % 7);
  const groups = new Map<string, number[]>();
  for (const run of runs) {
    if (run.date > today) continue;
    const weekday = new Date(run.date + "T12:00:00Z").getUTCDay();
    const week = shiftDay(run.date, (7 - weekday) % 7);
    const type = plannedTypes.get(run.id) ?? "other";
    const pace = perKm(run.distanceMeters, run.movingSeconds);
    let value = null;
    if (trend === "distance") value = run.distanceMeters / 1000;
    if (trend === "speed" && quality.has(type)) value = pace;
    if (
      trend === "aerobic" &&
      easy.has(type) &&
      run.averageHeartRate !== null &&
      run.averageHeartRate >= 135 &&
      run.averageHeartRate <= 145
    ) {
      value = pace;
    }
    if (value === null) continue;
    const bucket = groups.get(week) ?? [];
    bucket.push(value);
    groups.set(week, bucket);
  }
  const firstRecordedWeek = [...groups.keys()].sort()[0];
  return Array.from({ length: range }, (_, index): Point => {
    const end = shiftDay(last, 7 * (index - range + 1));
    const values = groups.get(end);
    const partial = end > today || (end === today && weekday === 0);
    const value = values?.length
      ? trend === "distance"
        ? values.reduce((a, b) => a + b, 0)
        : median(values)
      : trend === "distance" && firstRecordedWeek && end > firstRecordedWeek
        ? 0
        : null;
    return {
      label: `Week ending ${shortDate(end)}${partial ? " · in progress" : ""}`,
      shortLabel: shortDate(end),
      value,
    };
  });
}

export const trendDescriptions: Record<Trend, string> = {
  speed: "Median whole-run pace in runs matched to quality sessions",
  aerobic: "Median pace at 135–145 bpm on matched easy or recovery runs",
  distance: "Weekly distance from Strava",
};

export function assessTrend(points: Point[], trend: Trend): Assessment {
  const observed = points.flatMap((point) =>
    point.value === null || point.label.endsWith("in progress")
      ? []
      : [point.value],
  );
  const first = observed[0];
  const last = observed.at(-1);
  if (observed.length < 2 || last === undefined)
    return {
      title: "More comparable weeks needed",
      evidence: `${observed.length} completed ${observed.length === 1 ? "week has" : "weeks have"} matching data in this view. Weeks with no qualifying runs appear as gaps.`,
      meaning:
        "A sequence of comparable weeks is needed to assess a trend. The current week is shown as it builds.",
      next: "Check the selected period and the session types in the weekly plan.",
    };
  if (trend === "distance")
    return {
      title: "How your weekly distance moved",
      evidence: `The first and latest measured weeks were ${formatNumber(first)} km and ${formatNumber(last)} km. The peak was ${formatNumber(Math.max(...observed))} km across ${observed.length} completed weeks with data.`,
      meaning:
        "This shows the running volume recorded in Strava. Session intensity and recovery explain how hard that volume was to absorb.",
      next: "Check that the weeks include all your runs before drawing a conclusion about mileage.",
    };
  const change = Math.round(last - first);
  return {
    title:
      change < 0
        ? "The latest comparable week was quicker"
        : change > 0
          ? "The latest comparable week was slower"
          : "Pace held steady across the comparison",
    evidence: `The first and latest measured weeks were ${paceText(first)}/km and ${paceText(last)}/km across ${observed.length} completed weeks with matching data.`,
    meaning:
      trend === "speed"
        ? "Whole-session pace also reflects warm-up, recoveries and terrain. Compare similar workout structures before treating the difference as a speed gain."
        : "The common heart-rate range helps compare easy efforts. Route, weather and heart-rate recording quality can still influence the result.",
    next: "Repeat a familiar session and look for the same pattern across several weeks.",
  };
}
