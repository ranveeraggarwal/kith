/**
 * @fileoverview Next.js proxy applying per-request nonce CSP headers, HTTPS
 * HSTS, and smoothly redirecting legacy `/login` links to the local-first Home.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { resolveSafeNextPath } from '@/lib/auth/redirect';
import {
  buildContentSecurityPolicy,
  generateCspNonce,
  HSTS_HEADER_VALUE,
  parseSafeHttpOrigin,
} from '@/lib/security-headers';

function isHttpsRequest(request: NextRequest): boolean {
  if (request.nextUrl.protocol === 'https:') {
    return true;
  }
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  return forwardedProto === 'https';
}

function buildForwardedHeaders(
  request: NextRequest,
  nonce: string,
  csp: string,
): Headers {
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  return headers;
}

/**
 * Attaches a fresh per-request CSP nonce header, emits HSTS on HTTPS traffic,
 * and redirects legacy `/login` bookmarks to `/` (or validated `?next=`).
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const nonce = generateCspNonce();
  const isDev = process.env.NODE_ENV !== 'production';
  const isHttps = isHttpsRequest(request);
  const csp = buildContentSecurityPolicy({
    nonce,
    isDev,
    upgradeInsecure: !isDev && isHttps,
  });

  if (request.nextUrl.pathname === '/login') {
    const canonicalOrigin =
      parseSafeHttpOrigin(process.env.KITH_APP_ORIGIN) ?? request.nextUrl.origin;
    const safeNext = resolveSafeNextPath(
      request.nextUrl.searchParams.get('next'),
      canonicalOrigin,
    );
    const redirectResponse = NextResponse.redirect(
      new URL(safeNext, canonicalOrigin),
    );
    redirectResponse.headers.set('Content-Security-Policy', csp);
    redirectResponse.headers.set('Cache-Control', 'no-store');
    if (!isDev && isHttps) {
      redirectResponse.headers.set('Strict-Transport-Security', HSTS_HEADER_VALUE);
    }
    return redirectResponse;
  }

  const nextResponse = NextResponse.next({
    request: { headers: buildForwardedHeaders(request, nonce, csp) },
  });
  nextResponse.headers.set('Content-Security-Policy', csp);
  if (!isDev && isHttps) {
    nextResponse.headers.set('Strict-Transport-Security', HSTS_HEADER_VALUE);
  }
  return nextResponse;
}

/** Route matcher excluding Next.js internals, icons, and web manifest. */
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|apple-icon\\.png|manifest\\.webmanifest|sw\\.js|icons/).*)',
  ],
};
