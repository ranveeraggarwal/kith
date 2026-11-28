/**
 * @fileoverview Request-level security helpers for Google OAuth API routes:
 * canonical origin resolution, HTTPS detection, `__Host-` cookie naming, and
 * strict same-origin + Fetch Metadata CSRF verification.
 */

import type { NextRequest } from 'next/server';

import type { GoogleOAuthConfig } from '@/lib/google-auth/config';

/** Base cookie names used on plain HTTP localhost; prefixed with `__Host-` over HTTPS. */
const BASE_SESSION_COOKIE_NAME = 'kith_google_session';
const BASE_OAUTH_STATE_COOKIE_NAME = 'kith_google_oauth_state';

/** Returns `true` when the request is served over HTTPS or production non-loopback host. */
export function isRequestSecure(request: NextRequest, config?: GoogleOAuthConfig | null): boolean {
  if (config?.appOrigin?.startsWith('https://')) {
    return true;
  }
  if (request.nextUrl.protocol === 'https:') {
    return true;
  }
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (forwardedProto === 'https') {
    return true;
  }
  const host = request.nextUrl.hostname;
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return process.env.NODE_ENV === 'production' && !isLoopback;
}

/** Resolves the authoritative origin, preferring configured `KITH_APP_ORIGIN`. */
export function resolveCanonicalOrigin(
  request: NextRequest,
  config?: GoogleOAuthConfig | null,
): string {
  if (config?.appOrigin !== null && config?.appOrigin !== undefined) {
    return config.appOrigin;
  }
  return request.nextUrl.origin;
}

/** Returns `__Host-kith_google_session` over HTTPS/production or plain name on HTTP localhost. */
export function getSessionCookieName(secure: boolean): string {
  return secure ? `__Host-${BASE_SESSION_COOKIE_NAME}` : BASE_SESSION_COOKIE_NAME;
}

/** Returns `__Host-kith_google_oauth_state` over HTTPS/production or plain name on HTTP localhost. */
export function getStateCookieName(secure: boolean): string {
  return secure ? `__Host-${BASE_OAUTH_STATE_COOKIE_NAME}` : BASE_OAUTH_STATE_COOKIE_NAME;
}

/**
 * Verifies same-origin Fetch Metadata (`Sec-Fetch-Site` / `Sec-Fetch-Dest`)
 * and `Origin` / `Referer` headers against `expectedOrigin`.
 */
export function isSameOriginApiRequest(request: NextRequest, expectedOrigin: string): boolean {
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite !== null && secFetchSite !== 'same-origin') {
    return false;
  }
  const secFetchDest = request.headers.get('sec-fetch-dest');
  if (secFetchDest !== null && secFetchDest !== 'empty') {
    return false;
  }

  const originHeader = request.headers.get('origin');
  if (originHeader !== null) {
    return originHeader === expectedOrigin;
  }
  const refererHeader = request.headers.get('referer');
  if (refererHeader !== null) {
    try {
      return new URL(refererHeader).origin === expectedOrigin;
    } catch {
      return false;
    }
  }
  return false;
}
