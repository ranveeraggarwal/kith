/**
 * @fileoverview Server-side Supabase client factory bound to Next.js cookies
 * for Route Handlers and Server Components.
 */

import { createServerClient } from '@supabase/ssr';
import type { CookieOptions } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';

import { getSupabaseCredentials } from '@/lib/supabase/config';

interface CookieToSet {
  name: string;
  value: string;
  options: CookieOptions;
}

/**
 * Creates a Supabase client backed by the incoming Next.js request cookies.
 *
 * Throws an `Error` if Supabase environment variables are not configured.
 */
export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const credentials = getSupabaseCredentials();
  if (credentials === null) {
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.',
    );
  }

  const cookieStore = await cookies();

  return createServerClient(credentials.url, credentials.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: CookieToSet[]) {
        try {
          for (const cookie of cookiesToSet) {
            cookieStore.set(cookie.name, cookie.value, cookie.options);
          }
        } catch {
          // Writing cookies inside a read-only Server Component is expected to
          // throw; middleware handles session refresh cookies on navigation.
        }
      },
    },
  });
}
