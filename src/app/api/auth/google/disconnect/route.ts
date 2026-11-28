/**
 * @fileoverview Disconnects Google Drive sync by verifying same-origin CSRF
 * headers, best-effort revoking the refresh token, and clearing the session cookie.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { getGoogleOAuthConfig } from '@/lib/google-auth/config';
import {
  buildGoogleCookieOptions,
  GOOGLE_SESSION_COOKIE_NAME,
  revokeGoogleToken,
  unsealGoogleSession,
} from '@/lib/google-auth/session';

function isSameOriginRequest(request: NextRequest): boolean {
  const originHeader = request.headers.get('origin');
  if (originHeader !== null) {
    return originHeader === request.nextUrl.origin;
  }
  const refererHeader = request.headers.get('referer');
  if (refererHeader !== null) {
    try {
      return new URL(refererHeader).origin === request.nextUrl.origin;
    } catch {
      return false;
    }
  }
  return false;
}

/** Revokes the stored Google refresh token (best-effort) and clears the session cookie. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'forbidden_origin' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const config = getGoogleOAuthConfig();
  if (config !== null) {
    const session = await unsealGoogleSession(
      config.sessionSecret,
      request.cookies.get(GOOGLE_SESSION_COOKIE_NAME)?.value,
    );
    if (session !== null) {
      await revokeGoogleToken(session.refreshToken);
    }
  }

  const response = NextResponse.json(
    { ok: true },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  response.cookies.set(GOOGLE_SESSION_COOKIE_NAME, '', buildGoogleCookieOptions(0));
  return response;
}
