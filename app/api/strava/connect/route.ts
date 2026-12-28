import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  acceptsLocalRequest,
  forgetSession,
  privateJson,
  startAuthorization,
} from "../../../../lib/strava-session";

export async function GET() {
  const clientId = process.env.STRAVA_CLIENT_ID;
  const redirectUri = process.env.STRAVA_REDIRECT_URI;
  if (!clientId || !redirectUri || !process.env.STRAVA_CLIENT_SECRET) {
    return privateJson(
      { error: "Strava is not configured on this deployment." },
      503,
    );
  }

  const state = randomBytes(24).toString("base64url");
  const url = new URL("https://www.strava.com/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    approval_prompt: "auto",
    scope: "read,activity:read_all",
    state,
  }).toString();
  const response = NextResponse.redirect(url, {
    headers: { "Cache-Control": "private, no-store" },
  });
  startAuthorization(response, state);
  return response;
}

export async function DELETE(request: NextRequest) {
  if (!acceptsLocalRequest(request))
    return privateJson({ error: "Invalid request origin." }, 403);
  const response = privateJson({ connected: false });
  forgetSession(response);
  return response;
}
