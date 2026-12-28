import { NextRequest } from "next/server";
import type { StravaRun, StravaSplit } from "../../../../lib/strava-activity";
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
  start_date_local: string;
  distance: number;
  moving_time: number;
  sport_type: string;
  average_heartrate?: number;
  total_elevation_gain?: number;
};
type Split = {
  split: number;
  distance: number;
  moving_time: number;
  average_heartrate?: number;
  elevation_difference?: number;
};
type DetailedActivity = Activity & { splits_metric?: Split[] };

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
      response = privateJson({ run: asRun(detail), splits });
    } else {
      const activities = await getStrava<Activity[]>(
        "athlete/activities?per_page=50",
        token.access_token,
      );
      response = privateJson({ runs: activities.filter(isRun).map(asRun) });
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
