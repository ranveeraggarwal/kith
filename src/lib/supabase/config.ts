/**
 * @fileoverview Environment configuration helpers that detect whether live
 * Supabase credentials are available or Kith should run in Local Preview Mode.
 */

import type { CookieOptions } from '@supabase/ssr';

/** Public Supabase project credentials read from Next.js environment variables. */
export interface SupabaseCredentials {
  url: string;
  anonKey: string;
}

/** Cookie write payload passed by `@supabase/ssr` cookie adapters. */
export interface CookieToSet {
  name: string;
  value: string;
  options: CookieOptions;
}

function isValidHttpUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Reads and validates the public Supabase URL and anon key from `process.env`.
 *
 * Returns `null` when either variable is unset, blank, or not an http(s) URL
 * so callers fall back to Local Preview Mode without throwing.
 */
export function getSupabaseCredentials(): SupabaseCredentials | null {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const rawAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (typeof rawUrl !== 'string' || typeof rawAnonKey !== 'string') {
    return null;
  }

  const url = rawUrl.trim();
  const anonKey = rawAnonKey.trim();

  if (url.length === 0 || anonKey.length === 0 || !isValidHttpUrl(url)) {
    return null;
  }

  return { url, anonKey };
}

/** Returns `true` when valid public Supabase environment variables are set. */
export function isSupabaseConfigured(): boolean {
  return getSupabaseCredentials() !== null;
}
