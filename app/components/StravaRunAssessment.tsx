"use client";

import { useEffect, useState } from "react";
import type { Assessment } from "../../lib/journal";

export default function StravaRunAssessment({
  activityId,
  requestBody,
  assessment,
  summary,
  onResult,
}: {
  activityId: number;
  requestBody: string;
  assessment?: Assessment;
  summary: Assessment;
  onResult: (key: string, result: Assessment) => void;
}) {
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<{ message: string; retryable: boolean }>();

  useEffect(() => {
    if (assessment) return;
    const controller = new AbortController();

    async function load() {
      setError(undefined);
      try {
        const response = await fetch(
          `/api/strava/sync?activity=${activityId}&assessment=1`,
          {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: requestBody,
            signal: controller.signal,
          },
        );
        const data = (await response.json()) as {
          assessment?: Assessment;
          error?: string;
          retryable?: boolean;
        };
        if (controller.signal.aborted) return;
        if (response.ok && data.assessment) {
          onResult(`${activityId}:${requestBody}`, data.assessment);
        } else {
          setError({
            message: data.error || "The AI assessment is temporarily unavailable.",
            retryable: data.retryable ?? response.status >= 429,
          });
        }
      } catch {
        if (!controller.signal.aborted) {
          setError({
            message: "The AI assessment is temporarily unavailable.",
            retryable: true,
          });
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [activityId, requestBody, assessment, onResult, retry]);

  const content = assessment ?? summary;
  const label = assessment ? "AI run assessment" : "Run summary";
  return (
    <aside className="narrative" aria-label={label}>
      <p className="label">{label}</p>
      <h3>{content.title}</h3>
      <p>{content.evidence}</p>
      <p>{content.meaning}</p>
      <p className="takeaway"><strong>What to check next</strong> {content.next}</p>
      {!assessment && (
        <>
          <p role="status">{error?.message ?? "Generating AI assessment…"}</p>
          {error?.retryable && (
            <button type="button" className="action" onClick={() => setRetry((value) => value + 1)}>
              Retry AI assessment
            </button>
          )}
        </>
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
