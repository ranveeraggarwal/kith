/**
 * @fileoverview Pure in-memory storage backend used exclusively when `indexedDB`
 * is absent (SSR / Node Vitest environments). Browser runtimes always use real
 * IndexedDB via `LocalJournalDb` and fail loudly on storage errors.
 */

import { DEFAULT_SYNC_META, STAGED_AVATAR_GRACE_MS } from '@/lib/data/local-journal-idb';
import { mergeJournalSnapshots } from '@/lib/drive/journal-merge';
import type { JournalMergeResult } from '@/lib/drive/journal-merge';
import { JOURNAL_SCHEMA_VERSION } from '@/lib/drive/journal-types';
import type {
  DeletedTombstone,
  JournalSnapshot,
  StoredAvatarRecord,
  StoredFriend,
  SyncMetaRecord,
} from '@/lib/drive/journal-types';
import type { Note } from '@/lib/types';

/** In-memory mirror of `LocalJournalDb` operations for non-IndexedDB test runtimes. */
export class MemoryJournalStore {
  private readonly friends = new Map<string, StoredFriend>();
  private readonly notes = new Map<string, Note>();
  private readonly tombstones = new Map<string, DeletedTombstone>();
  private readonly avatars = new Map<string, StoredAvatarRecord>();
  private meta: SyncMetaRecord = { ...DEFAULT_SYNC_META };

  readSnapshot(): JournalSnapshot {
    return {
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      friends: Array.from(this.friends.values()),
      notes: Array.from(this.notes.values()),
      tombstones: Array.from(this.tombstones.values()),
      tombstonePrunedBefore: this.meta.tombstonePrunedBefore,
      pendingAvatarDeletes: [...this.meta.pendingAvatarDeletes],
    };
  }

  readSnapshotWithSeq(): { snapshot: JournalSnapshot; writeSeq: number } {
    return { snapshot: this.readSnapshot(), writeSeq: this.meta.localWriteSeq };
  }

  replaceSnapshot(snapshot: JournalSnapshot): void {
    this.friends.clear();
    this.notes.clear();
    this.tombstones.clear();
    for (const friend of snapshot.friends) {
      this.friends.set(friend.id, friend);
    }
    for (const note of snapshot.notes) {
      this.notes.set(note.id, note);
    }
    for (const tombstone of snapshot.tombstones) {
      this.tombstones.set(`${tombstone.kind}:${tombstone.id}`, tombstone);
    }
    this.meta = {
      ...this.meta,
      tombstonePrunedBefore: snapshot.tombstonePrunedBefore ?? this.meta.tombstonePrunedBefore,
      pendingAvatarDeletes: snapshot.pendingAvatarDeletes ?? this.meta.pendingAvatarDeletes,
    };
  }

  putFriend(friend: StoredFriend): void {
    this.friends.set(friend.id, friend);
    this.meta = { ...this.meta, dirty: true, localWriteSeq: this.meta.localWriteSeq + 1 };
  }

  patchFriend(
    friendId: string,
    updater: (current: StoredFriend) => StoredFriend,
  ): { previous: StoredFriend; updated: StoredFriend } {
    const current = this.friends.get(friendId);
    if (current === undefined) {
      throw new Error('Friend not found.');
    }
    const updated = updater(current);
    this.friends.set(friendId, updated);
    this.meta = { ...this.meta, dirty: true, localWriteSeq: this.meta.localWriteSeq + 1 };
    return { previous: current, updated };
  }

  patchFriendAvatarDriveIds(updates: ReadonlyMap<string, string>): boolean {
    let changed = false;
    for (const [id, friend] of this.friends.entries()) {
      if (friend.avatarKey !== null && updates.has(friend.avatarKey)) {
        const nextDriveId = updates.get(friend.avatarKey) ?? null;
        if (friend.avatarDriveFileId !== nextDriveId) {
          this.friends.set(id, { ...friend, avatarDriveFileId: nextDriveId });
          changed = true;
        }
      }
    }
    return changed;
  }

