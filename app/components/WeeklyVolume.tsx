"use client";

import { useState } from "react";
import { formatNumber, sessionDistance, shiftDay } from "../../lib/journal";
import type { MatchablePlannedSession } from "../../lib/session-matching";
import type { StravaRun } from "../../lib/strava-activity";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const km = (value: number) => formatNumber(value) + " km";

export default function WeeklyVolume({
  weekStart,
  today,
  sessions,
  runs,
  completedSessions,
  hasHistory,
  historyMessage,
}: {
  weekStart: string;
  today: string;
  sessions: MatchablePlannedSession[];
  runs: StravaRun[];
  completedSessions: string[];
  hasHistory: boolean;
  historyMessage: string;
}) {
  const [selection, setSelection] = useState<number | null>(null);
  const planned = sessions.filter(
    (session) => !session.isRestDay && session.sessionType !== "cross-training",
  );
  const actualByDate = new Map<string, number>();
  for (const run of runs) {
    actualByDate.set(run.date, (actualByDate.get(run.date) ?? 0) + run.distanceMeters);
  }
  const days = weekdays.map((day, index) => {
    const date = shiftDay(weekStart, index);
    const plan = planned.filter((session) => session.plannedDate === date);
    return {
      day,
      plannedKm: plan.reduce((sum, session) => sum + (sessionDistance(session) ?? 0), 0),
      actualKm: hasHistory && date <= today ? (actualByDate.get(date) ?? 0) / 1000 : null,
      hasUnspecified: plan.some((session) => sessionDistance(session) === null),
      isFuture: date > today,
    };
  });
  const selected = selection ?? Math.max(0, days.findLastIndex((day) => !day.isFuture));
  const day = days[selected];
  const plannedKm = days.reduce((sum, item) => sum + item.plannedKm, 0);
  const actualKm = days.reduce((sum, item) => sum + (item.actualKm ?? 0), 0);
  const actualAvailable = hasHistory && weekStart <= today;
  const upper = Math.max(1, ...days.map((item) => Math.max(item.plannedKm, item.actualKm ?? 0)));
  const completed = planned.filter((session) => completedSessions.includes(session.id)).length;
  const plannedLabel = (item: typeof day) => item.hasUnspecified && !item.plannedKm
    ? "distance unspecified"
    : km(item.plannedKm);
  const actualLabel = (item: typeof day) => item.actualKm === null
    ? "unavailable"
    : km(item.actualKm);

  return (
    <section className="weekly-volume" aria-labelledby="weekly-volume-title">
      <div className="weekly-volume-head">
        <div>
          <h3 id="weekly-volume-title">Weekly mileage</h3>
          <p className="run-meta">
            {plannedKm ? km(plannedKm) : "No distance"} planned
            {actualAvailable ? " · " + km(actualKm) + " run" : ""}
          </p>
        </div>
        <p className="run-meta">
          {actualAvailable ? completed + " of " : ""}
          {planned.length} planned {planned.length === 1 ? "session" : "sessions"}
          {actualAvailable ? " completed" : ""}
        </p>
      </div>
      <div className="volume-days" aria-label="Daily planned and actual mileage">
        {days.map((item, index) => (
          <button
            type="button"
            key={item.day}
            aria-pressed={selected === index}
            aria-label={item.day + ", planned " + plannedLabel(item) + ", actual " + actualLabel(item)}
            onClick={() => setSelection(index)}
          >
            <span className="volume-bars" aria-hidden="true">
              <span className="volume-planned" style={{ height: (item.plannedKm / upper) * 100 + "%" }} />
              <span className="volume-actual" style={{ height: ((item.actualKm ?? 0) / upper) * 100 + "%" }} />
            </span>
            <span>{item.day}</span>
          </button>
        ))}
      </div>
      <div className="weekly-volume-foot">
        <p className="volume-legend"><span>Planned</span><span>Actual</span></p>
        <p className="run-meta" aria-live="polite">
          {day.day} · {plannedLabel(day)} planned
          {day.actualKm === null ? "" : " · " + km(day.actualKm) + " run"}
        </p>
      </div>
      <p className="run-meta">
        {!hasHistory && weekStart <= today
          ? historyMessage
          : weekStart > today
            ? "This week has yet to start."
            : ""}
        {days.some((item) => item.hasUnspecified)
          ? " Sessions without a distance target count towards session completion."
          : ""}
        {planned.some((session) =>
          session.distance.minimumKm !== null &&
          session.distance.maximumKm !== null &&
          session.distance.minimumKm !== session.distance.maximumKm)
          ? " Distance ranges use the upper target."
          : ""}
      </p>
    </section>
  );
}
