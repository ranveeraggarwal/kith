/**
 * @fileoverview Singleton factory returning the active `KithRepository`
 * adapter for either live Supabase mode or automatic Local Preview Mode.
 */

import { DemoRepository } from '@/lib/data/demo-repo';
import type { KithRepository } from '@/lib/data/repository';
import { SupabaseRepository } from '@/lib/data/supabase-repo';
import { isSupabaseConfigured } from '@/lib/supabase/config';

let cachedRepository: KithRepository | null = null;

/**
 * Returns the cached singleton `KithRepository` matching the current runtime
 * environment configuration.
 */
export function getRepository(): KithRepository {
  if (cachedRepository === null) {
    if (isSupabaseConfigured()) {
      cachedRepository = new SupabaseRepository();
    } else {
      cachedRepository = new DemoRepository();
    }
  }
  return cachedRepository;
}
