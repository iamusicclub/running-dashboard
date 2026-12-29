"use client";

import { useState } from "react";
import { formatNumber, sessionDistance, shiftDay } from "../../lib/journal";
import type {
  MatchablePlannedSession,
  SessionMatchResult,
} from "../../lib/session-matching";
import type { StravaRun } from "../../lib/strava-activity";

const km = (value: number) => formatNumber(value) + " km";

export default function WeeklyVolume({
  weekStart,
  today,
  sessions,
  runs,
  matches,
  hasHistory,
  historyMessage,
}: {
  weekStart: string;
  today: string;
  sessions: MatchablePlannedSession[];
  runs: StravaRun[];
  matches: SessionMatchResult[];
  hasHistory: boolean;
  historyMessage: string;
}) {
  const [selection, setSelection] = useState<string | null>(null);
  const actualAvailable = hasHistory && weekStart <= today;
  const weekEnd = shiftDay(weekStart, 6);
  const actualKm = runs.reduce(
    (sum, run) =>
      run.date >= weekStart && run.date <= weekEnd && run.date <= today
        ? sum + run.distanceMeters / 1000
        : sum,
    0,
  );
  const matchBySession = new Map(matches.map((match) => [match.sessionId, match]));
  const planned = sessions
    .filter(
      (session) => !session.isRestDay && session.sessionType !== "cross-training",
    )
    .map((session) => {
      const match = actualAvailable ? matchBySession.get(session.id) : undefined;
      const done = match?.status === "completed";
      const status = done
        ? "Completed"
        : session.plannedDate > today
          ? "Planned"
          : !actualAvailable
            ? "Completion unavailable"
            : match?.matchedRunIds.length
              ? match.statusLabel
              : "Unmatched";
      return {
        session,
        target: sessionDistance(session) ?? 0,
        shortDay: session.dayName.slice(0, 3),
        actual: match?.matchedRunIds.length ? match.completedDistanceKm : null,
        done,
        status,
      };
    });
  const segments = planned.filter((item) => item.target > 0);
  const target = segments.reduce((sum, item) => sum + item.target, 0);
  const completed = planned.filter((item) => item.done).length;
  const selected =
    segments.find((item) => item.session.id === selection) ??
    segments.findLast((item) => item.session.plannedDate <= today) ??
    segments[0];
  const usesUpperTarget = segments.some(({ session }) => {
    const { minimumKm, maximumKm } = session.distance;
    return minimumKm !== null && maximumKm !== null && minimumKm !== maximumKm;
  });
  const sessionCount = planned.length === 1 ? "session" : "sessions";

  return (
    <section className="weekly-volume" aria-labelledby="weekly-volume-title">
      <div className="weekly-volume-head">
        <h3 id="weekly-volume-title">Weekly mileage</h3>
        <p className="run-meta">
          {actualAvailable ? completed + " of " : ""}
          {planned.length} planned {sessionCount}
          {actualAvailable ? " completed" : ""}
        </p>
      </div>
      {selected ? (
        <>
          <div className="volume-scale">
            <span>0 km</span>
            <span><strong>{km(target)}</strong> target · 100%</span>
          </div>
          <div className="volume-track" role="group" aria-label="Planned runs by distance">
            {segments.map((item) => {
              const label = [
                item.session.dayName,
                item.session.title,
                km(item.target) + " planned",
                item.status,
              ].join(", ");
              return (
                <button
                  key={item.session.id}
                  className={item.done ? "volume-segment done" : "volume-segment"}
                  type="button"
                  style={{ flexGrow: item.target }}
                  aria-pressed={item.session.id === selected.session.id}
                  aria-label={label}
                  title={label}
                  onClick={() => setSelection(item.session.id)}
                >
                  <span aria-hidden="true">{item.shortDay}</span>
                </button>
              );
            })}
          </div>
          <div className="weekly-volume-foot">
            <p className="volume-legend">
              <span>Completed</span>
              <span>Remaining</span>
            </p>
            {actualAvailable && (
              <p className="run-meta"><strong>{km(actualKm)}</strong> run on Strava</p>
            )}
          </div>
          <p className="run-meta volume-detail" aria-live="polite">
            <strong>{selected.shortDay} · {selected.session.title}</strong>
            {" · "}{km(selected.target)} planned
            {selected.actual === null ? "" : " · " + km(selected.actual) + " run"}
            {" · "}{selected.status}
          </p>
        </>
      ) : (
        <p className="run-meta">
          No distance targets for this week.
          {actualAvailable ? " " + km(actualKm) + " run on Strava." : ""}
        </p>
      )}
      {(!actualAvailable || (segments.length > 0 && segments.length < planned.length) || usesUpperTarget) && (
        <p className="run-meta">
          {!actualAvailable
            ? weekStart > today
              ? "This week has yet to start."
              : historyMessage
            : ""}
          {segments.length > 0 && segments.length < planned.length
            ? " Sessions without a distance target count towards session completion only."
            : ""}
          {usesUpperTarget ? " Distance ranges use the upper target." : ""}
        </p>
      )}
    </section>
  );
}
