/**
 * @fileoverview Pure deterministic, commutative merge algorithm combining local
 * IndexedDB and remote Google Drive `journal.json` snapshots with monotonic
 * timestamps, watermark-safe 90-day tombstones, and 30-day delayed avatar Trash.
 */

import { JOURNAL_SCHEMA_VERSION } from '@/lib/drive/journal-types';
import type {
  DeletedTombstone,
  JournalSnapshot,
  PendingAvatarDelete,
  StoredFriend,
} from '@/lib/drive/journal-types';
import type { Note } from '@/lib/types';

/** Tombstones are retained for 90 days before pruning advances `tombstonePrunedBefore`. */
export const TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
/** Orphaned Drive avatars wait 30 days before being moved to Google Drive Trash. */
export const AVATAR_DELETE_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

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

function tombstoneKey(kind: 'friend' | 'note', id: string): string {
  return `${kind}:${id}`;
}

function maxIso(left: string | null | undefined, right: string | null | undefined): string | null {
  const l = typeof left === 'string' && left.length > 0 ? left : null;
  const r = typeof right === 'string' && right.length > 0 ? right : null;
  if (l === null) {
    return r;
  }
  if (r === null) {
    return l;
  }
  return compareIsoTimestamps(l, r) >= 0 ? l : r;
}

function mergeTombstones(
  local: readonly DeletedTombstone[],
  remote: readonly DeletedTombstone[],
  nowMs: number,
  initialPrunedBefore: string | null,
): { byKey: Map<string, DeletedTombstone>; prunedBefore: string | null } {
  const byKey = new Map<string, DeletedTombstone>();
  for (const item of [...local, ...remote]) {
    const key = tombstoneKey(item.kind, item.id);
    const existing = byKey.get(key);
    if (existing === undefined || compareIsoTimestamps(item.deletedAt, existing.deletedAt) > 0) {
      byKey.set(key, item);
    }
  }
  let prunedBefore = initialPrunedBefore;
  for (const [key, item] of byKey.entries()) {
    const deletedMs = Date.parse(item.deletedAt);
    if (Number.isFinite(deletedMs) && nowMs - deletedMs > TOMBSTONE_RETENTION_MS) {
      byKey.delete(key);
      prunedBefore = maxIso(prunedBefore, item.deletedAt);
    }
  }
  return { byKey, prunedBefore };
}

function friendTieBreakerFingerprint(friend: StoredFriend): string {
  return JSON.stringify([
    friend.firstName,
    friend.lastNameOrTag,
    friend.pinnedContext,
    friend.avatarKey,
    friend.avatarDriveFileId,
    friend.avatarMimeType,
    friend.createdAt,
  ]);
}

function noteTieBreakerFingerprint(note: Note): string {
  return JSON.stringify([
    note.friendId,
    note.contentHtml,
    note.contentText,
    note.noteDate,
    note.isMeetup,
    note.createdAt,
  ]);
}

function pickWinningFriend(local: StoredFriend, remote: StoredFriend): StoredFriend {
  const cmp = compareIsoTimestamps(local.updatedAt, remote.updatedAt);
  let localWins: boolean;
  if (cmp !== 0) {
    localWins = cmp > 0;
  } else {
    localWins = friendTieBreakerFingerprint(local) >= friendTieBreakerFingerprint(remote);
  }
  const winner = localWins ? local : remote;
  const loser = localWins ? remote : local;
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
  const cmp = compareIsoTimestamps(local.updatedAt, remote.updatedAt);
  if (cmp !== 0) {
    return cmp > 0 ? local : remote;
  }
  return noteTieBreakerFingerprint(local) >= noteTieBreakerFingerprint(remote) ? local : remote;
}

function isDormantDeletedRecord(
  existsOnRemote: boolean,
  recordUpdatedAt: string,
  lastSyncedServerAt: string | null,
  lastSyncedLocalAt: string | null,
  remotePrunedBefore: string | null,
): boolean {
  if (existsOnRemote || lastSyncedServerAt === null || remotePrunedBefore === null) {
    return false;
  }
  // Server clock vs server clock: did this device miss pruned tombstones?
  if (compareIsoTimestamps(lastSyncedServerAt, remotePrunedBefore) >= 0) {
    return false;
  }
  // Device clock vs device clock: was this record untouched locally since last sync?
  const localBaseline = lastSyncedLocalAt ?? lastSyncedServerAt;
  return compareIsoTimestamps(recordUpdatedAt, localBaseline) <= 0;
}

function canonicalSerialize(snapshot: JournalSnapshot): string {
  const sortedFriends = [...snapshot.friends].sort((a, b) => a.id.localeCompare(b.id));
  const sortedNotes = [...snapshot.notes].sort((a, b) => a.id.localeCompare(b.id));
  const sortedTombstones = [...snapshot.tombstones].sort((a, b) =>
    tombstoneKey(a.kind, a.id).localeCompare(tombstoneKey(b.kind, b.id)),
  );
  const sortedPendingDeletes = [...(snapshot.pendingAvatarDeletes ?? [])].sort((a, b) =>
    a.fileId.localeCompare(b.fileId),
  );
  return JSON.stringify({
    schemaVersion: snapshot.schemaVersion,
    friends: sortedFriends,
    notes: sortedNotes,
    tombstones: sortedTombstones,
    tombstonePrunedBefore: snapshot.tombstonePrunedBefore ?? null,
    pendingAvatarDeletes: sortedPendingDeletes,
  });
}

function reconcilePendingAvatarDeletes(
  local: JournalSnapshot,
  remote: JournalSnapshot,
  referencedDriveIds: ReadonlySet<string>,
  nowIso: string,
  nowMs: number,
): { remaining: PendingAvatarDelete[]; readyToTrash: string[] } {
  const byFileId = new Map<string, PendingAvatarDelete>();
  for (const item of [...(local.pendingAvatarDeletes ?? []), ...(remote.pendingAvatarDeletes ?? [])]) {
    if (referencedDriveIds.has(item.fileId)) {
      continue;
    }
    const existing = byFileId.get(item.fileId);
    if (existing === undefined || compareIsoTimestamps(item.orphanedAt, existing.orphanedAt) < 0) {
      byFileId.set(item.fileId, item);
    }
  }
  for (const friend of [...local.friends, ...remote.friends]) {
    if (
      friend.avatarDriveFileId !== null &&
      !referencedDriveIds.has(friend.avatarDriveFileId) &&
      !byFileId.has(friend.avatarDriveFileId)
    ) {
      byFileId.set(friend.avatarDriveFileId, {
        fileId: friend.avatarDriveFileId,
        orphanedAt: nowIso,
      });
    }
  }

  const remaining: PendingAvatarDelete[] = [];
  const readyToTrash: string[] = [];
  for (const item of byFileId.values()) {
    const orphanedMs = Date.parse(item.orphanedAt);
    if (Number.isFinite(orphanedMs) && nowMs - orphanedMs >= AVATAR_DELETE_GRACE_MS) {
      readyToTrash.push(item.fileId);
    } else {
      remaining.push(item);
    }
  }
  return { remaining, readyToTrash };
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
    // Delete-wins policy for friend tombstones prevents empty-shell resurrection after cascade delete.
    const deleted = tombstonesByKey.get(tombstoneKey('friend', id));
    if (deleted !== undefined && compareIsoTimestamps(deleted.deletedAt, candidate.createdAt) >= 0) {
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
