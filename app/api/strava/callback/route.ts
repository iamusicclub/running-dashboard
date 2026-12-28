import { NextRequest, NextResponse } from "next/server";
import {
  exchangeToken,
  saveSession,
  stateCookie,
} from "../../../../lib/strava-session";

export async function GET(request: NextRequest) {
  const redirect = (status: string) => {
    const url = new URL("/", process.env.STRAVA_REDIRECT_URI || request.url);
    url.searchParams.set("strava", status);
    url.hash = "runs";
    const response = NextResponse.redirect(url, {
      headers: { "Cache-Control": "private, no-store" },
    });
    response.cookies.delete(stateCookie);
    return response;
  };

  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  if (
    searchParams.has("error") ||
    !code ||
    !state ||
    state !== request.cookies.get(stateCookie)?.value
  ) {
    return redirect("failed");
  }
  const scopes = searchParams.get("scope")?.split(",") ?? [];
  if (
    !scopes.includes("activity:read_all") &&
    !scopes.includes("activity:read")
  )
    return redirect("failed");

  try {
    const token = await exchangeToken({
      code,
      grant_type: "authorization_code",
    });
    const response = redirect("connected");
    await saveSession(response, token);
    return response;
  } catch {
    return redirect("failed");
  }
}
