import type { Assessment } from "./journal";
import type {
  StravaAssessmentStatus,
  StravaRun,
  StravaSplit,
} from "./strava-activity";
import { buildWorkoutEvidence, type StravaTelemetry } from "./strava-telemetry";
import type { AssessmentPlan } from "./workout-plan";

const model = "gpt-5-mini";
const assessmentFields = ["title", "evidence", "meaning", "next"] as const;
const instructions = `You are writing a concise British English running assessment from a single workout.
Use only the supplied numeric record. Cite actual distances, paces, heart rates or elevation when they support your point. Express pace as minutes:seconds per km.
Write a short title, a paragraph about pacing and effort, a paragraph explaining the likely aerobic and speed stimulus and its limits, and one specific comparison for the next similar run. State when the evidence is too limited to infer a stimulus.
Use the planned workout structure and its targets when supplied. Compare work reps and recovery separately, and distinguish elapsed pace in projected plan splits from moving pace. Projected plan splits are approximate windows starting at the activity recording start. Use recorded laps when they agree with the planned structure, and explain uncertainty when they do not. Metric splits alone do not identify reps. Interpret heart rate, power and cadence where they add information. Distinguish device-recorded power from estimates if the source indicates it.
Avoid inventing targets, training intention, thresholds, zones or conditions. A single run cannot establish a fitness change. Do not give medical advice.`;

const format = {
  type: "json_schema",
  name: "strava_run_assessment",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: assessmentFields,
    properties: {
      title: {
        type: "string",
        description: "A brief observation about this run.",
      },
      evidence: {
        type: "string",
        description: "Two or three sentences grounded in the supplied workout.",
      },
      meaning: {
        type: "string",
        description:
          "Two or three sentences on likely training effect and uncertainty.",
      },
      next: {
        type: "string",
        description: "One specific check for a similar future session.",
      },
    },
  },
};

type ModelResponse = {
  status?: string;
  output?: Array<{
    type: string;
    content?: Array<{ type: string; text?: string }>;
  }>;
};

function parseAssessment(result: ModelResponse): Assessment | null {
  if (result.status !== "completed" || !Array.isArray(result.output))
    return null;

  const message = result.output.find((item) => item.type === "message");
  const segment = message?.content?.find((part) => part.type === "output_text");
  if (!segment?.text) return null;

  const value: unknown = JSON.parse(segment.text);
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const [title, evidence, meaning, next] = assessmentFields.map((key) => {
    const text = record[key];
    return typeof text === "string" ? text.trim() : "";
  });
  if (
    !title ||
    !evidence ||
    !meaning ||
    !next ||
    title.length > 140 ||
    evidence.length > 900 ||
    meaning.length > 900 ||
    next.length > 500
  )
    return null;
  return { title, evidence, meaning, next };
}

export function assessmentAccess(athleteId: number | undefined): {
  status: StravaAssessmentStatus;
  key: string | null;
} {
  const permitted = process.env.STRAVA_AI_ATHLETE_ID?.trim();
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!Number.isSafeInteger(athleteId))
    return { status: "owner-unavailable", key: null };
  if (!permitted || !/^\d+$/.test(permitted) || !key)
    return { status: "needs-setup", key: null };
  if (String(athleteId) !== permitted)
    return { status: "account-mismatch", key: null };
  return { status: "ready", key };
}

export class AssessmentBusyError extends Error {}

const inFlight = new Map<string, Promise<Assessment>>();
const recentStarts: number[] = [];

export async function assessStravaRun(
  key: string,
  run: StravaRun,
  splits: StravaSplit[],
  telemetry: StravaTelemetry,
  plan: AssessmentPlan | null,
): Promise<Assessment> {
  const requestId = JSON.stringify([run.id, plan]);
  const existing = inFlight.get(requestId);
  if (existing) return existing;

  const now = Date.now();
  while (recentStarts.length && recentStarts[0] <= now - 60 * 60 * 1000)
    recentStarts.shift();
  if (inFlight.size >= 2 || recentStarts.length >= 20)
    throw new AssessmentBusyError();
  recentStarts.push(now);

  const request = requestAssessment(key, run, splits, telemetry, plan);
  inFlight.set(requestId, request);
  try {
    return await request;
  } finally {
    inFlight.delete(requestId);
  }
}

async function requestAssessment(
  key: string,
  run: StravaRun,
  splits: StravaSplit[],
  telemetry: StravaTelemetry,
  plan: AssessmentPlan | null,
) {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      instructions,
      input: JSON.stringify(buildWorkoutEvidence(run, splits, telemetry, plan)),
      reasoning: { effort: "minimal" },
      max_output_tokens: 1000,
      text: { format },
      store: false,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(22_000),
  });

  if (!response.ok)
    throw new Error("The assessment provider returned an error.");
  const assessment = parseAssessment((await response.json()) as ModelResponse);
  if (!assessment)
    throw new Error("The assessment provider returned an incomplete result.");
  return assessment;
}
