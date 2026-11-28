/**
 * @fileoverview Singleton factory returning the active `KithRepository`
 * adapter and a shared sign-out helper that clears local drafts and vault keys.
 */

import { getVaultSession } from '@/lib/crypto/vault-session';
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
 * Signs out the active session, wipes persisted/in-memory E2EE vault keys,
 * and clears all local note drafts so personal data is never left behind.
 */
export async function signOutAndClearLocalData(): Promise<void> {
  await getRepository().signOut();
  await getVaultSession().resetOnSignOut();
  clearAllNoteDrafts();
}
