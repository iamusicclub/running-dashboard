import { NextRequest } from "next/server";
import type { StravaRun, StravaSplit } from "../../../../lib/strava-activity";
import {
  assessStravaRun,
  AssessmentBusyError,
  AssessmentProviderError,
  assessmentAccess,
} from "../../../../lib/strava-assessment";
import { checkedRunNote } from "../../../../lib/run-notes";
import { streamKeys } from "../../../../lib/strava-telemetry";
import { checkedPlan, type AssessmentPlan } from "../../../../lib/workout-plan";
import {
  acceptsLocalRequest,
  forgetSession,
  privateJson,
  readSession,
  saveSession,
  StravaRequestError,
  usableToken,
} from "../../../../lib/strava-session";

export const dynamic = "force-dynamic";

type Activity = {
  id: number;
  name: string;
  start_date?: string;
  start_date_local: string;
  distance: number;
  moving_time: number;
  sport_type: string;
  average_heartrate?: number;
  workout_type?: number | null;
  total_elevation_gain?: number;
};
type Split = {
  split: number;
  distance: number;
  moving_time: number;
  average_heartrate?: number;
  elevation_difference?: number;
};
type DetailedActivity = Activity & {
  athlete?: { id?: number };
  splits_metric?: Split[];
  laps?: Record<string, unknown>[];
};

const isRun = (activity: Activity) =>
  ["Run", "TrailRun", "VirtualRun"].includes(activity.sport_type);
const asRun = (activity: Activity): StravaRun => ({
  id: activity.id,
  name: activity.name,
  date: activity.start_date_local.slice(0, 10),
  distanceMeters: activity.distance,
  movingSeconds: activity.moving_time,
  averageHeartRate: activity.average_heartrate ?? null,
  ascentMetres: activity.total_elevation_gain ?? null,
  workoutType: activity.workout_type ?? null,
});

