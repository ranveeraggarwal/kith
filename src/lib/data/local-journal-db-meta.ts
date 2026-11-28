/**
 * @fileoverview IndexedDB transaction helpers for avatar binaries, sync
 * metadata, and full local wipe used by `LocalJournalDb`.
 */

import {
  AVATARS_STORE,
  FRIENDS_STORE,
  idbRequest,
  idbTransactionComplete,
  META_KEY,
  META_STORE,
  normalizeSyncMeta,
  NOTES_STORE,
  TOMBSTONES_STORE,
} from '@/lib/data/local-journal-idb';
import type { StoredMetaRow } from '@/lib/data/local-journal-idb';
import type {
  StoredAvatarRecord,
  StoredFriend,
  SyncMetaRecord,
} from '@/lib/drive/journal-types';

/** Wraps a `SyncMetaRecord` with its fixed primary key for `META_STORE`. */
export function toStoredMetaRow(meta: SyncMetaRecord): StoredMetaRow {
  return { ...meta, key: META_KEY };
}

/** Resets all Drive avatar links and marks cached local avatars dirty in 1 transaction. */
export async function idbResetAvatarDriveLinks(db: IDBDatabase): Promise<void> {
  const tx = db.transaction([FRIENDS_STORE, AVATARS_STORE, META_STORE], 'readwrite');
  const fStore = tx.objectStore(FRIENDS_STORE);
  const aStore = tx.objectStore(AVATARS_STORE);
  const metaStore = tx.objectStore(META_STORE);
  const [friends, avatars, rawMeta] = await Promise.all([
    idbRequest<StoredFriend[]>(fStore.getAll()),
    idbRequest<StoredAvatarRecord[]>(aStore.getAll()),
    idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)),
  ]);
  for (const friend of friends) {
    if (friend.avatarDriveFileId !== null) {
      fStore.put({ ...friend, avatarDriveFileId: null });
    }
  }
  for (const avatar of avatars) {
    aStore.put({ ...avatar, driveFileId: null, dirty: true });
  }
  const meta = normalizeSyncMeta(rawMeta);
  metaStore.put(
    toStoredMetaRow({
      ...meta,
      dirty: true,
      missingAvatarDriveIds: [],
      localWriteSeq: meta.localWriteSeq + 1,
    }),
  );
  await idbTransactionComplete(tx);
}

/** Batch-reads avatar records in a single `readonly` IndexedDB transaction. */
export async function idbGetAvatarsByKeys(
  db: IDBDatabase,
  keys: readonly string[],
): Promise<Map<string, StoredAvatarRecord>> {
  const tx = db.transaction(AVATARS_STORE, 'readonly');
  const store = tx.objectStore(AVATARS_STORE);
  const uniqueKeys = Array.from(new Set(keys));
  const records = await Promise.all(
    uniqueKeys.map((key) => idbRequest<StoredAvatarRecord | undefined>(store.get(key))),
  );
  const result = new Map<string, StoredAvatarRecord>();
  for (const record of records) {
    if (record !== undefined) {
      result.set(record.key, record);
    }
  }
  return result;
}

/** Deletes cached avatar blobs not present in `referencedKeys` in one transaction. */
export async function idbGcUnreferencedAvatars(
  db: IDBDatabase,
  referencedKeys: ReadonlySet<string>,
): Promise<string[]> {
  const tx = db.transaction(AVATARS_STORE, 'readwrite');
  const store = tx.objectStore(AVATARS_STORE);
  const all = await idbRequest<StoredAvatarRecord[]>(store.getAll());
  const removed: string[] = [];
  for (const record of all) {
    if (!referencedKeys.has(record.key)) {
      store.delete(record.key);
      removed.push(record.key);
    }
  }
  await idbTransactionComplete(tx);
  return removed;
}

/** Atomically reads and patches `SyncMetaRecord` in one `readwrite` transaction. */
export async function idbUpdateSyncMeta(
  db: IDBDatabase,
  patch: Partial<SyncMetaRecord>,
): Promise<SyncMetaRecord> {
  const tx = db.transaction(META_STORE, 'readwrite');
  const store = tx.objectStore(META_STORE);
  const current = normalizeSyncMeta(await idbRequest<StoredMetaRow | undefined>(store.get(META_KEY)));
  const next: SyncMetaRecord = { ...current, ...patch };
  store.put(toStoredMetaRow(next));
  await idbTransactionComplete(tx);
  return next;
}

/** Clears `dirty` ONLY if `localWriteSeq` matches `expectedSeq` inside 1 transaction. */
export async function idbClearDirtyIfSeqEquals(
  db: IDBDatabase,
  expectedSeq: number,
  patch: Partial<SyncMetaRecord>,
): Promise<SyncMetaRecord> {
  const tx = db.transaction(META_STORE, 'readwrite');
  const store = tx.objectStore(META_STORE);
  const current = normalizeSyncMeta(await idbRequest<StoredMetaRow | undefined>(store.get(META_KEY)));
  const dirty = current.localWriteSeq === expectedSeq ? false : true;
  const next: SyncMetaRecord = { ...current, ...patch, dirty };
  store.put(toStoredMetaRow(next));
  await idbTransactionComplete(tx);
  return next;
}

/** Atomically clears all 5 IndexedDB object stores for full local wipe. */
export async function idbClearAllStores(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(
    [FRIENDS_STORE, NOTES_STORE, TOMBSTONES_STORE, AVATARS_STORE, META_STORE],
    'readwrite',
  );
  tx.objectStore(FRIENDS_STORE).clear();
  tx.objectStore(NOTES_STORE).clear();
  tx.objectStore(TOMBSTONES_STORE).clear();
  tx.objectStore(AVATARS_STORE).clear();
  tx.objectStore(META_STORE).clear();
  await idbTransactionComplete(tx);
}
