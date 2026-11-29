/**
 * @fileoverview IndexedDB transaction helpers for avatar binaries, sync
 * metadata, account isolation, and full local wipe used by `LocalJournalDb`.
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

const STAGED_AVATAR_GRACE_MS = 300_000;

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
  keys: ReadonlyArray<string>,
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

/**
 * Atomically deletes unreferenced cached avatar blobs in 1 `readwrite` TX
 * across `[FRIENDS_STORE, AVATARS_STORE]`, sparing recently staged dirty uploads.
 */
export async function idbGcUnreferencedAvatars(
  db: IDBDatabase,
  nowMs: number = Date.now(),
): Promise<string[]> {
  const tx = db.transaction([FRIENDS_STORE, AVATARS_STORE], 'readwrite');
  const fStore = tx.objectStore(FRIENDS_STORE);
  const aStore = tx.objectStore(AVATARS_STORE);
  const [friends, avatars] = await Promise.all([
    idbRequest<StoredFriend[]>(fStore.getAll()),
    idbRequest<StoredAvatarRecord[]>(aStore.getAll()),
  ]);
  const liveKeys = new Set<string>();
  for (const friend of friends) {
    if (friend.avatarKey !== null) {
      liveKeys.add(friend.avatarKey);
    }
  }
  const removed: string[] = [];
  for (const record of avatars) {
    if (liveKeys.has(record.key)) {
      continue;
    }
    const isFreshStaged =
      record.dirty &&
      record.driveFileId === null &&
      typeof record.stagedAtMs === 'number' &&
      nowMs - record.stagedAtMs < STAGED_AVATAR_GRACE_MS;
    if (isFreshStaged) {
      continue;
    }
    aStore.delete(record.key);
    removed.push(record.key);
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

/** Clears prior-account tombstones and orphan metadata in one `readwrite` TX. */
export async function idbClearLocalTombstoneMetadata(db: IDBDatabase): Promise<void> {
  const tx = db.transaction([TOMBSTONES_STORE, META_STORE], 'readwrite');
  tx.objectStore(TOMBSTONES_STORE).clear();
  const metaStore = tx.objectStore(META_STORE);
  const meta = normalizeSyncMeta(await idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)));
  metaStore.put(
    toStoredMetaRow({
      ...meta,
      tombstonePrunedBefore: null,
      pendingAvatarDeletes: [],
    }),
  );
  await idbTransactionComplete(tx);
}

/** Prepares local data for merging into a different Google Drive account. */
export async function idbPrepareAccountMerge(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(
    [FRIENDS_STORE, TOMBSTONES_STORE, AVATARS_STORE, META_STORE],
    'readwrite',
  );
  const fStore = tx.objectStore(FRIENDS_STORE);
  const aStore = tx.objectStore(AVATARS_STORE);
  const metaStore = tx.objectStore(META_STORE);
  const [friends, avatars, rawMeta] = await Promise.all([
    idbRequest<StoredFriend[]>(fStore.getAll()),
    idbRequest<StoredAvatarRecord[]>(aStore.getAll()),
    idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)),
  ]);
  tx.objectStore(TOMBSTONES_STORE).clear();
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
      folderId: null,
      avatarsFolderId: null,
      journalFileId: null,
      lastSyncedAt: null,
      lastSyncedLocalAt: null,
      tombstonePrunedBefore: null,
      pendingAvatarDeletes: [],
      missingAvatarDriveIds: [],
      dirty: true,
      localWriteSeq: meta.localWriteSeq + 1,
    }),
  );
  await idbTransactionComplete(tx);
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
