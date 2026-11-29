/**
 * @fileoverview Single-transaction IndexedDB friend and note CRUD helpers used
 * by `LocalJournalDb`.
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
} from '@/lib/data/local-journal-idb';
import type { StoredMetaRow } from '@/lib/data/local-journal-idb';
import type { StoredFriend } from '@/lib/drive/journal-types';
import type { Note } from '@/lib/types';

/** Persists a friend record and bumps `localWriteSeq` in one `readwrite` TX. */
export async function idbPutFriend(db: IDBDatabase, friend: StoredFriend): Promise<void> {
  const tx = db.transaction([FRIENDS_STORE, META_STORE], 'readwrite');
  tx.objectStore(FRIENDS_STORE).put(friend);
  const metaStore = tx.objectStore(META_STORE);
  const meta = normalizeSyncMeta(await idbRequest<StoredMetaRow | undefined>(metaStore.get(META_KEY)));
  metaStore.put(toStoredMetaRow({ ...meta, dirty: true, localWriteSeq: meta.localWriteSeq + 1 }));
  await idbTransactionComplete(tx);
}

/** Atomically reads, transforms, and persists a friend record in one `readwrite` TX. */
export async function idbPatchFriend(
  db: IDBDatabase,
  friendId: string,
  updater: (current: StoredFriend) => StoredFriend,
): Promise<{ previous: StoredFriend; updated: StoredFriend }> {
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

/** Links uploaded Drive avatar file IDs onto matching friend records. */
export async function idbPatchFriendAvatarDriveIds(
  db: IDBDatabase,
  updates: ReadonlyMap<string, string>,
): Promise<boolean> {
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

/** Persists a note record (optionally verifying parent friend exists) and bumps `localWriteSeq`. */
export async function idbPutNote(
  db: IDBDatabase,
  note: Note,
  requireFriendExists: boolean,
): Promise<void> {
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

/** Atomically reads, transforms, and persists a note record in one `readwrite` TX. */
export async function idbPatchNote(
  db: IDBDatabase,
  noteId: string,
  updater: (current: Note) => Note,
): Promise<Note> {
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
