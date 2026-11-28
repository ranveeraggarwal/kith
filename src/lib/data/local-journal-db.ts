/**
 * @fileoverview Local-first IndexedDB storage engine for Kith friends, notes,
 * deletion tombstones, avatar image blobs, and Google Drive sync metadata,
 * with automatic in-memory fallback for non-IndexedDB environments.
 */

import {
  AVATARS_STORE,
  DEFAULT_JOURNAL_DB_NAME,
  DEFAULT_SYNC_META,
  FRIENDS_STORE,
  idbRequest,
  idbTransactionComplete,
  META_KEY,
  META_STORE,
  NOTES_STORE,
  openJournalIdb,
  TOMBSTONES_STORE,
} from '@/lib/data/local-journal-idb';
import type { StoredMetaRow, StoredTombstoneRow } from '@/lib/data/local-journal-idb';
import { JOURNAL_SCHEMA_VERSION } from '@/lib/drive/journal-types';
import type {
  DeletedTombstone,
  JournalSnapshot,
  StoredAvatarRecord,
  StoredFriend,
  SyncMetaRecord,
} from '@/lib/drive/journal-types';
import type { Note } from '@/lib/types';

/** Local-first persistence store backed by IndexedDB with in-memory fallback. */
export class LocalJournalDb {
  private readonly dbName: string;
  private readonly memFriends = new Map<string, StoredFriend>();
  private readonly memNotes = new Map<string, Note>();
  private readonly memTombstones = new Map<string, DeletedTombstone>();
  private readonly memAvatars = new Map<string, StoredAvatarRecord>();
  private memMeta: SyncMetaRecord = { ...DEFAULT_SYNC_META };

  constructor(dbName: string = DEFAULT_JOURNAL_DB_NAME) {
    this.dbName = dbName;
  }

