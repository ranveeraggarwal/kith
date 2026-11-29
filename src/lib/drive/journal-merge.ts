/**
 * @fileoverview Pure deterministic, commutative merge algorithm combining local
 * IndexedDB and remote Google Drive `journal.json` snapshots with monotonic
 * timestamps, watermark-safe 90-day tombstones, and 30-day delayed avatar Trash.
 */

import {
  AVATAR_DELETE_GRACE_MS,
  canonicalSerialize,
  compareIsoTimestamps,
  isDormantDeletedRecord,
  maxIso,
  mergeTombstones,
  pickWinningFriend,
  pickWinningNote,
  reconcilePendingAvatarDeletes,
  TOMBSTONE_RETENTION_MS,
  tombstoneKey,
} from '@/lib/drive/journal-merge-helpers';
import { JOURNAL_SCHEMA_VERSION } from '@/lib/drive/journal-types';
import type { JournalSnapshot, StoredFriend } from '@/lib/drive/journal-types';
import type { Note } from '@/lib/types';

export { AVATAR_DELETE_GRACE_MS, TOMBSTONE_RETENTION_MS };

/** Optional context passed to `mergeJournalSnapshots` for watermark-safe pruning. */
export interface JournalMergeOptions {
  /** Authoritative ISO timestamp (preferably from Google Drive HTTP `Date` header). */
  nowIso?: string;
  /** Last server-anchored timestamp this device synced with the same Drive account. */
  lastSyncedAt?: string | null;
  /** Device-local clock timestamp captured at last sync (compared only against local `updatedAt`). */
  lastSyncedLocalAt?: string | null;
}

/** Result of merging a local journal snapshot with a remote Google Drive snapshot. */
export interface JournalMergeResult {
  merged: JournalSnapshot;
  localChanged: boolean;
  remoteChanged: boolean;
  /** Drive avatar file IDs past the 30-day grace window ready to move to Drive Trash. */
  avatarDriveIdsReadyToTrash: string[];
}

/** Returns a monotonic ISO timestamp strictly after `latestObservedIso` if clocks skew. */
export function nextMonotonicIso(latestObservedIso?: string | null): string {
  const nowMs = Date.now();
  if (latestObservedIso !== null && latestObservedIso !== undefined) {
    const observedMs = Date.parse(latestObservedIso);
    if (Number.isFinite(observedMs) && observedMs >= nowMs) {
      return new Date(observedMs + 1).toISOString();
    }
  }
  return new Date(nowMs).toISOString();
}

/**
 * Deterministically and commutatively merges `local` and `remote` journal
 * snapshots using per-record timestamps, watermark-safe tombstones, and
 * 30-day delayed Drive avatar Trash cleanup.
 */
export function mergeJournalSnapshots(
  local: JournalSnapshot,
  remote: JournalSnapshot,
  nowIsoOrOptions: string | JournalMergeOptions = new Date().toISOString(),
): JournalMergeResult {
  const options: JournalMergeOptions =
    typeof nowIsoOrOptions === 'string' ? { nowIso: nowIsoOrOptions } : nowIsoOrOptions;
  const nowIso = options.nowIso ?? new Date().toISOString();
  const parsedNow = Date.parse(nowIso);
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();
  const lastSyncedAt = options.lastSyncedAt ?? null;
  const lastSyncedLocalAt = options.lastSyncedLocalAt ?? null;
  const remotePrunedBefore = remote.tombstonePrunedBefore ?? null;

  const { byKey: tombstonesByKey, prunedBefore } = mergeTombstones(
    local.tombstones,
    remote.tombstones,
    nowMs,
    maxIso(local.tombstonePrunedBefore, remote.tombstonePrunedBefore),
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
    if (
      localFriend !== undefined &&
      isDormantDeletedRecord(
        remoteFriend !== undefined,
        localFriend.updatedAt,
        lastSyncedAt,
        lastSyncedLocalAt,
        remotePrunedBefore,
      )
    ) {
      continue;
    }
    const candidate =
      localFriend !== undefined && remoteFriend !== undefined
        ? pickWinningFriend(localFriend, remoteFriend)
        : (localFriend ?? remoteFriend);
    if (candidate === undefined) {
      continue;
    }
    // Delete-wins policy for friend tombstones prevents empty-shell resurrection after cascade
    // delete; only an explicit restore (`restoredAt` after the tombstone) brings a friend back.
    const deleted = tombstonesByKey.get(tombstoneKey('friend', id));
    const friendEffectiveOrigin =
      maxIso(candidate.createdAt, candidate.restoredAt) ?? candidate.createdAt;
    if (deleted !== undefined && compareIsoTimestamps(deleted.deletedAt, friendEffectiveOrigin) >= 0) {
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
    if (
      localNote !== undefined &&
      isDormantDeletedRecord(
        remoteNote !== undefined,
        localNote.updatedAt,
        lastSyncedAt,
        lastSyncedLocalAt,
        remotePrunedBefore,
      )
    ) {
      continue;
    }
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

  const { remaining: pendingAvatarDeletes, readyToTrash: avatarDriveIdsReadyToTrash } =
    reconcilePendingAvatarDeletes(local, remote, referencedDriveIds, nowIso, nowMs);

  const merged: JournalSnapshot = {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    friends: mergedFriends,
    notes: mergedNotes,
    tombstones: Array.from(tombstonesByKey.values()),
    tombstonePrunedBefore: prunedBefore,
    pendingAvatarDeletes,
  };

  const mergedSerialized = canonicalSerialize(merged);
  return {
    merged,
    localChanged: canonicalSerialize(local) !== mergedSerialized,
    remoteChanged: canonicalSerialize(remote) !== mergedSerialized,
    avatarDriveIdsReadyToTrash,
  };
}
