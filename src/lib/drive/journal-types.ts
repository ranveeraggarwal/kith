/**
 * @fileoverview Shared data types and runtime validators for Kith's local-first
 * IndexedDB store and Google Drive (`Kith Journal/`) JSON synchronization.
 */

import { isValidIsoDate } from '@/lib/dates';
import type { Friend, Note } from '@/lib/types';

/** Current JSON schema version written to `Kith Journal/journal.json`. */
export const JOURNAL_SCHEMA_VERSION = 1;
/** Constant owner identifier used on local-first single-player records. */
export const LOCAL_OWNER_ID = 'local';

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
}

/** Local avatar binary cached in IndexedDB for instant offline rendering and Drive upload. */
export interface StoredAvatarRecord {
  key: string;
  blob: Blob;
  mimeType: string;
  driveFileId: string | null;
  dirty: boolean;
}

/** Deletion tombstone retained for 90 days so deletes propagate reliably across devices. */
export interface DeletedTombstone {
  id: string;
  kind: 'friend' | 'note';
  deletedAt: string;
}

/** Complete portable journal snapshot synced to `Kith Journal/journal.json`. */
export interface JournalSnapshot {
  schemaVersion: number;
  friends: StoredFriend[];
  notes: Note[];
  tombstones: DeletedTombstone[];
}

/** Local sync metadata persisted in IndexedDB. */
export interface SyncMetaRecord {
  folderId: string | null;
  avatarsFolderId: string | null;
  journalFileId: string | null;
  lastSyncedAt: string | null;
  dirty: boolean;
}

/** High-level Google Drive sync status displayed in the header. */
export type DriveSyncStatus =
  | 'local'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'reauth-required'
  | 'error';

/** Immutable snapshot emitted to React UI subscribers by `DriveSyncManager`. */
export interface SyncStateSnapshot {
  configured: boolean;
  connected: boolean;
  email: string | null;
  status: DriveSyncStatus;
  lastSyncedAt: string | null;
  errorMessage: string | null;
  hasPendingChanges: boolean;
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

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isStoredFriend(value: unknown): value is StoredFriend {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === 'string' && obj.id.length > 0 &&
    typeof obj.firstName === 'string' && obj.firstName.trim().length > 0 &&
    isNullableString(obj.lastNameOrTag) &&
    typeof obj.pinnedContext === 'string' &&
    isNullableString(obj.avatarKey) &&
    isNullableString(obj.avatarDriveFileId) &&
    isNullableString(obj.avatarMimeType) &&
    typeof obj.createdAt === 'string' && obj.createdAt.length > 0 &&
    typeof obj.updatedAt === 'string' && obj.updatedAt.length > 0
  );
}

function isStoredNote(value: unknown): value is Note {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === 'string' && obj.id.length > 0 &&
    typeof obj.friendId === 'string' && obj.friendId.length > 0 &&
    typeof obj.contentHtml === 'string' &&
    typeof obj.contentText === 'string' &&
    typeof obj.noteDate === 'string' && isValidIsoDate(obj.noteDate) &&
    typeof obj.isMeetup === 'boolean' &&
    typeof obj.createdAt === 'string' && obj.createdAt.length > 0 &&
    typeof obj.updatedAt === 'string' && obj.updatedAt.length > 0
  );
}

function isDeletedTombstone(value: unknown): value is DeletedTombstone {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === 'string' && obj.id.length > 0 &&
    (obj.kind === 'friend' || obj.kind === 'note') &&
    typeof obj.deletedAt === 'string' && obj.deletedAt.length > 0
  );
}

/** Validates an untrusted `journal.json` object downloaded from Google Drive. */
export function parseJournalSnapshot(raw: unknown): JournalSnapshot {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Google Drive journal file is malformed.');
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.schemaVersion !== 'number' ||
    !Array.isArray(obj.friends) ||
    !Array.isArray(obj.notes)
  ) {
    throw new Error('Google Drive journal file is missing required fields.');
  }
  const friends = obj.friends.filter(isStoredFriend);
  const notes = obj.notes.filter(isStoredNote).map((note) => ({
    ...note,
    userId: LOCAL_OWNER_ID,
  }));
  const rawTombstones = Array.isArray(obj.tombstones) ? obj.tombstones : [];
  const tombstones = rawTombstones.filter(isDeletedTombstone);

  return {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    friends,
    notes,
    tombstones,
  };
}