  deleteFriendCascade(friendId: string, deletedAt: string): StoredFriend | null {
    const target = this.friends.get(friendId) ?? null;
    if (target === null) {
      return null;
    }
    const cascaded = Array.from(this.notes.values()).filter((note) => note.friendId === friendId);
    const observed = [
      target.createdAt,
      target.updatedAt,
      target.restoredAt,
      this.meta.lastSyncedLocalAt,
      ...cascaded.flatMap((note) => [note.createdAt, note.updatedAt]),
    ];
    let effectiveMs = Date.parse(deletedAt);
    for (const iso of observed) {
      if (typeof iso === 'string') {
        const ms = Date.parse(iso);
        if (Number.isFinite(ms) && (!Number.isFinite(effectiveMs) || ms >= effectiveMs)) {
          effectiveMs = ms + 1;
        }
      }
    }
    const effectiveDeletedAt = Number.isFinite(effectiveMs)
      ? new Date(effectiveMs).toISOString()
      : deletedAt;

    this.friends.delete(friendId);
    this.tombstones.set(`friend:${friendId}`, { id: friendId, kind: 'friend', deletedAt: effectiveDeletedAt });
    for (const note of cascaded) {
      this.notes.delete(note.id);
      this.tombstones.set(`note:${note.id}`, { id: note.id, kind: 'note', deletedAt: effectiveDeletedAt });
    }
    this.meta = { ...this.meta, dirty: true, localWriteSeq: this.meta.localWriteSeq + 1 };
    return target;
  }

  putNote(note: Note, requireFriendExists: boolean): void {
    if (requireFriendExists && !this.friends.has(note.friendId)) {
      throw new Error('Friend not found.');
    }
    this.notes.set(note.id, note);
    this.meta = { ...this.meta, dirty: true, localWriteSeq: this.meta.localWriteSeq + 1 };
  }

  patchNote(noteId: string, updater: (current: Note) => Note): Note {
    const current = this.notes.get(noteId);
    if (current === undefined) {
      throw new Error('Note not found.');
    }
    const updated = updater(current);
    this.notes.set(noteId, updated);
    this.meta = { ...this.meta, dirty: true, localWriteSeq: this.meta.localWriteSeq + 1 };
    return updated;
  }

  deleteNote(noteId: string, deletedAt: string): Note | null {
    const target = this.notes.get(noteId) ?? null;
    if (target === null) {
      return null;
    }
    let effectiveMs = Date.parse(deletedAt);
    for (const iso of [target.createdAt, target.updatedAt, this.meta.lastSyncedLocalAt]) {
      if (typeof iso === 'string') {
        const ms = Date.parse(iso);
        if (Number.isFinite(ms) && (!Number.isFinite(effectiveMs) || ms >= effectiveMs)) {
          effectiveMs = ms + 1;
        }
      }
    }
    const effectiveDeletedAt = Number.isFinite(effectiveMs)
      ? new Date(effectiveMs).toISOString()
      : deletedAt;

    this.notes.delete(noteId);
    this.tombstones.set(`note:${noteId}`, { id: noteId, kind: 'note', deletedAt: effectiveDeletedAt });
    this.meta = { ...this.meta, dirty: true, localWriteSeq: this.meta.localWriteSeq + 1 };
    return target;
  }

  mergeRemoteSnapshotAtomic(
    remote: JournalSnapshot,
    nowIso: string,
    lastSyncedAt: string | null,
    lastSyncedLocalAt: string | null = null,
  ): { result: JournalMergeResult; writeSeq: number } {
    const freshLocal = this.readSnapshot();
    const result = mergeJournalSnapshots(freshLocal, remote, {
      nowIso,
      lastSyncedAt,
      lastSyncedLocalAt,
    });
    if (result.localChanged) {
      this.replaceSnapshot(result.merged);
    }
    return { result, writeSeq: this.meta.localWriteSeq };
  }

