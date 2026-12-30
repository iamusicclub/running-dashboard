import type { NextRequest } from "next/server";
import { hasRunNoteStore, readRunNote, writeRunNote } from "../../../lib/run-note-store";
import { checkedRunNote } from "../../../lib/run-notes";
import {
  acceptsLocalRequest,
  getStrava,
  isAthleteId,
  privateJson,
  readSession,
  saveSession,
  StravaRequestError,
  usableToken,
} from "../../../lib/strava-session";

export const dynamic = "force-dynamic";

type Activity = { id: number; athlete?: { id?: number }; sport_type: string };

export async function GET(request: NextRequest) {
  return handleNote(request);
}

export async function PUT(request: NextRequest) {
  if (!acceptsLocalRequest(request))
    return privateJson({ error: "Invalid request origin." }, 403);
  let update;
  try {
    const body = await request.text();
    if (body.length > 12000) throw new Error("Notes are too long.");
    const data = JSON.parse(body);
    if (
      typeof data.note !== "string" ||
      !isAthleteId(data.athleteId) ||
      (data.revision !== null &&
        (typeof data.revision !== "string" || !data.revision || data.revision.length > 200))
    ) {
      throw new Error("Invalid note.");
    }
    update = {
      note: checkedRunNote(data.note),
      revision: data.revision as string | null,
      athleteId: data.athleteId,
    };
  } catch {
    return privateJson({ error: "Enter a valid run note of up to 1,500 characters." }, 400);
  }
  return handleNote(request, update);
}

async function handleNote(
  request: NextRequest,
  update?: { note: string; revision: string | null; athleteId: number },
) {
  const activityId = request.nextUrl.searchParams.get("activity");
  if (!activityId || !/^[1-9]\d{0,17}$/.test(activityId))
    return privateJson({ error: "Select a valid run." }, 400);

  const previous = await readSession(request);
  if (!previous)
    return privateJson({ error: "Connect Strava to access your run notes." }, 401);
  if (!hasRunNoteStore()) {
    return update
      ? privateJson({ error: "Cross-device note storage is not connected." }, 503)
      : privateJson({ available: false });
  }

  let token = previous;

  async function respond(body: unknown, status = 200) {
    const response = privateJson(body, status);
    if (token !== previous) await saveSession(response, token);
    return response;
  }

  try {
    token = await usableToken(previous);
    // Sessions issued before notes sync may not have the authenticated athlete ID yet.
    const athleteId = token.athleteId ??
      (await getStrava<{ id?: number }>("athlete", token.access_token)).id;
    if (!isAthleteId(athleteId))
      return respond({ error: "The Strava account could not be verified." }, 403);
    if (token.athleteId !== athleteId) token = { ...token, athleteId };

    if (!update) {
      const record = await readRunNote(athleteId, activityId);
      return respond({ available: true, record });
    }
    if (update.athleteId !== athleteId)
      return respond({ error: "This run belongs to a different Strava account." }, 403);

    const activity = await getStrava<Activity>("activities/" + activityId, token.access_token);
    if (
      String(activity.id) !== activityId ||
      activity.athlete?.id !== athleteId ||
      !["Run", "TrailRun", "VirtualRun"].includes(activity.sport_type)
    ) {
      return respond({ error: "This run does not belong to the connected account." }, 403);
    }
    const { record, conflict } = await writeRunNote(
      athleteId, activityId, update.note, update.revision,
    );
    return respond({ available: true, record }, conflict ? 409 : 200);
  } catch (error) {
    if (error instanceof StravaRequestError) {
      if (
        error.status === 401 ||
        error.status === 403 ||
        (error.status === 400 && token === previous && previous.expires_at <= Date.now() / 1000 + 60)
      ) {
        return respond({ error: "Reconnect Strava to access your run notes." }, 401);
      }
      if (error.status === 404)
        return respond({ error: "This run is no longer available on Strava." }, 404);
    }
    return respond({ error: "Run notes could not sync. Try again in a moment." }, 503);
  }
}
