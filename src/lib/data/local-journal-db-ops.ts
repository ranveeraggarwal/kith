/**
 * @fileoverview Atomic single-transaction IndexedDB operations for snapshot
 * replacement, monotonic cascading deletes, and remote journal merging.
 */

import { toStoredMetaRow } from '@/lib/data/local-journal-db-meta';
import {
  FRIENDS_STORE,
  idbRequest,
  idbTransactionComplete,
  META_KEY,
  META_STORE,
  normalizeSyncMeta,
  NOTES_STORE,
  TOMBSTONES_STORE,
} from '@/lib/data/local-journal-idb';
import type { StoredMetaRow, StoredTombstoneRow } from '@/lib/data/local-journal-idb';
import { mergeJournalSnapshots } from '@/lib/drive/journal-merge';
import type { JournalMergeResult } from '@/lib/drive/journal-merge';
import { maxIso } from '@/lib/drive/journal-merge-helpers';
import { JOURNAL_SCHEMA_VERSION } from '@/lib/drive/journal-types';
import type {
  JournalSnapshot,
  StoredFriend,
  SyncMetaRecord,
} from '@/lib/drive/journal-types';
import type { Note } from '@/lib/types';

function advanceIsoPast(
  candidateIso: string,
  observedIsos: ReadonlyArray<string | null | undefined>,
): string {
  let latest = candidateIso;
  for (const item of observedIsos) {
    const merged = maxIso(latest, item);
    if (merged !== null) {
      latest = merged;
    }
  }
  const latestMs = Date.parse(latest);
  const candidateMs = Date.parse(candidateIso);
  if (Number.isFinite(latestMs) && (!Number.isFinite(candidateMs) || latestMs >= candidateMs)) {
    return new Date(latestMs + 1).toISOString();
  }
  return candidateIso;
}

/** Reads the full local journal snapshot alongside `localWriteSeq`. */
export async function idbReadSnapshotWithSeq(
  db: IDBDatabase,
): Promise<{ snapshot: JournalSnapshot; writeSeq: number }> {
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

/** Atomically replaces all friends, notes, and tombstones with `snapshot`. */
export async function idbReplaceSnapshot(
  db: IDBDatabase,
  snapshot: JournalSnapshot,
): Promise<void> {
  const tx = db.transaction([FRIENDS_STORE, NOTES_STORE, TOMBSTONES_STORE, META_STORE], 'readwrite');
  const meta = normalizeSyncMeta(
    await idbRequest<StoredMetaRow | undefined>(tx.objectStore(META_STORE).get(META_KEY)),
  );
  writeSnapshotToTx(tx, snapshot, meta);
  await idbTransactionComplete(tx);
}

/** Writes a full snapshot into an open `readwrite` transaction over journal stores. */
export function writeSnapshotToTx(
  tx: IDBTransaction,
  snapshot: JournalSnapshot,
  currentMeta: SyncMetaRecord,
): void {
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
    tStore.put({ ...tombstone, compoundKey: `${tombstone.kind}:${tombstone.id}` });
  }
  tx.objectStore(META_STORE).put(
    toStoredMetaRow({
      ...currentMeta,
      tombstonePrunedBefore: snapshot.tombstonePrunedBefore ?? currentMeta.tombstonePrunedBefore,
      pendingAvatarDeletes: snapshot.pendingAvatarDeletes ?? currentMeta.pendingAvatarDeletes,
    }),
  );
}

