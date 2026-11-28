/**
 * @fileoverview Low-level IndexedDB schema constants, store bootstrap, and
 * promise wrappers shared by `LocalJournalDb`.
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

/** IndexedDB row for deletion tombstones keyed by `kind:id`. */
export interface StoredTombstoneRow extends DeletedTombstone {
  compoundKey: string;
}

/** IndexedDB row for sync metadata keyed by `META_KEY`. */
export interface StoredMetaRow extends SyncMetaRecord {
  key: string;
}

/** Initial sync metadata before Google Drive has been connected. */
export const DEFAULT_SYNC_META: SyncMetaRecord = {
  folderId: null,
  avatarsFolderId: null,
  journalFileId: null,
  lastSyncedAt: null,
  dirty: false,
};

function getIndexedDbFactory(): IDBFactory | null {
  if (typeof globalThis === 'undefined' || !('indexedDB' in globalThis)) {
    return null;
  }
  try {
    return globalThis.indexedDB ?? null;
  } catch {
    return null;
  }
}

/** Opens the Kith IndexedDB database, returning `null` when unavailable. */
export function openJournalIdb(dbName: string): Promise<IDBDatabase | null> {
  const idb = getIndexedDbFactory();
  if (idb === null) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = idb.open(dbName, JOURNAL_DB_VERSION);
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
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Wraps an `IDBRequest` into a standard `Promise`. */
export function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

/** Resolves when an `IDBTransaction` commits or rejects on error/abort. */
export function idbTransactionComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}
