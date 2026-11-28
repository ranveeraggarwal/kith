/**
 * @fileoverview Handles the Google OAuth 2.0 callback, verifying PKCE state,
 * exchanging the authorization code for tokens, and sealing the refresh session
 * in an AES-256-GCM HTTP-only cookie.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { resolveSafeNextPath } from '@/lib/auth/redirect';
import { getGoogleOAuthConfig } from '@/lib/google-auth/config';
import {
  buildGoogleCookieOptions,
  exchangeAuthCodeForTokens,
  fetchGoogleUserProfile,
  GOOGLE_OAUTH_STATE_COOKIE_NAME,
  GOOGLE_SESSION_COOKIE_NAME,
  GOOGLE_SESSION_MAX_AGE_SECONDS,
  sealGoogleSession,
  unsealGoogleSession,
  unsealOAuthState,
} from '@/lib/google-auth/session';

function redirectWithClearedState(targetUrl: URL): NextResponse {
  const response = NextResponse.redirect(targetUrl);
  response.headers.set('Cache-Control', 'no-store');
  response.cookies.set(GOOGLE_OAUTH_STATE_COOKIE_NAME, '', buildGoogleCookieOptions(0));
  return response;
}

/** Completes Google OAuth PKCE exchange and redirects back to the journal. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const origin = request.nextUrl.origin;
  const config = getGoogleOAuthConfig();
  if (config === null) {
    const url = new URL('/', origin);
    url.searchParams.set('drive_error', 'not_configured');
    return redirectWithClearedState(url);
  }

  const stateCookie = request.cookies.get(GOOGLE_OAUTH_STATE_COOKIE_NAME)?.value;
  const oauthState = await unsealOAuthState(config.sessionSecret, stateCookie);
  const safeNext = resolveSafeNextPath(oauthState?.nextPath ?? '/', origin);
  const errorRedirect = new URL(safeNext, origin);

  const oauthError = request.nextUrl.searchParams.get('error');
  if (oauthError !== null) {
    errorRedirect.searchParams.set('drive_error', oauthError === 'access_denied' ? 'cancelled' : 'oauth_failed');
    return redirectWithClearedState(errorRedirect);
  }

  const code = request.nextUrl.searchParams.get('code');
  const returnedState = request.nextUrl.searchParams.get('state');
  if (
    oauthState === null ||
    code === null ||
    code.length === 0 ||
    returnedState === null ||
    returnedState !== oauthState.state
  ) {
    errorRedirect.searchParams.set('drive_error', 'invalid_state');
    return redirectWithClearedState(errorRedirect);
  }

  try {
    const redirectUri = `${origin}/api/auth/google/callback`;
    const tokens = await exchangeAuthCodeForTokens(
      config,
      code,
      oauthState.codeVerifier,
      redirectUri,
    );
    const profile = await fetchGoogleUserProfile(tokens.accessToken);
    const existingSession = await unsealGoogleSession(
      config.sessionSecret,
      request.cookies.get(GOOGLE_SESSION_COOKIE_NAME)?.value,
    );
    const refreshToken =
      tokens.refreshToken ??
      (existingSession?.sub === profile.sub ? existingSession.refreshToken : null);
    if (refreshToken === null) {
      errorRedirect.searchParams.set('drive_error', 'missing_refresh_token');
      return redirectWithClearedState(errorRedirect);
    }

    const sealedSession = await sealGoogleSession(config.sessionSecret, {
      email: profile.email,
      sub: profile.sub,
      refreshToken,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: Date.now() + tokens.expiresInSeconds * 1000,
    });

    const successUrl = new URL(safeNext, origin);
    successUrl.searchParams.set('drive', 'connected');
    const response = redirectWithClearedState(successUrl);
    response.cookies.set(
      GOOGLE_SESSION_COOKIE_NAME,
      sealedSession,
      buildGoogleCookieOptions(GOOGLE_SESSION_MAX_AGE_SECONDS),
    );
    return response;
  } catch {
    errorRedirect.searchParams.set('drive_error', 'exchange_failed');
    return redirectWithClearedState(errorRedirect);
  }
}