  /** Reads all friends, notes, and tombstones as a `JournalSnapshot`. */
  async readSnapshot(): Promise<JournalSnapshot> {
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      return {
        schemaVersion: JOURNAL_SCHEMA_VERSION,
        friends: Array.from(this.memFriends.values()),
        notes: Array.from(this.memNotes.values()),
        tombstones: Array.from(this.memTombstones.values()),
      };
    }
    try {
      const tx = db.transaction([FRIENDS_STORE, NOTES_STORE, TOMBSTONES_STORE], 'readonly');
      const [friends, notes, rawTombstones] = await Promise.all([
        idbRequest<StoredFriend[]>(tx.objectStore(FRIENDS_STORE).getAll()),
        idbRequest<Note[]>(tx.objectStore(NOTES_STORE).getAll()),
        idbRequest<StoredTombstoneRow[]>(tx.objectStore(TOMBSTONES_STORE).getAll()),
      ]);
      const tombstones: DeletedTombstone[] = rawTombstones.map((row) => ({
        id: row.id,
        kind: row.kind,
        deletedAt: row.deletedAt,
      }));
      return { schemaVersion: JOURNAL_SCHEMA_VERSION, friends, notes, tombstones };
    } finally {
      db.close();
    }
  }

  /** Atomically replaces friends, notes, and tombstones (used after Drive merge). */
  async replaceSnapshot(snapshot: JournalSnapshot): Promise<void> {
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      this.memFriends.clear();
      this.memNotes.clear();
      this.memTombstones.clear();
      for (const friend of snapshot.friends) {
        this.memFriends.set(friend.id, friend);
      }
      for (const note of snapshot.notes) {
        this.memNotes.set(note.id, note);
      }
      for (const tombstone of snapshot.tombstones) {
        this.memTombstones.set(`${tombstone.kind}:${tombstone.id}`, tombstone);
      }
      return;
    }
    try {
      const tx = db.transaction([FRIENDS_STORE, NOTES_STORE, TOMBSTONES_STORE], 'readwrite');
      const fStore = tx.objectStore(FRIENDS_STORE);
      const nStore = tx.objectStore(NOTES_STORE);
      const tStore = tx.objectStore(TOMBSTONES_STORE);
      fStore.clear();
      nStore.clear();
      tStore.clear();
      for (const friend of snapshot.friends) {
        fStore.put(friend);
      }
      for (const note of snapshot.notes) {
        nStore.put(note);
      }
      for (const tombstone of snapshot.tombstones) {
        const row: StoredTombstoneRow = {
          ...tombstone,
          compoundKey: `${tombstone.kind}:${tombstone.id}`,
        };
        tStore.put(row);
      }
      await idbTransactionComplete(tx);
    } finally {
      db.close();
    }
  }

  /** Saves or updates a single friend and marks local sync metadata dirty. */
  async putFriend(friend: StoredFriend): Promise<void> {
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      this.memFriends.set(friend.id, friend);
      this.memMeta = { ...this.memMeta, dirty: true };
      return;
    }
    try {
      const tx = db.transaction([FRIENDS_STORE, META_STORE], 'readwrite');
      tx.objectStore(FRIENDS_STORE).put(friend);
      const metaStore = tx.objectStore(META_STORE);
      const current = await idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY));
      metaStore.put({ ...(current ?? DEFAULT_SYNC_META), key: META_KEY, dirty: true });
      await idbTransactionComplete(tx);
    } finally {
      db.close();
    }
  }

  /** Deletes a friend, cascades its notes, records tombstones, and marks sync dirty. */
  async deleteFriendCascade(friendId: string, deletedAt: string): Promise<StoredFriend | null> {
    const snapshot = await this.readSnapshot();
    const target = snapshot.friends.find((friend) => friend.id === friendId) ?? null;
    if (target === null) {
      return null;
    }
    const remainingFriends = snapshot.friends.filter((friend) => friend.id !== friendId);
    const removedNotes = snapshot.notes.filter((note) => note.friendId === friendId);
    const remainingNotes = snapshot.notes.filter((note) => note.friendId !== friendId);
    const nextTombstones: DeletedTombstone[] = [
      ...snapshot.tombstones,
      { id: friendId, kind: 'friend', deletedAt },
      ...removedNotes.map((note): DeletedTombstone => ({ id: note.id, kind: 'note', deletedAt })),
    ];
    await this.replaceSnapshot({
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      friends: remainingFriends,
      notes: remainingNotes,
      tombstones: nextTombstones,
    });
    await this.updateSyncMeta({ dirty: true });
    return target;
  }

  /** Saves or updates a single note and marks sync metadata dirty. */
  async putNote(note: Note): Promise<void> {
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      this.memNotes.set(note.id, note);
      this.memMeta = { ...this.memMeta, dirty: true };
      return;
    }
    try {
      const tx = db.transaction([NOTES_STORE, META_STORE], 'readwrite');
      tx.objectStore(NOTES_STORE).put(note);
      const metaStore = tx.objectStore(META_STORE);
      const current = await idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY));
      metaStore.put({ ...(current ?? DEFAULT_SYNC_META), key: META_KEY, dirty: true });
      await idbTransactionComplete(tx);
    } finally {
      db.close();
    }
  }

  /** Deletes a note, records a deletion tombstone, and marks sync metadata dirty. */
  async deleteNote(noteId: string, deletedAt: string): Promise<Note | null> {
    const snapshot = await this.readSnapshot();
    const target = snapshot.notes.find((note) => note.id === noteId) ?? null;
    if (target === null) {
      return null;
    }
    await this.replaceSnapshot({
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      friends: snapshot.friends,
      notes: snapshot.notes.filter((note) => note.id !== noteId),
      tombstones: [...snapshot.tombstones, { id: noteId, kind: 'note', deletedAt }],
    });
    await this.updateSyncMeta({ dirty: true });
    return target;
  }

  /** Saves an avatar binary record in IndexedDB. */
  async putAvatar(record: StoredAvatarRecord): Promise<void> {
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      this.memAvatars.set(record.key, record);
      return;
    }
    try {
      const tx = db.transaction(AVATARS_STORE, 'readwrite');
      tx.objectStore(AVATARS_STORE).put(record);
      await idbTransactionComplete(tx);
    } finally {
      db.close();
    }
  }

  /** Reads a single cached avatar binary record by `key`. */
  async getAvatar(key: string): Promise<StoredAvatarRecord | null> {
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      return this.memAvatars.get(key) ?? null;
    }
    try {
      const tx = db.transaction(AVATARS_STORE, 'readonly');
      const result = await idbRequest<StoredAvatarRecord | undefined>(
        tx.objectStore(AVATARS_STORE).get(key),
      );
      return result ?? null;
    } finally {
      db.close();
    }
  }

  /** Lists all cached avatar binary records in IndexedDB. */
  async listAvatars(): Promise<StoredAvatarRecord[]> {
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      return Array.from(this.memAvatars.values());
    }
    try {
      const tx = db.transaction(AVATARS_STORE, 'readonly');
      return await idbRequest<StoredAvatarRecord[]>(tx.objectStore(AVATARS_STORE).getAll());
    } finally {
      db.close();
    }
  }

  /** Deletes an avatar binary record from IndexedDB. */
  async deleteAvatar(key: string): Promise<void> {
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      this.memAvatars.delete(key);
      return;
    }
    try {
      const tx = db.transaction(AVATARS_STORE, 'readwrite');
      tx.objectStore(AVATARS_STORE).delete(key);
      await idbTransactionComplete(tx);
    } finally {
      db.close();
    }
  }

  /** Reads local Google Drive sync metadata. */
  async getSyncMeta(): Promise<SyncMetaRecord> {
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      return { ...this.memMeta };
    }
    try {
      const tx = db.transaction(META_STORE, 'readonly');
      const row = await idbRequest<StoredMetaRow | undefined>(
        tx.objectStore(META_STORE).get(META_KEY),
      );
      if (row === undefined) {
        return { ...DEFAULT_SYNC_META };
      }
      return {
        folderId: row.folderId,
        avatarsFolderId: row.avatarsFolderId,
        journalFileId: row.journalFileId,
        lastSyncedAt: row.lastSyncedAt,
        dirty: row.dirty,
      };
    } finally {
      db.close();
    }
  }

  /** Merges partial sync metadata fields into IndexedDB. */
  async updateSyncMeta(patch: Partial<SyncMetaRecord>): Promise<SyncMetaRecord> {
    const current = await this.getSyncMeta();
    const next: SyncMetaRecord = { ...current, ...patch };
    const db = await openJournalIdb(this.dbName);
    if (db === null) {
      this.memMeta = next;
      return next;
    }
    try {
      const tx = db.transaction(META_STORE, 'readwrite');
      tx.objectStore(META_STORE).put({ ...next, key: META_KEY });
      await idbTransactionComplete(tx);
      return next;
    } finally {
      db.close();
    }
  }
}
