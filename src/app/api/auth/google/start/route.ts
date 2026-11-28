/**
 * @fileoverview Initiates Google OAuth 2.0 + PKCE sign-in for Google Drive
 * (`drive.appdata`) sync, sealing CSRF state, redirect URI, and PKCE verifier
 * in an AES-256-GCM HTTP-only cookie.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { resolveSafeNextPath } from '@/lib/auth/redirect';
import { getGoogleOAuthConfig, GOOGLE_DRIVE_SCOPES } from '@/lib/google-auth/config';
import {
  computePkceChallenge,
  generateOAuthState,
  generatePkceVerifier,
} from '@/lib/google-auth/cookie-crypto';
import {
  getSessionCookieName,
  getStateCookieName,
  isRequestSecure,
  resolveCanonicalOrigin,
} from '@/lib/google-auth/request-security';
import {
  buildGoogleCookieOptions,
  GOOGLE_OAUTH_STATE_MAX_AGE_SECONDS,
  sealOAuthState,
  unsealGoogleSession,
} from '@/lib/google-auth/session';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';

/** Redirects the browser to Google OAuth consent with PKCE S256 and `drive.appdata` scope. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = getGoogleOAuthConfig();
  const origin = resolveCanonicalOrigin(request, config);
  const nextPath = resolveSafeNextPath(request.nextUrl.searchParams.get('next'), origin);

  if (config === null) {
    const fallbackUrl = new URL(nextPath, origin);
    fallbackUrl.searchParams.set('drive_error', 'not_configured');
    const fallbackResponse = NextResponse.redirect(fallbackUrl);
    fallbackResponse.headers.set('Cache-Control', 'no-store');
    return fallbackResponse;
  }

  const secure = isRequestSecure(request, config);
  const existingSession = await unsealGoogleSession(
    config.sessionSecret,
    request.cookies.get(getSessionCookieName(secure))?.value,
    config.previousSessionSecret,
  );

  const state = generateOAuthState();
  const codeVerifier = generatePkceVerifier();
  const codeChallenge = await computePkceChallenge(codeVerifier);
  const redirectUri = `${origin}/api/auth/google/callback`;

  const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
  authUrl.searchParams.set('client_id', config.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', GOOGLE_DRIVE_SCOPES);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'select_account consent');
  if (existingSession !== null) {
    authUrl.searchParams.set('login_hint', existingSession.email);
  }
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  const sealedState = await sealOAuthState(config.sessionSecret, {
    state,
    codeVerifier,
    nextPath,
    redirectUri,
    createdAt: Date.now(),
  });

  const response = NextResponse.redirect(authUrl);
  response.headers.set('Cache-Control', 'no-store');
  response.cookies.set(
    getStateCookieName(secure),
    sealedState,
    buildGoogleCookieOptions(GOOGLE_OAUTH_STATE_MAX_AGE_SECONDS, secure),
  );
  return response;
}
