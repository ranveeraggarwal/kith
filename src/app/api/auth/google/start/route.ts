/**
 * @fileoverview Initiates Google OAuth 2.0 + PKCE sign-in for Google Drive
 * (`drive.file`) sync, sealing CSRF state and PKCE verifier in an HTTP-only cookie.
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
  buildGoogleCookieOptions,
  GOOGLE_OAUTH_STATE_COOKIE_NAME,
  GOOGLE_OAUTH_STATE_MAX_AGE_SECONDS,
  sealOAuthState,
} from '@/lib/google-auth/session';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';

/** Redirects the browser to Google OAuth consent with PKCE S256 and `drive.file` scope. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const origin = request.nextUrl.origin;
  const nextPath = resolveSafeNextPath(request.nextUrl.searchParams.get('next'), origin);
  const config = getGoogleOAuthConfig();

  if (config === null) {
    const fallbackUrl = new URL(nextPath, origin);
    fallbackUrl.searchParams.set('drive_error', 'not_configured');
    return NextResponse.redirect(fallbackUrl);
  }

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
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  const sealedState = await sealOAuthState(config.sessionSecret, {
    state,
    codeVerifier,
    nextPath,
    createdAt: Date.now(),
  });

  const response = NextResponse.redirect(authUrl);
  response.headers.set('Cache-Control', 'no-store');
  response.cookies.set(
    GOOGLE_OAUTH_STATE_COOKIE_NAME,
    sealedState,
    buildGoogleCookieOptions(GOOGLE_OAUTH_STATE_MAX_AGE_SECONDS),
  );
  return response;
}
