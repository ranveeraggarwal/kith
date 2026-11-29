/**
 * @fileoverview Pure comparison, tie-breaking, tombstone pruning, and avatar
 * orphan reconciliation helpers for `mergeJournalSnapshots`.
 */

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

/** Compares two ISO-8601 timestamps numerically with lexicographical fallback. */
export function compareIsoTimestamps(left: string, right: string): number {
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

/** Builds a compound map key for a friend or note tombstone. */
export function tombstoneKey(kind: 'friend' | 'note', id: string): string {
  return `${kind}:${id}`;
}

/** Returns the later of two optional ISO timestamps. */
export function maxIso(
  left: string | null | undefined,
  right: string | null | undefined,
): string | null {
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

/** Merges local and remote tombstones and prunes entries older than 90 days. */
export function mergeTombstones(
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
    friend.restoredAt ?? null,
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

/** Deterministically selects the winning friend record across two snapshots. */
export function pickWinningFriend(local: StoredFriend, remote: StoredFriend): StoredFriend {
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

/** Deterministically selects the winning note record across two snapshots. */
export function pickWinningNote(local: Note, remote: Note): Note {
  const cmp = compareIsoTimestamps(local.updatedAt, remote.updatedAt);
  if (cmp !== 0) {
    return cmp > 0 ? local : remote;
  }
  return noteTieBreakerFingerprint(local) >= noteTieBreakerFingerprint(remote) ? local : remote;
}

/** Detects whether a local-only record was deleted remotely before tombstone pruning. */
export function isDormantDeletedRecord(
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

/** Produces a canonical JSON string for snapshot equality comparison. */
export function canonicalSerialize(snapshot: JournalSnapshot): string {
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

/** Reconciles orphaned Drive avatar file IDs against the 30-day grace window. */
export function reconcilePendingAvatarDeletes(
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
