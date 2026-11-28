/**
 * @fileoverview Next.js middleware for Supabase SSR session cookie refresh and
 * route protection. Passes through in Local Preview Mode where sessions live
 * in browser localStorage.
 */

import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { getSupabaseCredentials } from '@/lib/supabase/config';
import type { CookieToSet } from '@/lib/supabase/config';

/** Returns `true` when the request path requires an authenticated session. */
function isProtectedPath(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/friends' ||
    pathname.startsWith('/friends/')
  );
}

/** Builds a redirect response while preserving any refreshed auth cookies. */
function buildRedirectWithCookies(
  targetUrl: URL,
  sourceResponse: NextResponse,
): NextResponse {
  const redirectResponse = NextResponse.redirect(targetUrl);
  for (const cookie of sourceResponse.cookies.getAll()) {
    redirectResponse.cookies.set(cookie);
  }
  return redirectResponse;
}

/** Creates a cookie-bridged Supabase SSR client for middleware session refresh. */
function createMiddlewareSupabaseClient(
  request: NextRequest,
  credentials: { url: string; anonKey: string },
  onResponseUpdate: (nextResponse: NextResponse) => void,
): ReturnType<typeof createServerClient> {
  return createServerClient(credentials.url, credentials.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: CookieToSet[]) {
        for (const cookie of cookiesToSet) {
          request.cookies.set(cookie.name, cookie.value);
        }
        const updatedResponse = NextResponse.next({ request });
        for (const cookie of cookiesToSet) {
          updatedResponse.cookies.set(cookie.name, cookie.value, cookie.options);
        }
        onResponseUpdate(updatedResponse);
      },
    },
  });
}

/**
 * Refreshes the Supabase auth cookie and enforces authentication redirects
 * when live Supabase credentials are configured.
 *
 * @param request Incoming Next.js middleware request.
 */
export async function middleware(request: NextRequest): Promise<NextResponse> {
  const credentials = getSupabaseCredentials();
  if (credentials === null) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });
  const supabase = createMiddlewareSupabaseClient(request, credentials, (updated) => {
    response = updated;
  });

  let user: unknown = null;
  try {
    user = (await supabase.auth.getUser()).data.user;
  } catch {
    user = null;
  }

  const { pathname } = request.nextUrl;
  if (user === null && isProtectedPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.search = '';
    return buildRedirectWithCookies(loginUrl, response);
  }
  if (user !== null && pathname === '/login') {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = '/';
    homeUrl.search = '';
    return buildRedirectWithCookies(homeUrl, response);
  }
  return response;
}

/** Route matcher excluding Next.js internals, auth callback, manifest, and static images. */
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|auth/callback|favicon\\.ico|icon\\.svg|manifest\\.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
