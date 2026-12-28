"use client";

import { useEffect, useState } from "react";
import type { Assessment } from "../../lib/journal";

export default function StravaRunAssessment({
  activityId,
  planBody,
  assessment,
  onResult,
}: {
  activityId: number;
  planBody: string;
  assessment?: Assessment;
  onResult: (key: string, result: Assessment) => void;
}) {
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (assessment) return;
    const controller = new AbortController();

    async function load() {
      setError("");
      try {
        const response = await fetch(
          `/api/strava/sync?activity=${activityId}&assessment=1`,
          {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: planBody,
            signal: controller.signal,
          },
        );
        const data = (await response.json()) as {
          assessment?: Assessment;
          error?: string;
        };
        if (!response.ok || !data.assessment) {
          throw new Error(
            data.error || "The AI assessment is temporarily unavailable.",
          );
        }
        if (!controller.signal.aborted)
          onResult(`${activityId}:${planBody}`, data.assessment);
      } catch (problem) {
        if (!controller.signal.aborted) {
          setError(
            problem instanceof Error
              ? problem.message
              : "The AI assessment is temporarily unavailable.",
          );
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [activityId, planBody, assessment, onResult, retry]);

  return (
    <aside className="narrative" aria-label="AI run assessment">
      <p className="label">AI run assessment</p>
      {assessment ? (
        <>
          <h3>{assessment.title}</h3>
          <p>{assessment.evidence}</p>
          <p>{assessment.meaning}</p>
          <p className="takeaway">
            <strong>What to check next</strong> {assessment.next}
          </p>
        </>
      ) : error ? (
        <>
          <p role="status">{error}</p>
          <button
            type="button"
            className="action"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry assessment
          </button>
        </>
      ) : (
        <p role="status">Assessing this run…</p>
      )}
      <p>
        <a
          className="action"
          href={`https://www.strava.com/activities/${activityId}`}
        >
          View activity on Strava
        </a>
      </p>
    </aside>
  );
}
