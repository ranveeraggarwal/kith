/**
 * @fileoverview Environment configuration helpers that detect whether live
 * Supabase credentials are available or Kith should run in Local Preview Mode.
 */

/** Public Supabase project credentials read from Next.js environment variables. */
export interface SupabaseCredentials {
  url: string;
  anonKey: string;
}

/**
 * Reads and validates the public Supabase URL and anon key from `process.env`.
 *
 * Returns `null` when either variable is unset or blank so callers can fall
 * back to Local Preview Mode without throwing.
 */
export function getSupabaseCredentials(): SupabaseCredentials | null {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const rawAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (typeof rawUrl !== 'string' || typeof rawAnonKey !== 'string') {
    return null;
  }

  const url = rawUrl.trim();
  const anonKey = rawAnonKey.trim();

  if (url.length === 0 || anonKey.length === 0) {
    return null;
  }

  return { url, anonKey };
}

/**
 * Returns `true` when both public Supabase environment variables are present.
 */
export function isSupabaseConfigured(): boolean {
  return getSupabaseCredentials() !== null;
}
