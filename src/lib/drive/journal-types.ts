/**
 * @fileoverview Shared data types and error classes for Kith's local-first
 * IndexedDB store and Google Drive (`appDataFolder`) JSON sync.
 */

import type { Friend, Note } from '@/lib/types';

/**
 * Current JSON schema version written inside encrypted `journal.json`.
 *
 * v2: avatars are sealed as `KTH2` envelopes bound to their `avatarKey`.
 * v1 builds cannot open `KTH2` and would cache the ciphertext as an image,
 * so the bump makes them stop at `SchemaVersionTooNewError` ("refresh Kith")
 * before downloading any avatar. v1 journals are still read normally.
 */
export const JOURNAL_SCHEMA_VERSION = 2;
/** Constant owner identifier used on local-first single-player records. */
export const LOCAL_OWNER_ID = 'local';

/** Error thrown when `journal.json` was written by a newer Kith schema version. */
export class SchemaVersionTooNewError extends Error {
  readonly remoteVersion: number;

  constructor(remoteVersion: number) {
    super(
      `Your Google Drive journal uses schema v${remoteVersion}, which is newer than this version of Kith. Refresh or update Kith before syncing.`,
    );
    this.name = 'SchemaVersionTooNewError';
    this.remoteVersion = remoteVersion;
  }
}

/** Error thrown when `journal.json` fails JSON or structural validation. */
export class JournalCorruptedError extends Error {
  constructor(message: string = 'Your Google Drive journal.json file appears corrupted.') {
    super(message);
    this.name = 'JournalCorruptedError';
  }
}

/** Friend record persisted in IndexedDB and `journal.json` (without transient blob URLs). */
export interface StoredFriend {
  id: string;
  firstName: string;
  lastNameOrTag: string | null;
  pinnedContext: string;
  avatarKey: string | null;
  avatarDriveFileId: string | null;
  avatarMimeType: string | null;
  createdAt: string;
  updatedAt: string;
  /** Timestamp recorded when restoring a deleted friend (e.g. via backup import). */
  restoredAt?: string | null;
}

/** Local avatar binary cached in IndexedDB for instant offline rendering and Drive upload. */
export interface StoredAvatarRecord {
  key: string;
  blob: Blob;
  mimeType: string;
  driveFileId: string | null;
  dirty: boolean;
  /** Epoch milliseconds when this avatar was staged locally before friend save. */
  stagedAtMs?: number;
}

/** Deletion tombstone retained for 90 days so deletes propagate reliably across devices. */
export interface DeletedTombstone {
  id: string;
  kind: 'friend' | 'note';
  deletedAt: string;
}

/** Orphaned Drive avatar queued for delayed deletion after a 30-day grace window. */
export interface PendingAvatarDelete {
  fileId: string;
  orphanedAt: string;
}

/** Complete portable journal snapshot synced to Drive `appDataFolder` (`journal.json`). */
export interface JournalSnapshot {
  schemaVersion: number;
  friends: StoredFriend[];
  notes: Note[];
  tombstones: DeletedTombstone[];
  /** ISO watermark before which old tombstones were pruned (prevents zombie resurrection). */
  tombstonePrunedBefore?: string | null;
  /** Drive avatar file IDs awaiting delayed deletion cleanup. */
  pendingAvatarDeletes?: PendingAvatarDelete[];
}

/** Local sync metadata persisted in IndexedDB. */
export interface SyncMetaRecord {
  folderId: string | null;
  avatarsFolderId: string | null;
  journalFileId: string | null;
  lastSyncedAt: string | null;
  lastSyncedLocalAt: string | null;
  dirty: boolean;
  localWriteSeq: number;
  lastAccountSub: string | null;
  lastAccountEmail: string | null;
  lastKnownConnected: boolean;
  lastKnownConfigured: boolean;
  tombstonePrunedBefore: string | null;
  pendingAvatarDeletes: PendingAvatarDelete[];
  missingAvatarDriveIds: string[];
}

/** High-level Google Drive sync status displayed in the header. */
export type DriveSyncStatus =
  | 'local'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'reauth-required'
  | 'account-conflict'
  | 'corrupted'
  | 'error';

/** Pending user decision when connecting Drive with existing local data or a switched account. */
export interface AccountConflictInfo {
  newEmail: string;
  newSub: string;
  previousEmail: string | null;
  localFriendCount: number;
  localNoteCount: number;
}

/** Immutable snapshot emitted to React UI subscribers by `DriveSyncManager`. */
export interface SyncStateSnapshot {
  configured: boolean;
  connected: boolean;
  email: string | null;
  sub: string | null;
  status: DriveSyncStatus;
  lastSyncedAt: string | null;
  errorMessage: string | null;
  hasPendingChanges: boolean;
  accountConflict: AccountConflictInfo | null;
  storageWarning: string | null;
}

/** Converts a `StoredFriend` and hydrated `avatarUrl` into the UI `Friend` contract. */
export function toDomainFriend(stored: StoredFriend, avatarUrl: string | null): Friend {
  return {
    id: stored.id,
    userId: LOCAL_OWNER_ID,
    firstName: stored.firstName,
    lastNameOrTag: stored.lastNameOrTag,
    avatarUrl,
    pinnedContext: stored.pinnedContext,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
  };
}
