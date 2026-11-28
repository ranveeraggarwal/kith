/**
 * @fileoverview Atomic local-first IndexedDB storage engine for Kith friends,
 * notes, deletion tombstones, avatar blobs, and Google Drive sync metadata.
 */

import {
  idbClearAllStores,
  idbClearDirtyIfSeqEquals,
  idbGcUnreferencedAvatars,
  idbGetAvatarsByKeys,
  idbResetAvatarDriveLinks,
  idbUpdateSyncMeta,
  toStoredMetaRow,
} from '@/lib/data/local-journal-db-meta';
import {
  idbDeleteFriendCascade,
  idbDeleteNote,
  idbMergeRemoteSnapshotAtomic,
  writeSnapshotToTx,
} from '@/lib/data/local-journal-db-ops';
import {
  AVATARS_STORE,
  DEFAULT_JOURNAL_DB_NAME,
  FRIENDS_STORE,
  hasIndexedDbRuntime,
  idbRequest,
  idbTransactionComplete,
  META_KEY,
  META_STORE,
  normalizeSyncMeta,
  NOTES_STORE,
  openJournalIdb,
  TOMBSTONES_STORE,
} from '@/lib/data/local-journal-idb';
import type { StoredMetaRow, StoredTombstoneRow } from '@/lib/data/local-journal-idb';
import { MemoryJournalStore } from '@/lib/data/local-journal-memory';
import type { JournalMergeResult } from '@/lib/drive/journal-merge';
import { JOURNAL_SCHEMA_VERSION } from '@/lib/drive/journal-types';
import type {
  JournalSnapshot,
  StoredAvatarRecord,
  StoredFriend,
  SyncMetaRecord,
} from '@/lib/drive/journal-types';
import type { Note } from '@/lib/types';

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

  async readSnapshotWithSeq(): Promise<{ snapshot: JournalSnapshot; writeSeq: number }> {
    if (this.memory !== null) {
      return this.memory.readSnapshotWithSeq();
    }
    const db = await this.getDatabase();
    const tx = db.transaction([FRIENDS_STORE, NOTES_STORE, TOMBSTONES_STORE, META_STORE], 'readonly');
    const [friends, notes, rawTombstones, rawMeta] = await Promise.all([
      idbRequest<StoredFriend[]>(tx.objectStore(FRIENDS_STORE).getAll()),
      idbRequest<Note[]>(tx.objectStore(NOTES_STORE).getAll()),
      idbRequest<StoredTombstoneRow[]>(tx.objectStore(TOMBSTONES_STORE).getAll()),
      idbRequest<StoredMetaRow | undefined>(tx.objectStore(META_STORE).get(META_KEY)),
    ]);
    const meta = normalizeSyncMeta(rawMeta);
    return {
      snapshot: {
        schemaVersion: JOURNAL_SCHEMA_VERSION,
        friends,
        notes,
        tombstones: rawTombstones.map((row) => ({ id: row.id, kind: row.kind, deletedAt: row.deletedAt })),
        tombstonePrunedBefore: meta.tombstonePrunedBefore,
        pendingAvatarDeletes: meta.pendingAvatarDeletes,
      },
      writeSeq: meta.localWriteSeq,
    };
  }

  async readSnapshot(): Promise<JournalSnapshot> {
    return (await this.readSnapshotWithSeq()).snapshot;
  }

  async replaceSnapshot(snapshot: JournalSnapshot): Promise<void> {
    if (this.memory !== null) {
      this.memory.replaceSnapshot(snapshot);
      return;
    }
    const db = await this.getDatabase();
    const tx = db.transaction([FRIENDS_STORE, NOTES_STORE, TOMBSTONES_STORE, META_STORE], 'readwrite');
    const meta = normalizeSyncMeta(
      await idbRequest<StoredMetaRow | undefined>(tx.objectStore(META_STORE).get(META_KEY)),
    );
    writeSnapshotToTx(tx, snapshot, meta);
    await idbTransactionComplete(tx);
  }

  async putFriend(friend: StoredFriend): Promise<void> {
    if (this.memory !== null) {
      this.memory.putFriend(friend);
      return;
    }
    const db = await this.getDatabase();
    const tx = db.transaction([FRIENDS_STORE, META_STORE], 'readwrite');
    tx.objectStore(FRIENDS_STORE).put(friend);
    const metaStore = tx.objectStore(META_STORE);
    const meta = normalizeSyncMeta(await idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)));
    metaStore.put(toStoredMetaRow({ ...meta, dirty: true, localWriteSeq: meta.localWriteSeq + 1 }));
    await idbTransactionComplete(tx);
  }

  async patchFriend(
    friendId: string,
    updater: (current: StoredFriend) => StoredFriend,
  ): Promise<{ previous: StoredFriend; updated: StoredFriend }> {
    if (this.memory !== null) {
      return this.memory.patchFriend(friendId, updater);
    }
    const db = await this.getDatabase();
    const tx = db.transaction([FRIENDS_STORE, META_STORE], 'readwrite');
    const fStore = tx.objectStore(FRIENDS_STORE);
    const current = await idbRequest<StoredFriend | undefined>(fStore.get(friendId));
    if (current === undefined) {
      tx.abort();
      throw new Error('Friend not found.');
    }
    const updated = updater(current);
    fStore.put(updated);
    const metaStore = tx.objectStore(META_STORE);
    const meta = normalizeSyncMeta(await idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)));
    metaStore.put(toStoredMetaRow({ ...meta, dirty: true, localWriteSeq: meta.localWriteSeq + 1 }));
    await idbTransactionComplete(tx);
    return { previous: current, updated };
  }

  async patchFriendAvatarDriveIds(updates: ReadonlyMap<string, string>): Promise<boolean> {
    if (updates.size === 0) {
      return false;
    }
    if (this.memory !== null) {
      return this.memory.patchFriendAvatarDriveIds(updates);
    }
    const db = await this.getDatabase();
    const tx = db.transaction([FRIENDS_STORE], 'readwrite');
    const fStore = tx.objectStore(FRIENDS_STORE);
    const allFriends = await idbRequest<StoredFriend[]>(fStore.getAll());
    let changed = false;
    for (const friend of allFriends) {
      if (friend.avatarKey !== null && updates.has(friend.avatarKey)) {
        const nextDriveId = updates.get(friend.avatarKey) ?? null;
        if (friend.avatarDriveFileId !== nextDriveId) {
          fStore.put({ ...friend, avatarDriveFileId: nextDriveId });
          changed = true;
        }
      }
    }
    await idbTransactionComplete(tx);
    return changed;
  }

  async deleteFriendCascade(friendId: string, deletedAt: string): Promise<StoredFriend | null> {
    if (this.memory !== null) {
      return this.memory.deleteFriendCascade(friendId, deletedAt);
    }
    return idbDeleteFriendCascade(await this.getDatabase(), friendId, deletedAt);
  }

  async putNote(note: Note, requireFriendExists: boolean = false): Promise<void> {
    if (this.memory !== null) {
      this.memory.putNote(note, requireFriendExists);
      return;
    }
    const db = await this.getDatabase();
    const stores = requireFriendExists
      ? [FRIENDS_STORE, NOTES_STORE, META_STORE]
      : [NOTES_STORE, META_STORE];
    const tx = db.transaction(stores, 'readwrite');
    if (requireFriendExists) {
      const friend = await idbRequest<StoredFriend | undefined>(
        tx.objectStore(FRIENDS_STORE).get(note.friendId),
      );
      if (friend === undefined) {
        tx.abort();
        throw new Error('Friend not found.');
      }
    }
    tx.objectStore(NOTES_STORE).put(note);
    const metaStore = tx.objectStore(META_STORE);
    const meta = normalizeSyncMeta(await idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)));
    metaStore.put(toStoredMetaRow({ ...meta, dirty: true, localWriteSeq: meta.localWriteSeq + 1 }));
    await idbTransactionComplete(tx);
  }

  async patchNote(noteId: string, updater: (current: Note) => Note): Promise<Note> {
    if (this.memory !== null) {
      return this.memory.patchNote(noteId, updater);
    }
    const db = await this.getDatabase();
    const tx = db.transaction([NOTES_STORE, META_STORE], 'readwrite');
    const nStore = tx.objectStore(NOTES_STORE);
    const current = await idbRequest<Note | undefined>(nStore.get(noteId));
    if (current === undefined) {
      tx.abort();
      throw new Error('Note not found.');
    }
    const updated = updater(current);
    nStore.put(updated);
    const metaStore = tx.objectStore(META_STORE);
    const meta = normalizeSyncMeta(await idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)));
    metaStore.put(toStoredMetaRow({ ...meta, dirty: true, localWriteSeq: meta.localWriteSeq + 1 }));
    await idbTransactionComplete(tx);
    return updated;
  }

  async deleteNote(noteId: string, deletedAt: string): Promise<Note | null> {
    if (this.memory !== null) {
      return this.memory.deleteNote(noteId, deletedAt);
    }
    return idbDeleteNote(await this.getDatabase(), noteId, deletedAt);
  }

  async mergeRemoteSnapshotAtomic(
    remote: JournalSnapshot,
    nowIso: string,
    lastSyncedAt: string | null,
    lastSyncedLocalAt: string | null = null,
  ): Promise<{ result: JournalMergeResult; writeSeq: number }> {
    if (this.memory !== null) {
      return this.memory.mergeRemoteSnapshotAtomic(remote, nowIso, lastSyncedAt, lastSyncedLocalAt);
    }
    return idbMergeRemoteSnapshotAtomic(
      await this.getDatabase(),
      remote,
      nowIso,
      lastSyncedAt,
      lastSyncedLocalAt,
    );
  }

  async resetAvatarDriveLinks(): Promise<void> {
    if (this.memory !== null) {
      this.memory.resetAvatarDriveLinks();
      return;
    }
    await idbResetAvatarDriveLinks(await this.getDatabase());
  }

  async putAvatar(record: StoredAvatarRecord): Promise<void> {
    if (this.memory !== null) {
      this.memory.putAvatar(record);
      return;
    }
    const db = await this.getDatabase();
    const tx = db.transaction(AVATARS_STORE, 'readwrite');
    tx.objectStore(AVATARS_STORE).put(record);
    await idbTransactionComplete(tx);
  }

  async getAvatar(key: string): Promise<StoredAvatarRecord | null> {
    if (this.memory !== null) {
      return this.memory.getAvatar(key);
    }
    const db = await this.getDatabase();
    const tx = db.transaction(AVATARS_STORE, 'readonly');
    return (await idbRequest<StoredAvatarRecord | undefined>(tx.objectStore(AVATARS_STORE).get(key))) ?? null;
  }

  async getAvatarsByKeys(keys: readonly string[]): Promise<Map<string, StoredAvatarRecord>> {
    if (keys.length === 0) {
      return new Map();
    }
    if (this.memory !== null) {
      return this.memory.getAvatarsByKeys(keys);
    }
    return idbGetAvatarsByKeys(await this.getDatabase(), keys);
  }

  async listAvatars(): Promise<StoredAvatarRecord[]> {
    if (this.memory !== null) {
      return this.memory.listAvatars();
    }
    const db = await this.getDatabase();
    const tx = db.transaction(AVATARS_STORE, 'readonly');
    return idbRequest<StoredAvatarRecord[]>(tx.objectStore(AVATARS_STORE).getAll());
  }

  async deleteAvatar(key: string): Promise<void> {
    if (this.memory !== null) {
      this.memory.deleteAvatar(key);
      return;
    }
    const db = await this.getDatabase();
    const tx = db.transaction(AVATARS_STORE, 'readwrite');
    tx.objectStore(AVATARS_STORE).delete(key);
    await idbTransactionComplete(tx);
  }

  async gcUnreferencedAvatars(referencedKeys: ReadonlySet<string>): Promise<string[]> {
    if (this.memory !== null) {
      return this.memory.gcUnreferencedAvatars(referencedKeys);
    }
    return idbGcUnreferencedAvatars(await this.getDatabase(), referencedKeys);
  }

  async getSyncMeta(): Promise<SyncMetaRecord> {
    if (this.memory !== null) {
      return this.memory.getSyncMeta();
    }
    const db = await this.getDatabase();
    const tx = db.transaction(META_STORE, 'readonly');
    return normalizeSyncMeta(
      await idbRequest<StoredMetaRow | undefined>(tx.objectStore(META_STORE).get(META_KEY)),
    );
  }

  async updateSyncMeta(patch: Partial<SyncMetaRecord>): Promise<SyncMetaRecord> {
    if (this.memory !== null) {
      return this.memory.updateSyncMeta(patch);
    }
    return idbUpdateSyncMeta(await this.getDatabase(), patch);
  }

  async clearDirtyIfSeqEquals(
    expectedSeq: number,
    patch: Partial<SyncMetaRecord>,
  ): Promise<SyncMetaRecord> {
    if (this.memory !== null) {
      return this.memory.clearDirtyIfSeqEquals(expectedSeq, patch);
    }
    return idbClearDirtyIfSeqEquals(await this.getDatabase(), expectedSeq, patch);
  }

  async clearAllJournalData(): Promise<void> {
    if (this.memory !== null) {
      this.memory.clearAllJournalData();
      return;
    }
    await idbClearAllStores(await this.getDatabase());
  }
}