/** Atomically deletes a friend, cascades its notes with monotonic tombstones, and bumps `localWriteSeq`. */
export async function idbDeleteFriendCascade(
  db: IDBDatabase,
  friendId: string,
  deletedAt: string,
): Promise<StoredFriend | null> {
  const tx = db.transaction([FRIENDS_STORE, NOTES_STORE, TOMBSTONES_STORE, META_STORE], 'readwrite');
  const fStore = tx.objectStore(FRIENDS_STORE);
  const nStore = tx.objectStore(NOTES_STORE);
  const tStore = tx.objectStore(TOMBSTONES_STORE);
  const metaStore = tx.objectStore(META_STORE);

  const target = await idbRequest<StoredFriend | undefined>(fStore.get(friendId));
  if (target === undefined) {
    await idbTransactionComplete(tx);
    return null;
  }
  const [allNotes, rawMeta] = await Promise.all([
    idbRequest<Note[]>(nStore.getAll()),
    idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)),
  ]);
  const meta = normalizeSyncMeta(rawMeta);
  const cascadedNotes = allNotes.filter((note) => note.friendId === friendId);
  const observed = [
    target.createdAt,
    target.updatedAt,
    target.restoredAt,
    meta.lastSyncedLocalAt,
    ...cascadedNotes.flatMap((note) => [note.createdAt, note.updatedAt]),
  ];
  const effectiveDeletedAt = advanceIsoPast(deletedAt, observed);

  fStore.delete(friendId);
  tStore.put({
    id: friendId,
    kind: 'friend',
    deletedAt: effectiveDeletedAt,
    compoundKey: `friend:${friendId}`,
  });
  for (const note of cascadedNotes) {
    nStore.delete(note.id);
    tStore.put({
      id: note.id,
      kind: 'note',
      deletedAt: effectiveDeletedAt,
      compoundKey: `note:${note.id}`,
    });
  }
  metaStore.put(toStoredMetaRow({ ...meta, dirty: true, localWriteSeq: meta.localWriteSeq + 1 }));
  await idbTransactionComplete(tx);
  return target;
}

/** Atomically deletes a single note with monotonic tombstone and bumps `localWriteSeq`. */
export async function idbDeleteNote(
  db: IDBDatabase,
  noteId: string,
  deletedAt: string,
): Promise<Note | null> {
  const tx = db.transaction([NOTES_STORE, TOMBSTONES_STORE, META_STORE], 'readwrite');
  const nStore = tx.objectStore(NOTES_STORE);
  const metaStore = tx.objectStore(META_STORE);
  const [target, rawMeta] = await Promise.all([
    idbRequest<Note | undefined>(nStore.get(noteId)),
    idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)),
  ]);
  if (target === undefined) {
    await idbTransactionComplete(tx);
    return null;
  }
  const meta = normalizeSyncMeta(rawMeta);
  const effectiveDeletedAt = advanceIsoPast(deletedAt, [
    target.createdAt,
    target.updatedAt,
    meta.lastSyncedLocalAt,
  ]);
  nStore.delete(noteId);
  tx.objectStore(TOMBSTONES_STORE).put({
    id: noteId,
    kind: 'note',
    deletedAt: effectiveDeletedAt,
    compoundKey: `note:${noteId}`,
  });
  metaStore.put(toStoredMetaRow({ ...meta, dirty: true, localWriteSeq: meta.localWriteSeq + 1 }));
  await idbTransactionComplete(tx);
  return target;
}

/** Atomically reads the latest local state, merges `remote`, and commits in one TX. */
export async function idbMergeRemoteSnapshotAtomic(
  db: IDBDatabase,
  remote: JournalSnapshot,
  nowIso: string,
  lastSyncedAt: string | null,
  lastSyncedLocalAt: string | null = null,
): Promise<{ result: JournalMergeResult; writeSeq: number }> {
  const tx = db.transaction([FRIENDS_STORE, NOTES_STORE, TOMBSTONES_STORE, META_STORE], 'readwrite');
  const [friends, notes, rawTombstones, rawMeta] = await Promise.all([
    idbRequest<StoredFriend[]>(tx.objectStore(FRIENDS_STORE).getAll()),
    idbRequest<Note[]>(tx.objectStore(NOTES_STORE).getAll()),
    idbRequest<StoredTombstoneRow[]>(tx.objectStore(TOMBSTONES_STORE).getAll()),
    idbRequest<StoredMetaRow | undefined>(tx.objectStore(META_STORE).get(META_KEY)),
  ]);
  const meta = normalizeSyncMeta(rawMeta);
  const freshLocal: JournalSnapshot = {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    friends,
    notes,
    tombstones: rawTombstones.map((row) => ({ id: row.id, kind: row.kind, deletedAt: row.deletedAt })),
    tombstonePrunedBefore: meta.tombstonePrunedBefore,
    pendingAvatarDeletes: meta.pendingAvatarDeletes,
  };
  const result = mergeJournalSnapshots(freshLocal, remote, {
    nowIso,
    lastSyncedAt,
    lastSyncedLocalAt,
  });
  if (result.localChanged) {
    writeSnapshotToTx(tx, result.merged, meta);
  }
  await idbTransactionComplete(tx);
  return { result, writeSeq: meta.localWriteSeq };
}
