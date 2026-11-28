/**
 * @fileoverview Singleton factories exposing Kith's local-first IndexedDB
 * repository and optional Google Drive sync manager.
 */

import { LocalJournalDb } from '@/lib/data/local-journal-db';
import { LocalJournalRepository } from '@/lib/data/local-journal-repo';
import type { KithRepository } from '@/lib/data/repository';
import { DriveSyncManager } from '@/lib/drive/drive-sync-manager';

let cachedDb: LocalJournalDb | null = null;
let cachedSyncManager: DriveSyncManager | null = null;
let cachedRepository: KithRepository | null = null;

function getDb(): LocalJournalDb {
  if (cachedDb === null) {
    cachedDb = new LocalJournalDb();
  }
  return cachedDb;
}

/** Returns the singleton Google Drive sync coordinator bound to Kith's local DB. */
export function getDriveSyncManager(): DriveSyncManager {
  if (cachedSyncManager === null) {
    cachedSyncManager = new DriveSyncManager(getDb());
  }
  return cachedSyncManager;
}

/** Returns the cached singleton local-first `KithRepository`. */
export function getRepository(): KithRepository {
  if (cachedRepository === null) {
    const syncManager = getDriveSyncManager();
    cachedRepository = new LocalJournalRepository(getDb(), () => {
      syncManager.scheduleSync();
    });
  }
  return cachedRepository;
}
