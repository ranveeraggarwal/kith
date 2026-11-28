/**
 * @fileoverview Next.js proxy applying per-request nonce CSP headers and
 * smoothly redirecting legacy `/login` links to the local-first Home screen.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { resolveSafeNextPath } from '@/lib/auth/redirect';
import {
  buildContentSecurityPolicy,
  generateCspNonce,
} from '@/lib/security-headers';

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
 * Attaches a fresh per-request CSP nonce header and redirects legacy `/login`
 * bookmarks to `/` (or their validated `?next=` target).
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const nonce = generateCspNonce();
  const csp = buildContentSecurityPolicy({
    nonce,
    isDev: process.env.NODE_ENV !== 'production',
  });

  if (request.nextUrl.pathname === '/login') {
    const safeNext = resolveSafeNextPath(
      request.nextUrl.searchParams.get('next'),
      request.nextUrl.origin,
    );
    const redirectResponse = NextResponse.redirect(
      new URL(safeNext, request.nextUrl.origin),
    );
    redirectResponse.headers.set('Content-Security-Policy', csp);
    return redirectResponse;
  }

  const nextResponse = NextResponse.next({
    request: { headers: buildForwardedHeaders(request, nonce, csp) },
  });
  nextResponse.headers.set('Content-Security-Policy', csp);
  return nextResponse;
}

/** Route matcher excluding Next.js internals, icons, and web manifest. */
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|apple-icon\\.png|manifest\\.webmanifest).*)',
  ],
};
