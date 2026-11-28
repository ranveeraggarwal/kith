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

/**
 * Returns `true` when `NEXT_PUBLIC_KITH_ALLOW_PREVIEW` explicitly opts in to
 * running Local Preview Mode (`'1'` or `'true'`).
 */
export function isPreviewModeExplicitlyAllowed(): boolean {
  const raw = process.env.NEXT_PUBLIC_KITH_ALLOW_PREVIEW;
  if (typeof raw !== 'string') {
    return false;
  }
  const normalized = raw.trim();
  return normalized === '1' || normalized === 'true';
}

/** Returns `true` when building or serving a Vercel production deployment. */
export function isVercelProductionDeploy(): boolean {
  return process.env.VERCEL_ENV === 'production';
}

/**
 * Returns `true` when Supabase environment variables are partially set or
 * contain a malformed non-HTTP(S) URL.
 *
 * Returns `false` when both variables are cleanly unset/blank or both are valid.
 */
export function isPartialSupabaseConfig(): boolean {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const rawAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const anonKey = typeof rawAnonKey === 'string' ? rawAnonKey.trim() : '';

  const hasUrl = url.length > 0;
  const hasAnonKey = anonKey.length > 0;

  if (!hasUrl && !hasAnonKey) {
    return false;
  }
  if (hasUrl !== hasAnonKey) {
    return true;
  }
  return !isValidHttpUrl(url);
}

/**
 * Returns `true` when running in a production bundle without valid Supabase
 * credentials and without an explicit preview-mode opt-in.
 */
export function isUnconfiguredProductionPreview(): boolean {
  return (
    process.env.NODE_ENV === 'production' &&
    !isSupabaseConfigured() &&
    !isPreviewModeExplicitlyAllowed()
  );
}

/**
 * Builds an actionable operator message describing missing or invalid
 * production Supabase configuration.
 */
export function getMissingProductionConfigMessage(): string {
  if (isPartialSupabaseConfig()) {
    return (
      'Kith production deployment has a partial or invalid Supabase configuration. ' +
      'Set both NEXT_PUBLIC_SUPABASE_URL (valid http/https URL) and ' +
      'NEXT_PUBLIC_SUPABASE_ANON_KEY, or set NEXT_PUBLIC_KITH_ALLOW_PREVIEW=1 ' +
      'to explicitly allow Local Preview Mode.'
    );
  }
  return (
    'Kith production deployment is missing required Supabase credentials ' +
    '(NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY). ' +
    'Configure Supabase environment variables or set NEXT_PUBLIC_KITH_ALLOW_PREVIEW=1 ' +
    'to explicitly allow Local Preview Mode.'
  );
}

/**
 * Fails fast during Vercel production builds when Supabase credentials are
 * missing/invalid and Local Preview Mode was not explicitly enabled.
 */
export function assertProductionSupabaseConfig(): void {
  if (
    isVercelProductionDeploy() &&
    !isSupabaseConfigured() &&
    !isPreviewModeExplicitlyAllowed()
  ) {
    throw new Error(getMissingProductionConfigMessage());
  }
}