async function getStrava<T>(path: string, accessToken: string): Promise<T> {
  const response = await fetch(`https://www.strava.com/api/v3/${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new StravaRequestError(response.status);
  return response.json() as Promise<T>;
}

async function getOptionalStrava<T>(
  path: string,
  accessToken: string,
  fallback: T,
) {
  try {
    return await getStrava<T>(path, accessToken);
  } catch {
    return fallback;
  }
}

async function listStravaRuns(accessToken: string) {
  const after = Math.floor(Date.now() / 1000) - 26 * 7 * 24 * 60 * 60;
  const runs = new Map<number, Activity>();
  const orderedRuns = () => [...runs.values()]
    .sort((a, b) => (b.start_date ?? b.start_date_local).localeCompare(a.start_date ?? a.start_date_local) || b.id - a.id)
    .map(asRun);
  // Continue through short pages, as Strava may filter them before returning them.
  for (let page = 1; page <= 8; page++) {
    const activities = await getStrava<Activity[]>(
      `athlete/activities?after=${after}&per_page=200&page=${page}`,
      accessToken,
    );
    if (activities.length === 0)
      return { runs: orderedRuns(), historyTruncated: false };
    for (const activity of activities) {
      if (isRun(activity)) runs.set(activity.id, activity);
    }
  }
  return { runs: orderedRuns(), historyTruncated: true };
}

export async function GET(request: NextRequest) {
  const token = await readSession(request);
  return privateJson({ connected: token !== null });
}

export async function POST(request: NextRequest) {
  if (!acceptsLocalRequest(request))
    return privateJson({ error: "Invalid request origin." }, 403);
  const stored = await readSession(request);
  if (!stored)
    return privateJson({ error: "Connect Strava to see your runs." }, 401);

  const activityId = request.nextUrl.searchParams.get("activity");
  if (activityId !== null && !/^\d{1,18}$/.test(activityId))
    return privateJson({ error: "Invalid activity." }, 400);

  const wantsAssessment =
    request.nextUrl.searchParams.get("assessment") === "1";
  let plan: AssessmentPlan | null = null;
  let runnerNotes = "";
  if (wantsAssessment) {
    if (!activityId)
      return privateJson({ error: "Select a run to assess." }, 400);
    try {
      const body = await request.text();
      if (body.length > 22000) throw new Error();
      const data = JSON.parse(body);
      plan = checkedPlan(data.plan);
      runnerNotes = checkedRunNote(data.notes);
    } catch {
      return privateJson(
        {
          error:
            "The planned splits or run notes could not be read. Review the session plan and notes.",
        },
        400,
      );
    }
  }

  let token = stored;
  try {
    token = await usableToken(stored);
    let response;
    if (activityId) {
      const detail = await getStrava<DetailedActivity>(
        `activities/${activityId}`,
        token.access_token,
      );
      if (!isRun(detail))
        return privateJson({ error: "This activity is not a run." }, 404);
      const splits: StravaSplit[] = (detail.splits_metric ?? []).map(
        (split) => ({
          number: split.split,
          distanceMetres: split.distance,
          movingSeconds: split.moving_time,
          averageHeartRate: split.average_heartrate ?? null,
          elevationChange: split.elevation_difference ?? null,
        }),
      );
      const { key, status } = assessmentAccess(detail.athlete?.id);
      if (!wantsAssessment) {
        response = privateJson({
          run: asRun(detail),
          splits,
          canAssess: key !== null,
          assessmentStatus: status,
          athleteId: Number.isSafeInteger(detail.athlete?.id)
            ? detail.athlete?.id
            : null,
        });
      } else if (!key) {
        response = privateJson(
          { error: "AI assessment is unavailable for this account." },
          403,
        );
      } else if (!(detail.distance > 0 && detail.moving_time > 0)) {
        response = privateJson(
          { error: "This activity needs recorded distance and moving time." },
          422,
        );
      } else {
        const [streams, laps, zones] = await Promise.all([
          getOptionalStrava<unknown>(
            `activities/${activityId}/streams?keys=${streamKeys}&key_by_type=true`,
            token.access_token,
            null,
          ),
          detail.laps?.length
            ? Promise.resolve(detail.laps)
            : getOptionalStrava<Record<string, unknown>[]>(
                `activities/${activityId}/laps`,
                token.access_token,
                [],
              ),
          getOptionalStrava<unknown>(
            `activities/${activityId}/zones`,
            token.access_token,
            null,
          ),
        ]);
        try {
          const assessment = await assessStravaRun(
            key,
            asRun(detail),
            splits,
            { detail, streams, laps, zones },
            plan,
            runnerNotes,
          );
          response = privateJson({ assessment });
        } catch (error) {
          response =
            error instanceof AssessmentBusyError
              ? privateJson(
                  { error: "AI assessments are busy. Try again later." },
                  429,
                )
              : privateJson(
                  {
                    error: error instanceof AssessmentProviderError
                      ? error.message
                      : "The AI assessment could not be generated. You can retry.",
                    retryable: error instanceof AssessmentProviderError ? error.retryable : true,
                  },
                  502,
                );
        }
      }
    } else {
      response = privateJson(await listStravaRuns(token.access_token));
    }

    if (token !== stored) await saveSession(response, token);
    return response;
  } catch (error) {
    const status = error instanceof StravaRequestError ? error.status : 502;
    if (
      status === 401 ||
      status === 403 ||
      (status === 400 &&
        token === stored &&
        stored.expires_at <= Date.now() / 1000 + 60)
    ) {
      const response = privateJson(
        { error: "Your Strava connection needs to be renewed." },
        401,
      );
      forgetSession(response);
      return response;
    }
    const response =
      status === 429
        ? privateJson(
            {
              error:
                "Strava’s request limit has been reached. Try again later.",
            },
            429,
          )
        : status === 404
          ? privateJson(
              { error: "This run is no longer available from Strava." },
              404,
            )
          : privateJson(
              { error: "Strava could not be reached. Try again shortly." },
              502,
            );
    if (token !== stored) await saveSession(response, token);
    return response;
  }
}
