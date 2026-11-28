/**
 * @fileoverview Pure deterministic conflict-free merge algorithm for combining
 * local IndexedDB and remote Google Drive `journal.json` snapshots using
 * per-record `updatedAt` timestamps and 90-day deletion tombstones.
 */

import { JOURNAL_SCHEMA_VERSION } from '@/lib/drive/journal-types';
import type {
  DeletedTombstone,
  JournalSnapshot,
  StoredFriend,
} from '@/lib/drive/journal-types';
import type { Note } from '@/lib/types';

const TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** Result of merging a local journal snapshot with a remote Google Drive snapshot. */
export interface JournalMergeResult {
  merged: JournalSnapshot;
  localChanged: boolean;
  remoteChanged: boolean;
  orphanedAvatarDriveIds: string[];
}

function compareIsoTimestamps(left: string, right: string): number {
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
    return leftMs - rightMs;
  }
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function tombstoneKey(kind: 'friend' | 'note', id: string): string {
  return `${kind}:${id}`;
}

function mergeTombstones(
  local: readonly DeletedTombstone[],
  remote: readonly DeletedTombstone[],
  nowMs: number,
): Map<string, DeletedTombstone> {
  const byKey = new Map<string, DeletedTombstone>();
  for (const item of [...local, ...remote]) {
    const key = tombstoneKey(item.kind, item.id);
    const existing = byKey.get(key);
    if (existing === undefined || compareIsoTimestamps(item.deletedAt, existing.deletedAt) > 0) {
      byKey.set(key, item);
    }
  }
  // Prune expired tombstones older than 90 days.
  for (const [key, item] of byKey.entries()) {
    const deletedMs = Date.parse(item.deletedAt);
    if (Number.isFinite(deletedMs) && nowMs - deletedMs > TOMBSTONE_RETENTION_MS) {
      byKey.delete(key);
    }
  }
  return byKey;
}

function pickWinningFriend(local: StoredFriend, remote: StoredFriend): StoredFriend {
  const cmp = compareIsoTimestamps(local.updatedAt, remote.updatedAt);
  const winner = cmp >= 0 ? local : remote;
  const loser = cmp >= 0 ? remote : local;
  if (
    winner.avatarKey !== null &&
    winner.avatarKey === loser.avatarKey &&
    winner.avatarDriveFileId === null &&
    loser.avatarDriveFileId !== null
  ) {
    return { ...winner, avatarDriveFileId: loser.avatarDriveFileId };
  }
  return winner;
}

function pickWinningNote(local: Note, remote: Note): Note {
  return compareIsoTimestamps(local.updatedAt, remote.updatedAt) >= 0 ? local : remote;
}

function canonicalSerialize(snapshot: JournalSnapshot): string {
  const sortedFriends = [...snapshot.friends].sort((a, b) => a.id.localeCompare(b.id));
  const sortedNotes = [...snapshot.notes].sort((a, b) => a.id.localeCompare(b.id));
  const sortedTombstones = [...snapshot.tombstones].sort((a, b) =>
    tombstoneKey(a.kind, a.id).localeCompare(tombstoneKey(b.kind, b.id)),
  );
  return JSON.stringify({
    schemaVersion: snapshot.schemaVersion,
    friends: sortedFriends,
    notes: sortedNotes,
    tombstones: sortedTombstones,
  });
}

/**
 * Deterministically merges `local` and `remote` journal snapshots using
 * per-record `updatedAt` timestamps and deletion tombstones.
 */
export function mergeJournalSnapshots(
  local: JournalSnapshot,
  remote: JournalSnapshot,
  nowIso: string = new Date().toISOString(),
): JournalMergeResult {
  const nowMs = Date.parse(nowIso);
  const tombstonesByKey = mergeTombstones(
    local.tombstones,
    remote.tombstones,
    Number.isFinite(nowMs) ? nowMs : Date.now(),
  );

  const localFriendsById = new Map(local.friends.map((friend) => [friend.id, friend]));
  const remoteFriendsById = new Map(remote.friends.map((friend) => [friend.id, friend]));
  const allFriendIds = new Set([...localFriendsById.keys(), ...remoteFriendsById.keys()]);

  const mergedFriends: StoredFriend[] = [];
  const survivingFriendIds = new Set<string>();
  const referencedDriveIds = new Set<string>();

  for (const id of allFriendIds) {
    const localFriend = localFriendsById.get(id);
    const remoteFriend = remoteFriendsById.get(id);
    const candidate =
      localFriend !== undefined && remoteFriend !== undefined
        ? pickWinningFriend(localFriend, remoteFriend)
        : (localFriend ?? remoteFriend);
    if (candidate === undefined) {
      continue;
    }
    const deleted = tombstonesByKey.get(tombstoneKey('friend', id));
    if (deleted !== undefined && compareIsoTimestamps(deleted.deletedAt, candidate.updatedAt) >= 0) {
      continue;
    }
    mergedFriends.push(candidate);
    survivingFriendIds.add(id);
    if (candidate.avatarDriveFileId !== null) {
      referencedDriveIds.add(candidate.avatarDriveFileId);
    }
  }

  const localNotesById = new Map(local.notes.map((note) => [note.id, note]));
  const remoteNotesById = new Map(remote.notes.map((note) => [note.id, note]));
  const allNoteIds = new Set([...localNotesById.keys(), ...remoteNotesById.keys()]);

  const mergedNotes: Note[] = [];
  for (const id of allNoteIds) {
    const localNote = localNotesById.get(id);
    const remoteNote = remoteNotesById.get(id);
    const candidate =
      localNote !== undefined && remoteNote !== undefined
        ? pickWinningNote(localNote, remoteNote)
        : (localNote ?? remoteNote);
    if (candidate === undefined || !survivingFriendIds.has(candidate.friendId)) {
      continue;
    }
    const deleted = tombstonesByKey.get(tombstoneKey('note', id));
    if (deleted !== undefined && compareIsoTimestamps(deleted.deletedAt, candidate.updatedAt) >= 0) {
      continue;
    }
    mergedNotes.push(candidate);
  }

  const orphanedAvatarDriveIds: string[] = [];
  const seenOrphans = new Set<string>();
  for (const friend of [...local.friends, ...remote.friends]) {
    if (
      friend.avatarDriveFileId !== null &&
      !referencedDriveIds.has(friend.avatarDriveFileId) &&
      !seenOrphans.has(friend.avatarDriveFileId)
    ) {
      seenOrphans.add(friend.avatarDriveFileId);
      orphanedAvatarDriveIds.push(friend.avatarDriveFileId);
    }
  }

  const merged: JournalSnapshot = {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    friends: mergedFriends,
    notes: mergedNotes,
    tombstones: Array.from(tombstonesByKey.values()),
  };

  const mergedSerialized = canonicalSerialize(merged);
  return {
    merged,
    localChanged: canonicalSerialize(local) !== mergedSerialized,
    remoteChanged: canonicalSerialize(remote) !== mergedSerialized,
    orphanedAvatarDriveIds,
  };
}
