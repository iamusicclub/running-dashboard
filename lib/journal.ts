import type { MatchablePlannedSession } from "./session-matching";
import type { WorkoutBlock } from "./workout-plan";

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
};
export type WorkoutLap = {
  metres: number;
  seconds: number;
  heart: number | null;
  elevation: number | null;
};
export type Workout = {
  id: string;
  date: string;
  name: string;
  type: SessionType;
  laps: WorkoutLap[];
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
    title:
      edit.type === session.sessionType ? session.title : labelType(edit.type),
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
    distance: edit.distance
      ? { minimumKm: low, maximumKm: high, display: edit.distance + " km" }
      : { minimumKm: null, maximumKm: null, display: "" },
    targetPaceText:
      edit.pace ||
      (paceBand(session.targetPaceText) ? null : session.targetPaceText),
  };
}

export const workoutTotals = (run: Workout) => {
  const distance = run.laps.reduce((total, lap) => total + lap.metres, 0);
  const seconds = run.laps.reduce((total, lap) => total + lap.seconds, 0);
  const recorded = run.laps.filter((lap) => lap.heart !== null);
  const hrSeconds = recorded.reduce((total, lap) => total + lap.seconds, 0);
  const heart = hrSeconds
    ? recorded.reduce((total, lap) => total + lap.heart! * lap.seconds, 0) /
      hrSeconds
    : null;
  return { distance, seconds, pace: perKm(distance, seconds), heart };
};

