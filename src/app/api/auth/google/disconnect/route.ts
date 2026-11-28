/**
 * @fileoverview Disconnects Google Drive sync by verifying same-origin Fetch
 * Metadata/Origin headers, revoking the refresh token, and clearing the cookie.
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
  revokeGoogleToken,
  unsealGoogleSession,
} from '@/lib/google-auth/session';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
  Vary: 'Cookie',
};

/** Revokes the stored Google refresh token (best-effort) and clears the session cookie. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const config = getGoogleOAuthConfig();
  const origin = resolveCanonicalOrigin(request, config);
  if (!isSameOriginApiRequest(request, origin)) {
    return NextResponse.json(
      { error: 'forbidden_origin' },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const secure = isRequestSecure(request, config);
  const sessionCookieName = getSessionCookieName(secure);
  let revoked = true;
  if (config !== null) {
    const session = await unsealGoogleSession(
      config.sessionSecret,
      request.cookies.get(sessionCookieName)?.value,
      config.previousSessionSecret,
    );
    if (session !== null) {
      revoked = await revokeGoogleToken(session.refreshToken);
    }
  }

  const response = NextResponse.json(
    { ok: true, revoked },
    { headers: NO_STORE_HEADERS },
  );
  response.cookies.set(sessionCookieName, '', buildGoogleCookieOptions(0, secure));
  return response;
}