  resetAvatarDriveLinks(): void {
    for (const [id, friend] of this.friends.entries()) {
      if (friend.avatarDriveFileId !== null) {
        this.friends.set(id, { ...friend, avatarDriveFileId: null });
      }
    }
    for (const [key, avatar] of this.avatars.entries()) {
      this.avatars.set(key, { ...avatar, driveFileId: null, dirty: true });
    }
    this.meta = {
      ...this.meta,
      dirty: true,
      missingAvatarDriveIds: [],
      localWriteSeq: this.meta.localWriteSeq + 1,
    };
  }

  putAvatar(record: StoredAvatarRecord): void {
    this.avatars.set(record.key, record);
  }

  getAvatar(key: string): StoredAvatarRecord | null {
    return this.avatars.get(key) ?? null;
  }

  getAvatarsByKeys(keys: ReadonlyArray<string>): Map<string, StoredAvatarRecord> {
    const map = new Map<string, StoredAvatarRecord>();
    for (const key of keys) {
      const record = this.avatars.get(key);
      if (record !== undefined) {
        map.set(key, record);
      }
    }
    return map;
  }

  listAvatars(): StoredAvatarRecord[] {
    return Array.from(this.avatars.values());
  }

  deleteAvatar(key: string): void {
    this.avatars.delete(key);
  }

  gcUnreferencedAvatars(nowMs: number = Date.now()): string[] {
    const liveKeys = new Set<string>();
    for (const friend of this.friends.values()) {
      if (friend.avatarKey !== null) {
        liveKeys.add(friend.avatarKey);
      }
    }
    const removed: string[] = [];
    for (const [key, record] of Array.from(this.avatars.entries())) {
      if (liveKeys.has(key)) {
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
      this.avatars.delete(key);
      removed.push(key);
    }
    return removed;
  }

  getSyncMeta(): SyncMetaRecord {
    return {
      ...this.meta,
      pendingAvatarDeletes: [...this.meta.pendingAvatarDeletes],
      missingAvatarDriveIds: [...this.meta.missingAvatarDriveIds],
    };
  }

  updateSyncMeta(patch: Partial<SyncMetaRecord>): SyncMetaRecord {
    this.meta = { ...this.meta, ...patch };
    return this.getSyncMeta();
  }

  clearDirtyIfSeqEquals(expectedSeq: number, patch: Partial<SyncMetaRecord>): SyncMetaRecord {
    const dirty = this.meta.localWriteSeq === expectedSeq ? false : true;
    this.meta = { ...this.meta, ...patch, dirty };
    return this.getSyncMeta();
  }

  clearLocalTombstoneMetadata(): void {
    this.tombstones.clear();
    this.meta = {
      ...this.meta,
      tombstonePrunedBefore: null,
      pendingAvatarDeletes: [],
    };
  }

  prepareAccountMerge(): void {
    this.tombstones.clear();
    for (const [id, friend] of this.friends.entries()) {
      if (friend.avatarDriveFileId !== null) {
        this.friends.set(id, { ...friend, avatarDriveFileId: null });
      }
    }
    for (const [key, avatar] of this.avatars.entries()) {
      this.avatars.set(key, { ...avatar, driveFileId: null, dirty: true });
    }
    this.meta = {
      ...this.meta,
      folderId: null,
      avatarsFolderId: null,
      journalFileId: null,
      lastSyncedAt: null,
      lastSyncedLocalAt: null,
      tombstonePrunedBefore: null,
      pendingAvatarDeletes: [],
      missingAvatarDriveIds: [],
      dirty: true,
      localWriteSeq: this.meta.localWriteSeq + 1,
    };
  }

  clearAllJournalData(): void {
    this.friends.clear();
    this.notes.clear();
    this.tombstones.clear();
    this.avatars.clear();
    this.meta = { ...DEFAULT_SYNC_META };
  }
}
