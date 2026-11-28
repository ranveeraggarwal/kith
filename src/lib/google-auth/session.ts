/**
 * @fileoverview Server-side Google OAuth 2.0 token exchange, refresh, revocation,
 * and sealed HTTP-only cookie payload types and guards.
 */

import type { GoogleOAuthConfig } from '@/lib/google-auth/config';
import { sealJsonCookie, unsealJsonCookie } from '@/lib/google-auth/cookie-crypto';

/** HTTP-only cookie storing the encrypted Google OAuth refresh/access session. */
export const GOOGLE_SESSION_COOKIE_NAME = 'kith_google_session';
/** Short-lived HTTP-only cookie storing PKCE verifier and OAuth CSRF state. */
export const GOOGLE_OAUTH_STATE_COOKIE_NAME = 'kith_google_oauth_state';
/** Session cookie lifetime (180 days). */
export const GOOGLE_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;
/** OAuth state cookie lifetime (10 minutes). */
export const GOOGLE_OAUTH_STATE_MAX_AGE_SECONDS = 60 * 10;

const SESSION_PURPOSE = 'kith:google-session:v1';
const STATE_PURPOSE = 'kith:google-oauth-state:v1';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

/** Encrypted Google OAuth session stored inside `kith_google_session`. */
export interface GoogleSessionPayload {
  email: string;
  sub: string;
  refreshToken: string;
  accessToken: string;
  accessTokenExpiresAt: number;
}

/** Short-lived OAuth PKCE state stored inside `kith_google_oauth_state`. */
export interface OAuthStatePayload {
  state: string;
  codeVerifier: string;
  nextPath: string;
  createdAt: number;
}

/** Result returned by Google's OAuth token endpoint. */
export interface GoogleTokenResponse {
  accessToken: string;
  expiresInSeconds: number;
  refreshToken: string | null;
}

/** Error thrown when Google rejects a refresh token (`invalid_grant`). */
export class GoogleReauthRequiredError extends Error {
  constructor(message: string = 'Google Drive connection expired. Please reconnect.') {
    super(message);
    this.name = 'GoogleReauthRequiredError';
  }
}

/** Builds secure HTTP-only cookie options for Google OAuth cookies. */
export function buildGoogleCookieOptions(maxAgeSeconds: number): {
  httpOnly: boolean;
  sameSite: 'lax';
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

function isGoogleSessionPayload(value: unknown): value is GoogleSessionPayload {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.email === 'string' && obj.email.length > 0 &&
    typeof obj.sub === 'string' && obj.sub.length > 0 &&
    typeof obj.refreshToken === 'string' && obj.refreshToken.length > 0 &&
    typeof obj.accessToken === 'string' && obj.accessToken.length > 0 &&
    typeof obj.accessTokenExpiresAt === 'number' && Number.isFinite(obj.accessTokenExpiresAt)
  );
}

function isOAuthStatePayload(value: unknown): value is OAuthStatePayload {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.state === 'string' && obj.state.length > 0 &&
    typeof obj.codeVerifier === 'string' && obj.codeVerifier.length > 0 &&
    typeof obj.nextPath === 'string' && obj.nextPath.startsWith('/') &&
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
  );
}

/** Seals a `GoogleSessionPayload` for HTTP-only cookie storage. */
export async function sealGoogleSession(
  secret: string,
  payload: GoogleSessionPayload,
): Promise<string> {
  return sealJsonCookie(secret, SESSION_PURPOSE, payload);
}

/** Unseals and validates a `GoogleSessionPayload`, or returns `null`. */
export async function unsealGoogleSession(
  secret: string,
  cookieValue: string | null | undefined,
): Promise<GoogleSessionPayload | null> {
  const parsed = await unsealJsonCookie(secret, SESSION_PURPOSE, cookieValue);
  return isGoogleSessionPayload(parsed) ? parsed : null;
}

/** Seals a short-lived PKCE/CSRF `OAuthStatePayload`. */
export async function sealOAuthState(
  secret: string,
  payload: OAuthStatePayload,
): Promise<string> {
  return sealJsonCookie(secret, STATE_PURPOSE, payload);
}

/** Unseals and validates an `OAuthStatePayload` (rejecting entries older than 10 minutes). */
export async function unsealOAuthState(
  secret: string,
  cookieValue: string | null | undefined,
  nowMs: number = Date.now(),
): Promise<OAuthStatePayload | null> {
  const parsed = await unsealJsonCookie(secret, STATE_PURPOSE, cookieValue);
  if (!isOAuthStatePayload(parsed)) {
    return null;
  }
  if (nowMs - parsed.createdAt > GOOGLE_OAUTH_STATE_MAX_AGE_SECONDS * 1000) {
    return null;
  }
  return parsed;
}

function parseTokenBody(raw: unknown): GoogleTokenResponse {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Malformed Google OAuth token response.');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.access_token !== 'string' || obj.access_token.length === 0) {
    throw new Error('Google OAuth response did not include an access token.');
  }
  const expiresIn = typeof obj.expires_in === 'number' && obj.expires_in > 0 ? obj.expires_in : 3600;
  const refreshToken =
    typeof obj.refresh_token === 'string' && obj.refresh_token.length > 0
      ? obj.refresh_token
      : null;
  return { accessToken: obj.access_token, expiresInSeconds: expiresIn, refreshToken };
}

/** Exchanges an OAuth authorization code + PKCE verifier for Google tokens. */
export async function exchangeAuthCodeForTokens(
  config: GoogleOAuthConfig,
  code: string,
  codeVerifier: string,
  redirectUri: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri,
  });
  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    cache: 'no-store',
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error('Could not complete Google Sign-In. Please try again.');
  }
  return parseTokenBody(json);
}

/** Refreshes an expired Google access token using a stored `refresh_token`. */
export async function refreshGoogleAccessToken(
  config: GoogleOAuthConfig,
  refreshToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: refreshToken,
  });
  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    cache: 'no-store',
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const errorCode =
      typeof json === 'object' && json !== null && 'error' in json && typeof json.error === 'string'
        ? json.error
        : '';
    if (errorCode === 'invalid_grant' || response.status === 400 || response.status === 401) {
      throw new GoogleReauthRequiredError();
    }
    throw new Error('Could not refresh Google Drive access token.');
  }
  return parseTokenBody(json);
}

/** Fetches the authenticated Google account's email and stable `sub` identifier. */
export async function fetchGoogleUserProfile(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ email: string; sub: string }> {
  const response = await fetchImpl(GOOGLE_USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok || typeof json !== 'object' || json === null) {
    throw new Error('Could not read Google account profile.');
  }
  const obj = json as Record<string, unknown>;
  if (
    typeof obj.email !== 'string' || obj.email.length === 0 ||
    typeof obj.sub !== 'string' || obj.sub.length === 0
  ) {
    throw new Error('Google profile did not include an email address.');
  }
  return { email: obj.email, sub: obj.sub };
}

/** Best-effort revokes a Google refresh or access token on disconnect. */
export async function revokeGoogleToken(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    const body = new URLSearchParams({ token });
    await fetchImpl(GOOGLE_REVOKE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      cache: 'no-store',
    });
  } catch {
    // Best-effort revocation should never block disconnecting locally.
  }
}
