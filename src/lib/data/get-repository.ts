/**
 * @fileoverview Singleton factory returning the active `KithRepository`
 * adapter and a shared sign-out helper that clears local note drafts.
 */

import { DemoRepository } from '@/lib/data/demo-repo';
import type { KithRepository } from '@/lib/data/repository';
import { SupabaseRepository } from '@/lib/data/supabase-repo';
import { clearAllNoteDrafts } from '@/lib/drafts';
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

/**
 * Signs out the active session and clears all local note drafts so unsaved
 * personal notes are never left behind on shared devices.
 */
export async function signOutAndClearLocalData(): Promise<void> {
  await getRepository().signOut();
  clearAllNoteDrafts();
}
