import { createHash } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { NextRequest, NextResponse } from "next/server";

export const sessionCookie = "run_journal_strava";
export const stateCookie = "run_journal_state";
const sessionAge = 30 * 24 * 60 * 60;
type Token = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  athleteId?: number;
};

const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

function sessionKey() {
  const secret = process.env.STRAVA_CLIENT_SECRET;
  if (!secret) throw new Error("Strava is not configured for this deployment.");
  return createHash("sha256")
    .update("Run Journal Strava session\0")
    .update(secret)
    .digest();
}

export function startAuthorization(response: NextResponse, state: string) {
  response.cookies.set(stateCookie, state, { ...cookieOptions, maxAge: 600 });
}

export async function readSession(request: NextRequest): Promise<Token | null> {
  const cookie = request.cookies.get(sessionCookie)?.value;
  if (!cookie) return null;
  try {
    const { payload } = await jwtDecrypt(cookie, sessionKey(), {
      issuer: "run-journal",
      audience: "strava-session",
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    if (
      typeof payload.access_token !== "string" ||
      typeof payload.refresh_token !== "string" ||
      typeof payload.expires_at !== "number"
    )
      return null;
    return {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
      expires_at: payload.expires_at,
      athleteId: isAthleteId(payload.athleteId) ? payload.athleteId : undefined,
    };
  } catch {
    return null;
  }
}

export async function saveSession(response: NextResponse, token: Token) {
  const value = await new EncryptJWT(token)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuer("run-journal")
    .setAudience("strava-session")
    .setExpirationTime(Math.floor(Date.now() / 1000) + sessionAge)
    .encrypt(sessionKey());
  response.cookies.set(sessionCookie, value, {
    ...cookieOptions,
    maxAge: sessionAge,
  });
}

export function forgetSession(response: NextResponse) {
  response.cookies.set(sessionCookie, "", { ...cookieOptions, maxAge: 0 });
}

export function acceptsLocalRequest(request: NextRequest) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!origin || (fetchSite && fetchSite !== "same-origin")) return false;

  const parsed = URL.parse(origin);
  if (!parsed || !["http:", "https:"].includes(parsed.protocol)) return false;
  const host = request.headers.get("host");
  return origin === request.nextUrl.origin || parsed.host === host;
}

export class StravaRequestError extends Error {
  constructor(public status: number) {
    super("Strava request failed.");
  }
}

export function isAthleteId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export async function getStrava<T>(path: string, accessToken: string): Promise<T> {
  const response = await fetch(`https://www.strava.com/api/v3/${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new StravaRequestError(response.status);
  return response.json() as Promise<T>;
}

export async function exchangeToken(
  parameters: Record<string, string>,
): Promise<Token> {
  const clientId = process.env.STRAVA_CLIENT_ID;
  const clientSecret = process.env.STRAVA_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Strava is not configured.");
  const response = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      ...parameters,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new StravaRequestError(response.status);
  const token = (await response.json()) as Token & { athlete?: { id?: number } };
  if (
    !token.access_token ||
    !token.refresh_token ||
    !Number.isFinite(token.expires_at)
  ) {
    throw new Error("Strava returned an incomplete connection.");
  }
  return {
    access_token: token.access_token,
    refresh_token: token.refresh_token,
    expires_at: token.expires_at,
    athleteId: isAthleteId(token.athlete?.id) ? token.athlete.id : undefined,
  };
}

const refreshes = new Map<string, Promise<Token>>();
export async function usableToken(token: Token): Promise<Token> {
  if (token.expires_at > Date.now() / 1000 + 60) return token;
  const active = refreshes.get(token.refresh_token);
  if (active) return active;
  const request = exchangeToken({
    grant_type: "refresh_token",
    refresh_token: token.refresh_token,
  }).then((refreshed) => ({
    ...refreshed,
    athleteId: refreshed.athleteId ?? token.athleteId,
  }));
  refreshes.set(token.refresh_token, request);
  try {
    return await request;
  } finally {
    refreshes.delete(token.refresh_token);
  }
}

export function privateJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
  });
}
