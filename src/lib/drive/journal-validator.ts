/**
 * @fileoverview Strict runtime validators and size-bound checks for untrusted
 * `JournalSnapshot` payloads loaded from Google Drive or portable JSON backups.
 */

import { isValidIsoDate } from '@/lib/dates';
import {
  JOURNAL_SCHEMA_VERSION,
  JournalCorruptedError,
  LOCAL_OWNER_ID,
  SchemaVersionTooNewError,
} from '@/lib/drive/journal-types';
import type {
  DeletedTombstone,
  JournalSnapshot,
  PendingAvatarDelete,
  StoredFriend,
} from '@/lib/drive/journal-types';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import type { Note } from '@/lib/types';
import {
  MAX_FRIEND_NAME_LENGTH,
  MAX_FRIEND_TAG_LENGTH,
  MAX_NOTE_HTML_LENGTH,
  MAX_NOTE_TEXT_LENGTH,
  MAX_PINNED_CONTEXT_LENGTH,
} from '@/lib/validation';

/** Maximum number of friends accepted in a single journal snapshot. */
export const MAX_SNAPSHOT_FRIENDS = 5_000;
/** Maximum number of notes accepted in a single journal snapshot. */
export const MAX_SNAPSHOT_NOTES = 50_000;
/** Maximum number of tombstones accepted in a single journal snapshot. */
export const MAX_SNAPSHOT_TOMBSTONES = 50_000;
/** Maximum number of pending avatar delete entries accepted in a snapshot. */
export const MAX_SNAPSHOT_PENDING_AVATAR_DELETES = 10_000;
/** Maximum string length for identifiers and Drive file IDs. */
const MAX_ID_LENGTH = 256;

const ISO_8601_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_8601_TIMESTAMP_PATTERN.test(value)) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

function isNonEmptyBoundedString(value: unknown, maxLen: number = MAX_ID_LENGTH): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLen;
}

function isOptionalNullableBoundedString(
  value: unknown,
  maxLen: number = MAX_ID_LENGTH,
): value is string | null | undefined {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.length <= maxLen)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseStoredFriend(value: unknown, index: number): StoredFriend {
  if (!isRecord(value)) {
    throw new JournalCorruptedError(`Friend entry #${index + 1} is not an object.`);
  }
  if (
    !isNonEmptyBoundedString(value.id) ||
    typeof value.firstName !== 'string' ||
    value.firstName.trim().length === 0 ||
    !isOptionalNullableBoundedString(value.lastNameOrTag, MAX_FRIEND_TAG_LENGTH * 2) ||
    typeof value.pinnedContext !== 'string' ||
    !isOptionalNullableBoundedString(value.avatarKey) ||
    !isOptionalNullableBoundedString(value.avatarDriveFileId) ||
    !isOptionalNullableBoundedString(value.avatarMimeType, 128) ||
    !isValidIsoTimestamp(value.createdAt) ||
    !isValidIsoTimestamp(value.updatedAt) ||
    (value.restoredAt !== undefined &&
      value.restoredAt !== null &&
      !isValidIsoTimestamp(value.restoredAt))
  ) {
    throw new JournalCorruptedError(`Friend entry #${index + 1} has invalid fields.`);
  }
  const firstName = value.firstName.trim().slice(0, MAX_FRIEND_NAME_LENGTH);
  const rawTag = typeof value.lastNameOrTag === 'string' ? value.lastNameOrTag.trim() : null;
  const lastNameOrTag =
    rawTag !== null && rawTag.length > 0 ? rawTag.slice(0, MAX_FRIEND_TAG_LENGTH) : null;
  return {
    id: value.id,
    firstName,
    lastNameOrTag,
    pinnedContext: value.pinnedContext.slice(0, MAX_PINNED_CONTEXT_LENGTH),
    avatarKey: value.avatarKey ?? null,
    avatarDriveFileId: value.avatarDriveFileId ?? null,
    avatarMimeType: value.avatarMimeType ?? null,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(typeof value.restoredAt === 'string' ? { restoredAt: value.restoredAt } : {}),
  };
}

