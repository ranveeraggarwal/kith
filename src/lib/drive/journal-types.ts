/**
 * @fileoverview Shared data types and strict runtime validators for Kith's
 * local-first IndexedDB store and Google Drive (`appDataFolder`) JSON sync.
 */

import { isValidIsoDate } from '@/lib/dates';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import type { Friend, Note } from '@/lib/types';
import {
  MAX_FRIEND_NAME_LENGTH,
  MAX_FRIEND_TAG_LENGTH,
  MAX_NOTE_HTML_LENGTH,
  MAX_NOTE_TEXT_LENGTH,
  MAX_PINNED_CONTEXT_LENGTH,
} from '@/lib/validation';

/** Current JSON schema version written inside encrypted `journal.json`. */
export const JOURNAL_SCHEMA_VERSION = 1;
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

function isOptionalNullableString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === 'string';
}

function parseStoredFriend(value: unknown, index: number): StoredFriend {
  if (typeof value !== 'object' || value === null) {
    throw new JournalCorruptedError(`Friend entry #${index + 1} is not an object.`);
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' || obj.id.length === 0 ||
    typeof obj.firstName !== 'string' || obj.firstName.trim().length === 0 ||
    !isOptionalNullableString(obj.lastNameOrTag) ||
    typeof obj.pinnedContext !== 'string' ||
    !isOptionalNullableString(obj.avatarKey) ||
    !isOptionalNullableString(obj.avatarDriveFileId) ||
    !isOptionalNullableString(obj.avatarMimeType) ||
    typeof obj.createdAt !== 'string' || obj.createdAt.length === 0 ||
    typeof obj.updatedAt !== 'string' || obj.updatedAt.length === 0
  ) {
    throw new JournalCorruptedError(`Friend entry #${index + 1} has invalid fields.`);
  }
  const firstName = obj.firstName.trim().slice(0, MAX_FRIEND_NAME_LENGTH);
  const rawTag = typeof obj.lastNameOrTag === 'string' ? obj.lastNameOrTag.trim() : null;
  const lastNameOrTag =
    rawTag !== null && rawTag.length > 0 ? rawTag.slice(0, MAX_FRIEND_TAG_LENGTH) : null;
  return {
    id: obj.id,
    firstName,
    lastNameOrTag,
    pinnedContext: obj.pinnedContext.slice(0, MAX_PINNED_CONTEXT_LENGTH),
    avatarKey: obj.avatarKey ?? null,
    avatarDriveFileId: obj.avatarDriveFileId ?? null,
    avatarMimeType: obj.avatarMimeType ?? null,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

function parseStoredNote(value: unknown, index: number): Note {
  if (typeof value !== 'object' || value === null) {
    throw new JournalCorruptedError(`Note entry #${index + 1} is not an object.`);
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' || obj.id.length === 0 ||
    typeof obj.friendId !== 'string' || obj.friendId.length === 0 ||
    typeof obj.contentHtml !== 'string' ||
    typeof obj.noteDate !== 'string' || !isValidIsoDate(obj.noteDate) ||
    typeof obj.isMeetup !== 'boolean' ||
    typeof obj.createdAt !== 'string' || obj.createdAt.length === 0 ||
    typeof obj.updatedAt !== 'string' || obj.updatedAt.length === 0
  ) {
    throw new JournalCorruptedError(`Note entry #${index + 1} has invalid fields.`);
  }
  const boundedHtml = obj.contentHtml.slice(0, MAX_NOTE_HTML_LENGTH);
  const contentHtml = sanitizeNoteHtml(boundedHtml);
  const contentText = htmlToPlainText(contentHtml).slice(0, MAX_NOTE_TEXT_LENGTH);
  return {
    id: obj.id,
    userId: LOCAL_OWNER_ID,
    friendId: obj.friendId,
    contentHtml,
    contentText,
    noteDate: obj.noteDate,
    isMeetup: obj.isMeetup,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

function parseDeletedTombstone(value: unknown, index: number): DeletedTombstone {
  if (typeof value !== 'object' || value === null) {
    throw new JournalCorruptedError(`Tombstone entry #${index + 1} is not an object.`);
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' || obj.id.length === 0 ||
    (obj.kind !== 'friend' && obj.kind !== 'note') ||
    typeof obj.deletedAt !== 'string' || obj.deletedAt.length === 0
  ) {
    throw new JournalCorruptedError(`Tombstone entry #${index + 1} has invalid fields.`);
  }
  return { id: obj.id, kind: obj.kind, deletedAt: obj.deletedAt };
}

function parsePendingAvatarDeletes(raw: unknown): PendingAvatarDelete[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const results: PendingAvatarDelete[] = [];
  for (const item of raw) {
    if (
      typeof item === 'object' &&
      item !== null &&
      'fileId' in item &&
      typeof item.fileId === 'string' &&
      item.fileId.length > 0 &&
      'orphanedAt' in item &&
      typeof item.orphanedAt === 'string' &&
      item.orphanedAt.length > 0
    ) {
      results.push({ fileId: item.fileId, orphanedAt: item.orphanedAt });
    }
  }
  return results;
}

/**
 * Strictly validates and sanitizes an untrusted `journal.json` object downloaded
 * from Google Drive or imported from a local backup file.
 */
export function parseJournalSnapshot(raw: unknown): JournalSnapshot {
  if (typeof raw !== 'object' || raw === null) {
    throw new JournalCorruptedError('Journal file is not a valid JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.schemaVersion !== 'number' || !Number.isInteger(obj.schemaVersion) || obj.schemaVersion < 1) {
    throw new JournalCorruptedError('Journal file is missing a valid schemaVersion.');
  }
  if (obj.schemaVersion > JOURNAL_SCHEMA_VERSION) {
    throw new SchemaVersionTooNewError(obj.schemaVersion);
  }
  if (!Array.isArray(obj.friends) || !Array.isArray(obj.notes)) {
    throw new JournalCorruptedError('Journal file is missing required friends or notes arrays.');
  }
  if (obj.tombstones !== undefined && !Array.isArray(obj.tombstones)) {
    throw new JournalCorruptedError('Journal file has an invalid tombstones field.');
  }

  const friends = obj.friends.map(parseStoredFriend);
  const notes = obj.notes.map(parseStoredNote);
  const tombstones = Array.isArray(obj.tombstones)
    ? obj.tombstones.map(parseDeletedTombstone)
    : [];
  const tombstonePrunedBefore =
    typeof obj.tombstonePrunedBefore === 'string' && obj.tombstonePrunedBefore.length > 0
      ? obj.tombstonePrunedBefore
      : null;
  const pendingAvatarDeletes = parsePendingAvatarDeletes(obj.pendingAvatarDeletes);

  return {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    friends,
    notes,
    tombstones,
    tombstonePrunedBefore,
    pendingAvatarDeletes,
  };
}
