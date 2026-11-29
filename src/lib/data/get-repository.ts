/**
 * @fileoverview Singleton factory providing Kith's local-first IndexedDB
 * repository (`LocalJournalRepository`) and background Google Drive sync
 * manager (`DriveSyncManager`).
 */

import { LocalJournalDb } from '@/lib/data/local-journal-db';
import { LocalJournalRepository } from '@/lib/data/local-journal-repo';
import type { KithRepository } from '@/lib/data/repository';
import { DriveSyncManager } from '@/lib/drive/drive-sync-manager';

let cachedDb: LocalJournalDb | null = null;
let cachedSyncManager: DriveSyncManager | null = null;
let cachedRepository: LocalJournalRepository | null = null;

function ensureSingletons(): {
  db: LocalJournalDb;
  syncManager: DriveSyncManager;
  repository: LocalJournalRepository;
} {
  if (cachedDb === null) {
    cachedDb = new LocalJournalDb();
  }
  if (cachedSyncManager === null) {
    cachedSyncManager = new DriveSyncManager(cachedDb);
  }
  if (cachedRepository === null) {
    const manager = cachedSyncManager;
    const repo = new LocalJournalRepository(
      cachedDb,
      () => {
        manager.scheduleSync();
      },
      (activeAvatarKeys) => {
        manager.notifyLocalImport(activeAvatarKeys);
      },
    );
    manager.onRemoteDataUpdated((activeAvatarKeys) => {
      if (activeAvatarKeys !== undefined) {
        repo.reconcileAvatarUrlCache(activeAvatarKeys);
      }
    });
    cachedRepository = repo;
  }
  return {
    db: cachedDb,
    syncManager: cachedSyncManager,
    repository: cachedRepository,
  };
}

/** Returns the active local-first `KithRepository` singleton. */
export function getRepository(): KithRepository {
  return ensureSingletons().repository;
}

/** Returns the concrete `LocalJournalRepository` for backup export/import & avatar cleanup. */
export function getLocalJournalRepository(): LocalJournalRepository {
  return ensureSingletons().repository;
}

/** Returns the active `DriveSyncManager` singleton for Google Drive sync UI. */
export function getDriveSyncManager(): DriveSyncManager {
  return ensureSingletons().syncManager;
}
