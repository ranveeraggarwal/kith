/**
 * @fileoverview Browser-side Supabase client factory using `@supabase/ssr`.
 */

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

import { getSupabaseCredentials } from '@/lib/supabase/config';

/**
 * Creates a Supabase client configured for Client Components and browser code.
 *
 * Throws an `Error` if Supabase environment variables are not configured.
 */
export function createSupabaseBrowserClient(): SupabaseClient {
  const credentials = getSupabaseCredentials();
  if (credentials === null) {
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.',
    );
  }

  return createBrowserClient(credentials.url, credentials.anonKey);
}
