/**
 * @fileoverview Atomic local-first IndexedDB storage engine for Kith friends,
 * notes, deletion tombstones, avatar blobs, and Google Drive sync metadata.
 */

import {
  idbPatchFriend,
  idbPatchFriendAvatarDriveIds,
  idbPatchNote,
  idbPutFriend,
  idbPutNote,
} from '@/lib/data/local-journal-db-crud';
import {
  idbClearAllStores,
  idbClearDirtyIfSeqEquals,
  idbClearLocalTombstoneMetadata,
  idbGcUnreferencedAvatars,
  idbGetAvatarsByKeys,
  idbPrepareAccountMerge,
  idbResetAvatarDriveLinks,
  idbUpdateSyncMeta,
} from '@/lib/data/local-journal-db-meta';
import {
  idbDeleteFriendCascade,
  idbDeleteNote,
  idbMergeRemoteSnapshotAtomic,
  idbReadSnapshotWithSeq,
  idbReplaceSnapshot,
} from '@/lib/data/local-journal-db-ops';
import {
  AVATARS_STORE,
  DEFAULT_JOURNAL_DB_NAME,
  hasIndexedDbRuntime,
  idbRequest,
  idbTransactionComplete,
  META_KEY,
  META_STORE,
  normalizeSyncMeta,
  openJournalIdb,
} from '@/lib/data/local-journal-idb';
import type { StoredMetaRow } from '@/lib/data/local-journal-idb';
import { MemoryJournalStore } from '@/lib/data/local-journal-memory';
import type { JournalMergeResult } from '@/lib/drive/journal-merge';
import type {
  JournalSnapshot,
  StoredAvatarRecord,
  StoredFriend,
  SyncMetaRecord,
} from '@/lib/drive/journal-types';
import type { Note } from '@/lib/types';

function isClosedDbError(error: unknown): boolean {
  return error instanceof Error && error.name === 'InvalidStateError';
}

