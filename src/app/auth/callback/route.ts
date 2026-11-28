/**
 * @fileoverview Supabase PKCE auth callback route handler that exchanges a
 * one-time Magic Link `code` for an HTTP-only session cookie.
 */

import { NextResponse } from 'next/server';

import { isSupabaseConfigured } from '@/lib/supabase/config';
import {
  buildLoginPathWithNext,
  resolveSafeNextPath,
} from '@/lib/supabase/redirect';
import { createSupabaseServerClient } from '@/lib/supabase/server';

function buildCallbackErrorUrl(origin: string, safeNextPath: string): URL {
  const errorUrl = new URL('/login', origin);
  errorUrl.searchParams.set('error', 'auth_callback_failed');
  if (safeNextPath !== '/') {
    errorUrl.searchParams.set('next', safeNextPath);
  }
  return errorUrl;
}

/**
 * Exchanges the Supabase Magic Link `code` query parameter for a cookie
 * session and redirects to the requested relative path or `/login` on failure.
 *
 * @param request Incoming HTTP GET request from the Magic Link email.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const requestUrl = new URL(request.url);
  const rawNext = requestUrl.searchParams.get('next');
  const safeNextPath = resolveSafeNextPath(rawNext, requestUrl.origin);

  if (!isSupabaseConfigured()) {
    const loginPath = buildLoginPathWithNext(rawNext, requestUrl.origin);
    return NextResponse.redirect(new URL(loginPath, requestUrl.origin));
  }

  const code = requestUrl.searchParams.get('code');
  if (code === null || code.trim().length === 0) {
    return NextResponse.redirect(
      buildCallbackErrorUrl(requestUrl.origin, safeNextPath),
    );
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error !== null) {
      return NextResponse.redirect(
        buildCallbackErrorUrl(requestUrl.origin, safeNextPath),
      );
    }
  } catch {
    return NextResponse.redirect(
      buildCallbackErrorUrl(requestUrl.origin, safeNextPath),
    );
  }

  return NextResponse.redirect(new URL(safeNextPath, requestUrl.origin));
}