function numeric(element: Element | undefined, key: string) {
  const raw = element && child(element, key)?.textContent?.trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
function child(element: Element, key: string) {
  return Array.from(element.children).find((node) => node.localName === key);
}

export async function readTcx(file: File): Promise<Workout[]> {
  if (file.size > 25_000_000) throw new Error("The file exceeds 25 MB.");
  const text = await file.text();
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error("Unsupported XML document.");
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (
    xml.querySelector("parsererror") ||
    xml.documentElement.localName !== "TrainingCenterDatabase"
  ) {
    throw new Error("Choose a TCX activity export.");
  }
  const activities = Array.from(xml.getElementsByTagNameNS("*", "Activity"));
  const workouts: Workout[] = [];
  for (const activity of activities) {
    if (activity.getAttribute("Sport")?.toLowerCase() !== "running") continue;
    const start = child(activity, "Id")?.textContent?.trim();
    if (!start || !Number.isFinite(Date.parse(start))) continue;
    const laps: WorkoutLap[] = [];
    for (const lap of Array.from(activity.children).filter(
      (element) => element.localName === "Lap",
    )) {
      const metres = numeric(lap, "DistanceMeters");
      const seconds = numeric(lap, "TotalTimeSeconds");
      if (metres === null || metres < 0 || seconds === null || seconds <= 0)
        continue;
      const altitudes = Array.from(
        lap.getElementsByTagNameNS("*", "Trackpoint"),
      )
        .map((point) => numeric(point, "AltitudeMeters"))
        .filter((value): value is number => value !== null);
      const heart = numeric(child(lap, "AverageHeartRateBpm"), "Value");
      laps.push({
        metres,
        seconds,
        heart: heart && heart > 0 ? heart : null,
        elevation:
          altitudes.length > 1 ? altitudes.at(-1)! - altitudes[0] : null,
      });
    }
    if (!laps.some((lap) => lap.metres > 0)) continue;
    const day = ukDay(new Date(start));
    workouts.push({
      id: new Date(start).toISOString(),
      date: day,
      name: "Imported run",
      type: "other",
      laps,
    });
  }
  if (!workouts.length)
    throw new Error(
      "The file contains no running activities with usable lap data.",
    );
  return workouts;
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

export function assessWorkout(
  run: Workout,
  session?: MatchablePlannedSession,
): Assessment {
  const totals = workoutTotals(run);
  const values = run.laps
    .map((lap) => perKm(lap.metres, lap.seconds))
    .filter((value): value is number => value !== null);
  const band = paceBand(session?.targetPaceText);
  const heartLaps = run.laps.filter((lap) => lap.heart !== null);
  const heartEvidence =
    heartLaps.length > 1
      ? ` Heart rate was ${Math.round(heartLaps[0].heart!)} bpm in the first recorded lap and ${Math.round(heartLaps.at(-1)!.heart!)} bpm in the last.`
      : totals.heart === null
        ? ""
        : ` Recorded lap heart rate averaged ${Math.round(totals.heart)} bpm.`;
  const paceEvidence =
    values.length > 1
      ? ` The first and last measurable laps were ${paceText(values[0])} and ${paceText(values.at(-1)!)} per km.`
      : "";
  const evidence = `${formatNumber(totals.distance / 1000)} km in ${duration(totals.seconds)}${totals.pace === null ? "." : ` at ${paceText(totals.pace)}/km overall.`}${paceEvidence}${heartEvidence}`;
  if (quality.has(run.type)) {
    const targetCount = band
      ? values.filter((value) => value >= band[0] && value <= band[1]).length
      : 0;
    const targetEvidence = band
      ? ` ${targetCount} of ${values.length} measurable laps were in the planned pace range.`
      : "";
    return {
      title:
        targetCount > 0
          ? `${targetCount} laps at planned quality pace`
          : "Judge the quality work by its repeats",
      evidence: evidence + targetEvidence,
      meaning:
        "This session adds sustained speed work. The overall pace includes warm-up and recovery, so it can understate the pace you held on the work reps.",
      next: "Compare like-for-like repeats next time, using similar rep lengths and recoveries. Check whether the final repeat holds up at comparable effort.",
    };
  }
  const easySession =
    easy.has(run.type) || run.type === "long-run" || run.type === "steady";
  if (easySession) {
    const within = band
      ? values.filter((value) => value >= band[0] && value <= band[1]).length
      : null;
    return {
      title:
        run.type === "long-run"
          ? "A measure of endurance work"
          : "Check whether the effort stayed controlled",
      evidence,
      meaning:
        within === null
          ? "This run adds aerobic volume. Pace and heart rate together help show how the effort changed, especially when the route was consistent."
          : `${within} of ${values.length} measured laps landed in the same-day plan’s pace range. A change in terrain or pace can explain a higher heart rate late in the run.`,
      next: "Repeat a similar route and compare the middle laps after warming up, using pace alongside heart rate and how the run felt.",
    };
  }
  return {
    title: "A baseline for the next comparable run",
    evidence,
    meaning:
      "The lap profile shows how the effort was distributed. The intended session type helps establish whether the run was productive for speed, endurance or recovery.",
    next: "Set the session type and compare it with a similar workout before drawing a fitness conclusion.",
  };
}

export function progress(
  workouts: Workout[],
  trend: Trend,
  range: number,
  today: string,
) {
  const weekday = new Date(today + "T12:00:00Z").getUTCDay();
  const last = shiftDay(today, (7 - weekday) % 7);
  const groups = new Map<string, number[]>();
  for (const run of workouts) {
    if (run.date > today) continue;
    const weekday = new Date(run.date + "T12:00:00Z").getUTCDay();
    const week = shiftDay(run.date, (7 - weekday) % 7);
    const total = workoutTotals(run);
    let value = null;
    if (trend === "distance") value = total.distance / 1000;
    if (trend === "speed" && quality.has(run.type)) value = total.pace;
    if (
      trend === "aerobic" &&
      easy.has(run.type) &&
      total.heart !== null &&
      total.heart >= 135 &&
      total.heart <= 145
    ) {
      value = total.pace;
    }
    if (value === null) continue;
    const bucket = groups.get(week) ?? [];
    bucket.push(value);
    groups.set(week, bucket);
  }
  return Array.from({ length: range }, (_, index): Point => {
    const end = shiftDay(last, 7 * (index - range + 1));
    const values = groups.get(end);
    const partial = end > today || (end === today && weekday === 0);
    const value = values?.length
      ? trend === "distance"
        ? values.reduce((a, b) => a + b, 0)
        : median(values)
      : null;
    return {
      label: `Week ending ${shortDate(end)}${partial ? " · in progress" : ""}`,
      shortLabel: shortDate(end),
      value,
    };
  });
}

export const trendDescriptions: Record<Trend, string> = {
  speed: "Median whole-run pace in sessions tagged as quality work",
  aerobic: "Median easy or recovery pace at 135–145 bpm",
  distance: "Weekly distance from imported runs",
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
      evidence: `${observed.length} completed ${observed.length === 1 ? "week has" : "weeks have"} matching data in this view. Weeks with no eligible imports appear as gaps.`,
      meaning:
        "A sequence of comparable weeks is needed to assess a trend. The current week is shown as it builds.",
      next: "Import workouts from more weeks and check the session types used in the comparison.",
    };
  if (trend === "distance")
    return {
      title: "How your weekly distance moved",
      evidence: `The first and latest measured weeks were ${formatNumber(first)} km and ${formatNumber(last)} km. The peak was ${formatNumber(Math.max(...observed))} km across ${observed.length} completed weeks with data.`,
      meaning:
        "This shows the running volume represented by your imports. Session intensity and recovery explain how hard that volume was to absorb.",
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
