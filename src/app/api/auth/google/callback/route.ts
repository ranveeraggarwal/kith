/**
 * @fileoverview Handles the Google OAuth 2.0 callback, verifying constant-time
 * PKCE state, enforcing granted `drive.appdata` scope, revoking superseded
 * tokens, and sealing the session in an AES-256-GCM HTTP-only cookie.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { resolveSafeNextPath } from '@/lib/auth/redirect';
import { getGoogleOAuthConfig } from '@/lib/google-auth/config';
import { timingSafeStringEqual } from '@/lib/google-auth/cookie-crypto';
import {
  getSessionCookieName,
  getStateCookieName,
  isRequestSecure,
  resolveCanonicalOrigin,
} from '@/lib/google-auth/request-security';
import {
  buildGoogleCookieOptions,
  exchangeAuthCodeForTokens,
  fetchGoogleUserProfile,
  GOOGLE_SESSION_MAX_AGE_SECONDS,
  hasRequiredDriveScope,
  revokeGoogleToken,
  sealGoogleSession,
  unsealGoogleSession,
  unsealOAuthState,
} from '@/lib/google-auth/session';

function redirectWithOptionalStateClear(
  targetUrl: URL,
  clearStateCookieName: string | null,
  secure: boolean,
): NextResponse {
  const response = NextResponse.redirect(targetUrl);
  response.headers.set('Cache-Control', 'no-store');
  if (clearStateCookieName !== null) {
    response.cookies.set(clearStateCookieName, '', buildGoogleCookieOptions(0, secure));
  }
  return response;
}

/** Completes Google OAuth PKCE exchange and redirects back to the journal. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = getGoogleOAuthConfig();
  const origin = resolveCanonicalOrigin(request, config);
  const secure = isRequestSecure(request, config);
  const stateCookieName = getStateCookieName(secure);
  const sessionCookieName = getSessionCookieName(secure);

  if (config === null) {
    const url = new URL('/', origin);
    url.searchParams.set('drive_error', 'not_configured');
    return redirectWithOptionalStateClear(url, null, secure);
  }

  const oauthState = await unsealOAuthState(
    config.sessionSecret,
    request.cookies.get(stateCookieName)?.value,
    config.previousSessionSecret,
  );
  const returnedState = request.nextUrl.searchParams.get('state');
  const stateMatches =
    oauthState !== null &&
    returnedState !== null &&
    timingSafeStringEqual(returnedState, oauthState.state);

  const safeNext = stateMatches ? resolveSafeNextPath(oauthState.nextPath, origin) : '/';
  const errorRedirect = new URL(safeNext, origin);

  // Never allow unauthenticated cross-site navigations to clear an active OAuth state cookie.
  if (!stateMatches) {
    errorRedirect.searchParams.set('drive_error', 'invalid_state');
    return redirectWithOptionalStateClear(errorRedirect, null, secure);
  }

  const oauthError = request.nextUrl.searchParams.get('error');
  if (oauthError !== null) {
    errorRedirect.searchParams.set(
      'drive_error',
      oauthError === 'access_denied' ? 'cancelled' : 'oauth_failed',
    );
    return redirectWithOptionalStateClear(errorRedirect, stateCookieName, secure);
  }

  const code = request.nextUrl.searchParams.get('code');
  if (code === null || code.length === 0) {
    errorRedirect.searchParams.set('drive_error', 'invalid_state');
    return redirectWithOptionalStateClear(errorRedirect, stateCookieName, secure);
  }

  try {
    const tokens = await exchangeAuthCodeForTokens(
      config,
      code,
      oauthState.codeVerifier,
      oauthState.redirectUri,
    );
    if (!hasRequiredDriveScope(tokens.scope)) {
      await revokeGoogleToken(tokens.refreshToken ?? tokens.accessToken);
      errorRedirect.searchParams.set('drive_error', 'scope_missing');
      return redirectWithOptionalStateClear(errorRedirect, stateCookieName, secure);
    }

    const profile = await fetchGoogleUserProfile(tokens.accessToken);
    const existingSession = await unsealGoogleSession(
      config.sessionSecret,
      request.cookies.get(sessionCookieName)?.value,
      config.previousSessionSecret,
    );
    const refreshToken =
      tokens.refreshToken ??
      (existingSession?.sub === profile.sub ? existingSession.refreshToken : null);
    if (refreshToken === null) {
      errorRedirect.searchParams.set('drive_error', 'missing_refresh_token');
      return redirectWithOptionalStateClear(errorRedirect, stateCookieName, secure);
    }

    // Best-effort revoke superseded refresh token to prevent orphaned grants / hitting 100-token cap.
    if (existingSession !== null && existingSession.refreshToken !== refreshToken) {
      await revokeGoogleToken(existingSession.refreshToken);
    }

    const nowMs = Date.now();
    const sealedSession = await sealGoogleSession(config.sessionSecret, {
      email: profile.email,
      sub: profile.sub,
      refreshToken,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: nowMs + tokens.expiresInSeconds * 1000,
      createdAt: nowMs,
      sessionExpiresAt: nowMs + GOOGLE_SESSION_MAX_AGE_SECONDS * 1000,
      lastRefreshedAt: nowMs,
    });

    const successUrl = new URL(safeNext, origin);
    successUrl.searchParams.set('drive', 'connected');
    const response = redirectWithOptionalStateClear(successUrl, stateCookieName, secure);
    response.cookies.set(
      sessionCookieName,
      sealedSession,
      buildGoogleCookieOptions(GOOGLE_SESSION_MAX_AGE_SECONDS, secure),
    );
    return response;
  } catch {
    errorRedirect.searchParams.set('drive_error', 'exchange_failed');
    return redirectWithOptionalStateClear(errorRedirect, stateCookieName, secure);
  }
}
