/**
 * @fileoverview Mints or returns a fresh short-lived Google Drive access token
 * from the sealed HTTP-only refresh session cookie so the browser can sync
 * directly with Google Drive API.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { getGoogleOAuthConfig } from '@/lib/google-auth/config';
import {
  buildGoogleCookieOptions,
  GOOGLE_SESSION_COOKIE_NAME,
  GOOGLE_SESSION_MAX_AGE_SECONDS,
  GoogleReauthRequiredError,
  refreshGoogleAccessToken,
  sealGoogleSession,
  unsealGoogleSession,
} from '@/lib/google-auth/session';

const REFRESH_MARGIN_MS = 60_000;

/** Returns a valid short-lived Google access token, refreshing automatically when needed. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = getGoogleOAuthConfig();
  if (config === null) {
    return NextResponse.json(
      { error: 'not_configured' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const session = await unsealGoogleSession(
    config.sessionSecret,
    request.cookies.get(GOOGLE_SESSION_COOKIE_NAME)?.value,
  );
  if (session === null) {
    return NextResponse.json(
      { error: 'not_connected' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (session.accessTokenExpiresAt - Date.now() > REFRESH_MARGIN_MS) {
    return NextResponse.json(
      {
        accessToken: session.accessToken,
        expiresAt: session.accessTokenExpiresAt,
        email: session.email,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const refreshed = await refreshGoogleAccessToken(config, session.refreshToken);
    const nextExpiresAt = Date.now() + refreshed.expiresInSeconds * 1000;
    const updatedSession = {
      ...session,
      accessToken: refreshed.accessToken,
      accessTokenExpiresAt: nextExpiresAt,
      refreshToken: refreshed.refreshToken ?? session.refreshToken,
    };
    const sealed = await sealGoogleSession(config.sessionSecret, updatedSession);
    const response = NextResponse.json(
      {
        accessToken: updatedSession.accessToken,
        expiresAt: updatedSession.accessTokenExpiresAt,
        email: updatedSession.email,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
    response.cookies.set(
      GOOGLE_SESSION_COOKIE_NAME,
      sealed,
      buildGoogleCookieOptions(GOOGLE_SESSION_MAX_AGE_SECONDS),
    );
    return response;
  } catch (error: unknown) {
    if (error instanceof GoogleReauthRequiredError) {
      const response = NextResponse.json(
        { error: 'reauth_required' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
      response.cookies.set(GOOGLE_SESSION_COOKIE_NAME, '', buildGoogleCookieOptions(0));
      return response;
    }
    return NextResponse.json(
      { error: 'refresh_failed' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
