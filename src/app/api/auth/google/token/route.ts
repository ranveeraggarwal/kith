/**
 * @fileoverview Mints or returns a fresh short-lived Google Drive access token
 * via same-origin `POST` from the sealed HTTP-only refresh session cookie.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { getGoogleOAuthConfig } from '@/lib/google-auth/config';
import {
  getSessionCookieName,
  isRequestSecure,
  isSameOriginApiRequest,
  resolveCanonicalOrigin,
} from '@/lib/google-auth/request-security';
import {
  buildGoogleCookieOptions,
  GoogleReauthRequiredError,
  refreshGoogleAccessToken,
  sealGoogleSession,
  unsealGoogleSession,
} from '@/lib/google-auth/session';

const REFRESH_MARGIN_MS = 60_000;
const FORCE_REFRESH_COOLDOWN_MS = 10_000;
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
  Vary: 'Cookie',
};

async function readForceRefreshFlag(request: NextRequest): Promise<boolean> {
  try {
    const body = (await request.json()) as { forceRefresh?: unknown } | null;
    return body?.forceRefresh === true;
  } catch {
    return false;
  }
}

/**
 * Returns a valid short-lived Google access token over same-origin `POST`,
 * refreshing against Google when expired, omitted from cookie, or forced.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const config = getGoogleOAuthConfig();
  const origin = resolveCanonicalOrigin(request, config);
  if (!isSameOriginApiRequest(request, origin)) {
    return NextResponse.json(
      { error: 'forbidden_origin' },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }
  if (config === null) {
    return NextResponse.json(
      { error: 'not_configured' },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const secure = isRequestSecure(request, config);
  const sessionCookieName = getSessionCookieName(secure);
  const session = await unsealGoogleSession(
    config.sessionSecret,
    request.cookies.get(sessionCookieName)?.value,
    config.previousSessionSecret,
  );
  if (session === null) {
    return NextResponse.json(
      { error: 'not_connected' },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const nowMs = Date.now();
  const forceRefreshRequested = await readForceRefreshFlag(request);
  const cooledDownForForce =
    session.lastRefreshedAt === undefined || nowMs - session.lastRefreshedAt > FORCE_REFRESH_COOLDOWN_MS;
  const shouldForceRefresh = forceRefreshRequested && cooledDownForForce;

  if (
    !shouldForceRefresh &&
    session.accessToken !== null &&
    session.accessTokenExpiresAt - nowMs > REFRESH_MARGIN_MS
  ) {
    return NextResponse.json(
      {
        accessToken: session.accessToken,
        expiresAt: session.accessTokenExpiresAt,
        email: session.email,
        sub: session.sub,
      },
      { headers: NO_STORE_HEADERS },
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
      lastRefreshedAt: Date.now(),
    };
    const sealed = await sealGoogleSession(config.sessionSecret, updatedSession);
    const remainingSeconds = Math.max(
      1,
      Math.floor((updatedSession.sessionExpiresAt - Date.now()) / 1000),
    );
    const response = NextResponse.json(
      {
        accessToken: updatedSession.accessToken,
        expiresAt: updatedSession.accessTokenExpiresAt,
        email: updatedSession.email,
        sub: updatedSession.sub,
      },
      { headers: NO_STORE_HEADERS },
    );
    response.cookies.set(
      sessionCookieName,
      sealed,
      buildGoogleCookieOptions(remainingSeconds, secure),
    );
    return response;
  } catch (error: unknown) {
    if (error instanceof GoogleReauthRequiredError) {
      const response = NextResponse.json(
        { error: 'reauth_required' },
        { status: 401, headers: NO_STORE_HEADERS },
      );
      response.cookies.set(sessionCookieName, '', buildGoogleCookieOptions(0, secure));
      return response;
    }
    return NextResponse.json(
      { error: 'refresh_failed' },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}
