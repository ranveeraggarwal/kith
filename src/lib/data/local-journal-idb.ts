/**
 * @fileoverview Low-level IndexedDB schema constants, singleton connection
 * lifecycle (`onversionchange` / `onblocked`), `navigator.storage.persist()`,
 * and promise wrappers shared by `LocalJournalDb`.
 */

import type { DeletedTombstone, SyncMetaRecord } from '@/lib/drive/journal-types';

export const DEFAULT_JOURNAL_DB_NAME = 'kith-local-journal-v1';
export const JOURNAL_DB_VERSION = 1;
export const FRIENDS_STORE = 'friends';
export const NOTES_STORE = 'notes';
export const TOMBSTONES_STORE = 'tombstones';
export const AVATARS_STORE = 'avatars';
export const META_STORE = 'meta';
export const META_KEY = 'sync';

const IDB_OPEN_TIMEOUT_MS = 5_000;

/** Error thrown in browser runtimes when IndexedDB is blocked, disabled, or unavailable. */
export class StorageUnavailableError extends Error {
  constructor(
    message: string = 'Browser storage (IndexedDB) is unavailable. Close other Kith tabs or check browser storage permissions.',
  ) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

/** IndexedDB row for deletion tombstones keyed by `kind:id`. */
export interface StoredTombstoneRow extends DeletedTombstone {
  compoundKey: string;
}

/** IndexedDB row for sync metadata keyed by `META_KEY`. */
export interface StoredMetaRow extends SyncMetaRecord {
  key: string;
}

/**
 * How long an unreferenced, never-uploaded avatar staged by the friend form
 * survives garbage collection. Long enough that a form left open (in any tab)
 * never loses its picked photo; abandoned stages are reclaimed after a day.
 */
export const STAGED_AVATAR_GRACE_MS = 24 * 60 * 60 * 1000;

/** Initial sync metadata before Google Drive has been connected. */
export const DEFAULT_SYNC_META: SyncMetaRecord = {
  folderId: null,
  avatarsFolderId: null,
  journalFileId: null,
  lastSyncedAt: null,
  lastSyncedLocalAt: null,
  dirty: false,
  localWriteSeq: 0,
  lastAccountSub: null,
  lastAccountEmail: null,
  lastKnownConnected: false,
  lastKnownConfigured: false,
  tombstonePrunedBefore: null,
  pendingAvatarDeletes: [],
  missingAvatarDriveIds: [],
};

/** Fills missing fields on older `SyncMetaRecord` rows loaded from IndexedDB. */
export function normalizeSyncMeta(raw: Partial<SyncMetaRecord> | undefined): SyncMetaRecord {
  return {
    folderId: raw?.folderId ?? null,
    avatarsFolderId: raw?.avatarsFolderId ?? null,
    journalFileId: raw?.journalFileId ?? null,
    lastSyncedAt: raw?.lastSyncedAt ?? null,
    lastSyncedLocalAt: raw?.lastSyncedLocalAt ?? null,
    dirty: raw?.dirty === true,
    localWriteSeq: typeof raw?.localWriteSeq === 'number' && Number.isFinite(raw.localWriteSeq)
      ? raw.localWriteSeq
      : 0,
    lastAccountSub: raw?.lastAccountSub ?? null,
    lastAccountEmail: raw?.lastAccountEmail ?? null,
    lastKnownConnected: raw?.lastKnownConnected === true,
    lastKnownConfigured: raw?.lastKnownConfigured === true,
    tombstonePrunedBefore: raw?.tombstonePrunedBefore ?? null,
    pendingAvatarDeletes: Array.isArray(raw?.pendingAvatarDeletes) ? raw.pendingAvatarDeletes : [],
    missingAvatarDriveIds: Array.isArray(raw?.missingAvatarDriveIds)
      ? raw.missingAvatarDriveIds
      : [],
  };
}

let persistRequested = false;

/** Best-effort asks the browser for persistent storage to reduce Safari/ITP eviction risk. */
export function requestPersistentStorageBestEffort(): void {
  if (persistRequested || typeof navigator === 'undefined') {
    return;
  }
  persistRequested = true;
  const storage = navigator.storage;
  if (storage === undefined || typeof storage.persist !== 'function') {
    return;
  }
  void storage.persist().catch(() => {
    // Ignore unsupported or denied persistence prompts.
  });
}

/** Returns `true` when IndexedDB is genuinely unavailable (e.g., SSR / Node unit tests). */
export function hasIndexedDbRuntime(): boolean {
  if (typeof globalThis === 'undefined' || !('indexedDB' in globalThis)) {
    return false;
  }
  try {
    return globalThis.indexedDB !== undefined && globalThis.indexedDB !== null;
  } catch {
    return false;
  }
}

/**
 * Opens Kith's IndexedDB database with `onversionchange`, `onblocked` grace
 * waiting, late-open connection cleanup, and a bounded open timeout.
 */
export function openJournalIdb(
  dbName: string,
  onClosed: () => void = () => {},
): Promise<IDBDatabase> {
  if (!hasIndexedDbRuntime()) {
    return Promise.reject(new StorageUnavailableError('IndexedDB is not available in this runtime.'));
  }
  requestPersistentStorageBestEffort();

  return new Promise((resolve, reject) => {
    let settled = false;
    let wasBlocked = false;
    const finishResolve = (db: IDBDatabase): void => {
      if (settled) {
        // If open succeeded after timeout/failure, close immediately so it never blocks future upgrades.
        db.close();
        return;
      }
      settled = true;
      clearTimeout(timeoutId);
      resolve(db);
    };
    const finishReject = (error: Error): void => {
      if (!settled) {
        settled = true;
        clearTimeout(timeoutId);
        reject(error);
      }
    };

    const timeoutId = setTimeout(() => {
      finishReject(
        new StorageUnavailableError(
          wasBlocked
            ? 'Another Kith tab is blocking a storage update. Close other tabs and reload.'
            : 'Opening local storage timed out. Close other Kith tabs and refresh.',
        ),
      );
    }, IDB_OPEN_TIMEOUT_MS);

    try {
      const request = globalThis.indexedDB.open(dbName, JOURNAL_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        const stores: ReadonlyArray<readonly [string, string]> = [
          [FRIENDS_STORE, 'id'],
          [NOTES_STORE, 'id'],
          [TOMBSTONES_STORE, 'compoundKey'],
          [AVATARS_STORE, 'key'],
          [META_STORE, 'key'],
        ];
        for (const [storeName, keyPath] of stores) {
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath });
          }
        }
      };
      request.onblocked = () => {
        // Wait up to IDB_OPEN_TIMEOUT_MS for other tabs' onversionchange handlers to close cleanly.
        wasBlocked = true;
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          onClosed();
        };
        db.onclose = () => {
          onClosed();
        };
        finishResolve(db);
      };
      request.onerror = () => {
        const name = request.error?.name ?? '';
        const message =
          name === 'QuotaExceededError'
            ? 'Browser storage is full. Free space or remove old photos to continue.'
            : 'Browser storage (IndexedDB) could not be opened. Check private browsing or storage permissions.';
        finishReject(new StorageUnavailableError(message));
      };
    } catch {
      finishReject(new StorageUnavailableError());
    }
  });
}

/** Wraps an `IDBRequest` into a standard `Promise`, mapping QuotaExceededError cleanly. */
export function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(mapIdbError(request.error));
  });
}

/** Resolves when an `IDBTransaction` commits or rejects with a user-readable error. */
export function idbTransactionComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(mapIdbError(tx.error));
    tx.onabort = () => reject(mapIdbError(tx.error));
  });
}

function mapIdbError(error: DOMException | null | undefined): Error {
  if (error?.name === 'QuotaExceededError') {
    return new Error('Browser storage is full. Free space or remove large photos to save.');
  }
  return error ?? new Error('Local storage transaction failed.');
}
