/**
 * @fileoverview Next.js proxy for per-request nonce CSP headers, production
 * configuration guards, Supabase SSR session cookie refresh, and deep-link
 * route protection.
 */

import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import {
  buildContentSecurityPolicy,
  generateCspNonce,
  getStaticSecurityHeaders,
  parseSafeHttpOrigin,
} from '@/lib/security-headers';
import {
  getMissingProductionConfigMessage,
  getSupabaseCredentials,
  isPreviewModeExplicitlyAllowed,
  isVercelProductionDeploy,
} from '@/lib/supabase/config';
import type { CookieToSet, SupabaseCredentials } from '@/lib/supabase/config';
import { resolveSafeNextPath } from '@/lib/supabase/redirect';

/** Returns `true` when the request path requires an authenticated session. */
function isProtectedPath(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/friends' ||
    pathname.startsWith('/friends/')
  );
}

/** Clones incoming request headers with the per-request CSP and nonce attached. */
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

/** Creates a pass-through response carrying the forwarded nonce and CSP header. */
function buildNextWithCsp(
  request: NextRequest,
  nonce: string,
  csp: string,
): NextResponse {
  const nextResponse = NextResponse.next({
    request: { headers: buildForwardedHeaders(request, nonce, csp) },
  });
  nextResponse.headers.set('Content-Security-Policy', csp);
  return nextResponse;
}

/** Builds a 503 response with CSP and static security headers for unconfigured production deploys. */
function buildServiceUnavailableResponse(csp: string): NextResponse {
  const unavailable = new NextResponse(getMissingProductionConfigMessage(), {
    status: 503,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': csp,
    },
  });
  for (const header of getStaticSecurityHeaders()) {
    unavailable.headers.set(header.key, header.value);
  }
  return unavailable;
}

/** Builds a redirect response while preserving refreshed auth cookies and CSP. */
function buildRedirectWithCookies(
  targetUrl: URL,
  sourceResponse: NextResponse,
  csp: string,
): NextResponse {
  const redirectResponse = NextResponse.redirect(targetUrl);
  for (const cookie of sourceResponse.cookies.getAll()) {
    redirectResponse.cookies.set(cookie);
  }
  redirectResponse.headers.set('Content-Security-Policy', csp);
  return redirectResponse;
}

/** Creates a cookie-bridged Supabase SSR client for proxy session refresh. */
function createProxySupabaseClient(
  request: NextRequest,
  credentials: SupabaseCredentials,
  nonce: string,
  csp: string,
  onResponseUpdate: (nextResponse: NextResponse) => void,
): ReturnType<typeof createServerClient> {
  const accumulatedCookies = new Map<string, CookieToSet>();

  return createServerClient(credentials.url, credentials.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: CookieToSet[]) {
        for (const cookie of cookiesToSet) {
          request.cookies.set(cookie.name, cookie.value);
          accumulatedCookies.set(cookie.name, cookie);
        }
        const updatedResponse = buildNextWithCsp(request, nonce, csp);
        for (const cookie of accumulatedCookies.values()) {
          updatedResponse.cookies.set(cookie.name, cookie.value, cookie.options);
        }
        onResponseUpdate(updatedResponse);
      },
    },
  });
}

/**
 * Applies per-request CSP headers, blocks unconfigured Vercel production
 * deploys, refreshes Supabase SSR cookies, and preserves deep-link redirects.
 *
 * @param request Incoming Next.js proxy request.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const nonce = generateCspNonce();
  const csp = buildContentSecurityPolicy({
    nonce,
    supabaseOrigin: parseSafeHttpOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL),
    isDev: process.env.NODE_ENV !== 'production',
  });

  const credentials = getSupabaseCredentials();
  if (
    credentials === null &&
    isVercelProductionDeploy() &&
    !isPreviewModeExplicitlyAllowed()
  ) {
    return buildServiceUnavailableResponse(csp);
  }
  if (credentials === null) {
    return buildNextWithCsp(request, nonce, csp);
  }

  let response = buildNextWithCsp(request, nonce, csp);
  const supabase = createProxySupabaseClient(
    request,
    credentials,
    nonce,
    csp,
    (updated) => {
      response = updated;
    },
  );

  let user: unknown = null;
  try {
    user = (await supabase.auth.getUser()).data.user;
  } catch {
    user = null;
  }

  const { pathname } = request.nextUrl;
  if (user === null && isProtectedPath(pathname)) {
    const safeRequested = resolveSafeNextPath(
      `${pathname}${request.nextUrl.search}`,
      request.nextUrl.origin,
    );
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.search = '';
    if (safeRequested !== '/') {
      loginUrl.searchParams.set('next', safeRequested);
    }
    return buildRedirectWithCookies(loginUrl, response, csp);
  }
  if (user !== null && pathname === '/login') {
    const safeNext = resolveSafeNextPath(
      request.nextUrl.searchParams.get('next'),
      request.nextUrl.origin,
    );
    const targetUrl = new URL(safeNext, request.nextUrl.origin);
    return buildRedirectWithCookies(targetUrl, response, csp);
  }
  return response;
}

/** Route matcher excluding Next.js internals, auth callback, manifest, and static images. */
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|auth/callback|favicon\\.ico|icon\\.svg|manifest\\.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};

