/**
 * @fileoverview Reports whether Google Drive sync is configured on this host
 * and whether the current browser holds a valid Google Drive session cookie.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { getGoogleOAuthConfig } from '@/lib/google-auth/config';
import {
  GOOGLE_SESSION_COOKIE_NAME,
  unsealGoogleSession,
} from '@/lib/google-auth/session';

/** Returns `{ configured, connected, email }` without ever exposing tokens. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = getGoogleOAuthConfig();
  if (config === null) {
    return NextResponse.json(
      { configured: false, connected: false, email: null },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const session = await unsealGoogleSession(
    config.sessionSecret,
    request.cookies.get(GOOGLE_SESSION_COOKIE_NAME)?.value,
  );
  return NextResponse.json(
    {
      configured: true,
      connected: session !== null,
      email: session?.email ?? null,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