/** Local-first persistence store backed by a singleton IndexedDB connection. */
export class LocalJournalDb {
  private readonly dbName: string;
  private readonly memory: MemoryJournalStore | null;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName: string = DEFAULT_JOURNAL_DB_NAME) {
    this.dbName = dbName;
    this.memory = hasIndexedDbRuntime() ? null : new MemoryJournalStore();
  }

  private getDatabase(): Promise<IDBDatabase> {
    if (this.dbPromise === null) {
      this.dbPromise = openJournalIdb(this.dbName, () => {
        this.dbPromise = null;
      }).catch((error: unknown) => {
        this.dbPromise = null;
        throw error;
      });
    }
    return this.dbPromise;
  }

  private async runIdb<T>(task: (db: IDBDatabase) => Promise<T>): Promise<T> {
    try {
      return await task(await this.getDatabase());
    } catch (error: unknown) {
      if (!isClosedDbError(error)) {
        throw error;
      }
      this.dbPromise = null;
      return task(await this.getDatabase());
    }
  }

  /** Reads the full local journal snapshot alongside the current `localWriteSeq`. */
  async readSnapshotWithSeq(): Promise<{ snapshot: JournalSnapshot; writeSeq: number }> {
    if (this.memory !== null) {
      return this.memory.readSnapshotWithSeq();
    }
    return this.runIdb((db) => idbReadSnapshotWithSeq(db));
  }

  /** Reads the full local journal snapshot. */
  async readSnapshot(): Promise<JournalSnapshot> {
    return (await this.readSnapshotWithSeq()).snapshot;
  }

  /** Atomically replaces all friends, notes, and tombstones with `snapshot`. */
  async replaceSnapshot(snapshot: JournalSnapshot): Promise<void> {
    if (this.memory !== null) {
      this.memory.replaceSnapshot(snapshot);
      return;
    }
    await this.runIdb((db) => idbReplaceSnapshot(db, snapshot));
  }

  /** Persists a friend record and bumps `localWriteSeq`. */
  async putFriend(friend: StoredFriend): Promise<void> {
    if (this.memory !== null) {
      this.memory.putFriend(friend);
      return;
    }
    await this.runIdb((db) => idbPutFriend(db, friend));
  }

  /** Atomically updates an existing friend record and bumps `localWriteSeq`. */
  async patchFriend(
    friendId: string,
    updater: (current: StoredFriend) => StoredFriend,
  ): Promise<{ previous: StoredFriend; updated: StoredFriend }> {
    if (this.memory !== null) {
      return this.memory.patchFriend(friendId, updater);
    }
    return this.runIdb((db) => idbPatchFriend(db, friendId, updater));
  }

  /** Links uploaded Drive avatar file IDs onto matching local friends. */
  async patchFriendAvatarDriveIds(updates: ReadonlyMap<string, string>): Promise<boolean> {
    if (updates.size === 0) {
      return false;
    }
    if (this.memory !== null) {
      return this.memory.patchFriendAvatarDriveIds(updates);
    }
    return this.runIdb((db) => idbPatchFriendAvatarDriveIds(db, updates));
  }

  /** Atomically deletes a friend, cascades its notes, and records monotonic tombstones. */
  async deleteFriendCascade(friendId: string, deletedAt: string): Promise<StoredFriend | null> {
    if (this.memory !== null) {
      return this.memory.deleteFriendCascade(friendId, deletedAt);
    }
    return this.runIdb((db) => idbDeleteFriendCascade(db, friendId, deletedAt));
  }

  /** Persists a note record and bumps `localWriteSeq`. */
  async putNote(note: Note, requireFriendExists: boolean = false): Promise<void> {
    if (this.memory !== null) {
      this.memory.putNote(note, requireFriendExists);
      return;
    }
    await this.runIdb((db) => idbPutNote(db, note, requireFriendExists));
  }

  /** Atomically updates an existing note record and bumps `localWriteSeq`. */
  async patchNote(noteId: string, updater: (current: Note) => Note): Promise<Note> {
    if (this.memory !== null) {
      return this.memory.patchNote(noteId, updater);
    }
    return this.runIdb((db) => idbPatchNote(db, noteId, updater));
  }

  /** Atomically deletes a note and records a monotonic tombstone. */
  async deleteNote(noteId: string, deletedAt: string): Promise<Note | null> {
    if (this.memory !== null) {
      return this.memory.deleteNote(noteId, deletedAt);
    }
    return this.runIdb((db) => idbDeleteNote(db, noteId, deletedAt));
  }

  /** Atomically reads local state, merges `remote`, and commits in one transaction. */
  async mergeRemoteSnapshotAtomic(
    remote: JournalSnapshot,
    nowIso: string,
    lastSyncedAt: string | null,
    lastSyncedLocalAt: string | null = null,
  ): Promise<{ result: JournalMergeResult; writeSeq: number }> {
    if (this.memory !== null) {
      return this.memory.mergeRemoteSnapshotAtomic(remote, nowIso, lastSyncedAt, lastSyncedLocalAt);
    }
    return this.runIdb((db) =>
      idbMergeRemoteSnapshotAtomic(db, remote, nowIso, lastSyncedAt, lastSyncedLocalAt),
    );
  }

  /** Clears Drive avatar file IDs and marks cached avatars dirty for re-upload. */
  async resetAvatarDriveLinks(): Promise<void> {
    if (this.memory !== null) {
      this.memory.resetAvatarDriveLinks();
      return;
    }
    await this.runIdb((db) => idbResetAvatarDriveLinks(db));
  }

  /** Persists a local avatar binary record. */
  async putAvatar(record: StoredAvatarRecord): Promise<void> {
    if (this.memory !== null) {
      this.memory.putAvatar(record);
      return;
    }
    await this.runIdb(async (db) => {
      const tx = db.transaction(AVATARS_STORE, 'readwrite');
      tx.objectStore(AVATARS_STORE).put(record);
      await idbTransactionComplete(tx);
    });
  }

  /** Reads a single cached avatar record by key. */
  async getAvatar(key: string): Promise<StoredAvatarRecord | null> {
    if (this.memory !== null) {
      return this.memory.getAvatar(key);
    }
    return this.runIdb(async (db) => {
      const tx = db.transaction(AVATARS_STORE, 'readonly');
      return (await idbRequest<StoredAvatarRecord | undefined>(tx.objectStore(AVATARS_STORE).get(key))) ?? null;
    });
  }

  /** Batch-reads cached avatar records in one `readonly` transaction. */
  async getAvatarsByKeys(keys: ReadonlyArray<string>): Promise<Map<string, StoredAvatarRecord>> {
    if (keys.length === 0) {
      return new Map();
    }
    if (this.memory !== null) {
      return this.memory.getAvatarsByKeys(keys);
    }
    return this.runIdb((db) => idbGetAvatarsByKeys(db, keys));
  }

  /** Lists all cached avatar records. */
  async listAvatars(): Promise<StoredAvatarRecord[]> {
    if (this.memory !== null) {
      return this.memory.listAvatars();
    }
    return this.runIdb(async (db) => {
      const tx = db.transaction(AVATARS_STORE, 'readonly');
      return idbRequest<StoredAvatarRecord[]>(tx.objectStore(AVATARS_STORE).getAll());
    });
  }

  /** Deletes a cached avatar record by key. */
  async deleteAvatar(key: string): Promise<void> {
    if (this.memory !== null) {
      this.memory.deleteAvatar(key);
      return;
    }
    await this.runIdb(async (db) => {
      const tx = db.transaction(AVATARS_STORE, 'readwrite');
      tx.objectStore(AVATARS_STORE).delete(key);
      await idbTransactionComplete(tx);
    });
  }

  /** Atomically garbage-collects unreferenced avatar blobs against live friends. */
  async gcUnreferencedAvatars(nowMs: number = Date.now()): Promise<string[]> {
    if (this.memory !== null) {
      return this.memory.gcUnreferencedAvatars(nowMs);
    }
    return this.runIdb((db) => idbGcUnreferencedAvatars(db, nowMs));
  }

  /** Reads normalized Google Drive sync metadata. */
  async getSyncMeta(): Promise<SyncMetaRecord> {
    if (this.memory !== null) {
      return this.memory.getSyncMeta();
    }
    return this.runIdb(async (db) => {
      const tx = db.transaction(META_STORE, 'readonly');
      return normalizeSyncMeta(
        await idbRequest<StoredMetaRow | undefined>(tx.objectStore(META_STORE).get(META_KEY)),
      );
    });
  }

  /** Atomically patches Google Drive sync metadata. */
  async updateSyncMeta(patch: Partial<SyncMetaRecord>): Promise<SyncMetaRecord> {
    if (this.memory !== null) {
      return this.memory.updateSyncMeta(patch);
    }
    return this.runIdb((db) => idbUpdateSyncMeta(db, patch));
  }

  /** Clears `dirty` only if `localWriteSeq` matches `expectedSeq`. */
  async clearDirtyIfSeqEquals(
    expectedSeq: number,
    patch: Partial<SyncMetaRecord>,
  ): Promise<SyncMetaRecord> {
    if (this.memory !== null) {
      return this.memory.clearDirtyIfSeqEquals(expectedSeq, patch);
    }
    return this.runIdb((db) => idbClearDirtyIfSeqEquals(db, expectedSeq, patch));
  }

  /** Clears prior-account tombstones and orphan metadata. */
  async clearLocalTombstoneMetadata(): Promise<void> {
    if (this.memory !== null) {
      this.memory.clearLocalTombstoneMetadata();
      return;
    }
    await this.runIdb((db) => idbClearLocalTombstoneMetadata(db));
  }

  /** Prepares local records for merging into a different Google Drive account. */
  async prepareAccountMerge(): Promise<void> {
    if (this.memory !== null) {
      this.memory.prepareAccountMerge();
      return;
    }
    await this.runIdb((db) => idbPrepareAccountMerge(db));
  }

  /** Atomically wipes all local journal data and sync metadata. */
  async clearAllJournalData(): Promise<void> {
    if (this.memory !== null) {
      this.memory.clearAllJournalData();
      return;
    }
    await this.runIdb((db) => idbClearAllStores(db));
  }
}
