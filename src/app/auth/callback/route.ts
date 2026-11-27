/**
 * @fileoverview Supabase PKCE auth callback route handler that exchanges a
 * one-time Magic Link `code` for an HTTP-only session cookie.
 */

import { NextResponse } from 'next/server';

import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

/**
 * Validates that a post-login redirect target is a safe relative path.
 *
 * Rejects protocol-relative URLs (`//...`) and backslash tricks so callers
 * cannot trigger open redirects.
 *
 * @param candidate Raw `next` query parameter value.
 */
function resolveSafeNextPath(candidate: string | null): string {
  if (candidate === null || candidate.length === 0) {
    return '/';
  }
  if (!candidate.startsWith('/') || candidate.startsWith('//')) {
    return '/';
  }
  if (candidate.includes('\\')) {
    return '/';
  }
  return candidate;
}

/**
 * Exchanges the Supabase Magic Link `code` query parameter for a cookie
 * session and redirects to the requested relative path or `/login` on failure.
 *
 * @param request Incoming HTTP GET request from the Magic Link email.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const requestUrl = new URL(request.url);

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(new URL('/login', requestUrl.origin));
  }

  const code = requestUrl.searchParams.get('code');
  const safeNextPath = resolveSafeNextPath(requestUrl.searchParams.get('next'));

  if (code === null || code.trim().length === 0) {
    return NextResponse.redirect(
      new URL('/login?error=auth_callback_failed', requestUrl.origin),
    );
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error !== null) {
    return NextResponse.redirect(
      new URL('/login?error=auth_callback_failed', requestUrl.origin),
    );
  }

  return NextResponse.redirect(new URL(safeNextPath, requestUrl.origin));
}