function parseStoredNote(value: unknown, index: number): Note {
  if (!isRecord(value)) {
    throw new JournalCorruptedError(`Note entry #${index + 1} is not an object.`);
  }
  if (
    !isNonEmptyBoundedString(value.id) ||
    !isNonEmptyBoundedString(value.friendId) ||
    typeof value.contentHtml !== 'string' ||
    typeof value.noteDate !== 'string' ||
    !isValidIsoDate(value.noteDate) ||
    typeof value.isMeetup !== 'boolean' ||
    !isValidIsoTimestamp(value.createdAt) ||
    !isValidIsoTimestamp(value.updatedAt)
  ) {
    throw new JournalCorruptedError(`Note entry #${index + 1} has invalid fields.`);
  }
  const boundedHtml = value.contentHtml.slice(0, MAX_NOTE_HTML_LENGTH);
  const contentHtml = sanitizeNoteHtml(boundedHtml);
  const contentText = htmlToPlainText(contentHtml).slice(0, MAX_NOTE_TEXT_LENGTH);
  return {
    id: value.id,
    userId: LOCAL_OWNER_ID,
    friendId: value.friendId,
    contentHtml,
    contentText,
    noteDate: value.noteDate,
    isMeetup: value.isMeetup,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

function parseDeletedTombstone(value: unknown, index: number): DeletedTombstone {
  if (!isRecord(value)) {
    throw new JournalCorruptedError(`Tombstone entry #${index + 1} is not an object.`);
  }
  if (
    !isNonEmptyBoundedString(value.id) ||
    (value.kind !== 'friend' && value.kind !== 'note') ||
    !isValidIsoTimestamp(value.deletedAt)
  ) {
    throw new JournalCorruptedError(`Tombstone entry #${index + 1} has invalid fields.`);
  }
  return { id: value.id, kind: value.kind, deletedAt: value.deletedAt };
}

function parsePendingAvatarDeletes(raw: unknown): PendingAvatarDelete[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  if (raw.length > MAX_SNAPSHOT_PENDING_AVATAR_DELETES) {
    throw new JournalCorruptedError('Journal file exceeds pendingAvatarDeletes limit.');
  }
  const results: PendingAvatarDelete[] = [];
  for (const item of raw) {
    if (
      isRecord(item) &&
      isNonEmptyBoundedString(item.fileId) &&
      isValidIsoTimestamp(item.orphanedAt)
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
  if (!isRecord(raw)) {
    throw new JournalCorruptedError('Journal file is not a valid JSON object.');
  }
  if (
    typeof raw.schemaVersion !== 'number' ||
    !Number.isInteger(raw.schemaVersion) ||
    raw.schemaVersion < 1
  ) {
    throw new JournalCorruptedError('Journal file is missing a valid schemaVersion.');
  }
  if (raw.schemaVersion > JOURNAL_SCHEMA_VERSION) {
    throw new SchemaVersionTooNewError(raw.schemaVersion);
  }
  if (!Array.isArray(raw.friends) || !Array.isArray(raw.notes)) {
    throw new JournalCorruptedError('Journal file is missing required friends or notes arrays.');
  }
  if (raw.tombstones !== undefined && !Array.isArray(raw.tombstones)) {
    throw new JournalCorruptedError('Journal file has an invalid tombstones field.');
  }
  if (
    raw.friends.length > MAX_SNAPSHOT_FRIENDS ||
    raw.notes.length > MAX_SNAPSHOT_NOTES ||
    (Array.isArray(raw.tombstones) && raw.tombstones.length > MAX_SNAPSHOT_TOMBSTONES)
  ) {
    throw new JournalCorruptedError('Journal file exceeds maximum supported record count.');
  }

  const friends = raw.friends.map(parseStoredFriend);
  const notes = raw.notes.map(parseStoredNote);
  const tombstones = Array.isArray(raw.tombstones)
    ? raw.tombstones.map(parseDeletedTombstone)
    : [];
  const tombstonePrunedBefore = isValidIsoTimestamp(raw.tombstonePrunedBefore)
    ? raw.tombstonePrunedBefore
    : null;
  const pendingAvatarDeletes = parsePendingAvatarDeletes(raw.pendingAvatarDeletes);

  return {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    friends,
    notes,
    tombstones,
    tombstonePrunedBefore,
    pendingAvatarDeletes,
  };
}
