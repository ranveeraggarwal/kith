/**
 * @fileoverview Reports whether Google Drive sync is configured on this host
 * and whether the current browser holds a valid Google Drive session cookie.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { getGoogleOAuthConfig } from '@/lib/google-auth/config';
import { getSessionCookieName, isRequestSecure } from '@/lib/google-auth/request-security';
import { unsealGoogleSession } from '@/lib/google-auth/session';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
  Vary: 'Cookie',
};

/** Returns `{ configured, connected, email, sub }` without ever exposing tokens. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = getGoogleOAuthConfig();
  if (config === null) {
    return NextResponse.json(
      { configured: false, connected: false, email: null, sub: null },
      { headers: NO_STORE_HEADERS },
    );
  }

  const secure = isRequestSecure(request, config);
  const session = await unsealGoogleSession(
    config.sessionSecret,
    request.cookies.get(getSessionCookieName(secure))?.value,
    config.previousSessionSecret,
  );
  return NextResponse.json(
    {
      configured: true,
      connected: session !== null,
      email: session?.email ?? null,
      sub: session?.sub ?? null,
    },
    { headers: NO_STORE_HEADERS },
  );
}
