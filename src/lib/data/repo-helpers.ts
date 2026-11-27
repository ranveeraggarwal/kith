/**
 * @fileoverview Shared validation, normalization, ID generation, avatar storage
 * path, and Postgres row-mapping helpers for Kith data repositories.
 */

import { isValidIsoDate } from '@/lib/dates';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import type { Friend, Note, UpsertFriendInput, UpsertNoteInput } from '@/lib/types';

/** Maximum uploaded avatar blob size matching the Supabase bucket limit (2 MB). */
export const MAX_AVATAR_UPLOAD_BYTES = 2 * 1024 * 1024;

const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const ALLOWED_AVATAR_MIMES: ReadonlySet<string> = new Set(['image/webp', 'image/jpeg', 'image/png']);
const AVATAR_PUBLIC_PREFIX = '/storage/v1/object/public/avatars/';
const AVATAR_FILENAME_PATTERN = /^[a-zA-Z0-9._-]+$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

/** Minimal error shape returned by Supabase query builders. */
export interface RepoErrorLike {
  message: string;
  code?: string;
}

/** Raw Postgres row shape for `public.friends`. */
export interface FriendRow {
  id: string;
  user_id: string;
  first_name: string;
  last_name_or_tag: string | null;
  avatar_url: string | null;
  pinned_context: string;
  created_at: string;
  updated_at: string;
}

/** Raw Postgres row shape for `public.notes`. */
export interface NoteRow {
  id: string;
  user_id: string;
  friend_id: string;
  content_html: string;
  content_text: string;
  note_date: string;
  is_meetup: boolean;
  created_at: string;
  updated_at: string;
}

/** Maps a snake_case Postgres friend row to the domain `Friend` interface. */
export function mapFriendRow(row: FriendRow): Friend {
  return {
    id: row.id,
    userId: row.user_id,
    firstName: row.first_name,
    lastNameOrTag: row.last_name_or_tag,
    avatarUrl: row.avatar_url,
    pinnedContext: row.pinned_context,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Maps a snake_case Postgres note row to the domain `Note` interface. */
export function mapNoteRow(row: NoteRow): Note {
  return {
    id: row.id,
    userId: row.user_id,
    friendId: row.friend_id,
    contentHtml: row.content_html,
    contentText: row.content_text,
    noteDate: row.note_date,
    isMeetup: row.is_meetup,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Throws an `Error` if a repository operation returned an error object. */
export function requireOk(error: RepoErrorLike | null): void {
  if (error !== null) {
    throw new Error(error.message);
  }
}

/** Validates a single-row repository response and returns the unwrapped row. */
export function unwrapRow<T>(data: T | null, error: RepoErrorLike | null, fallback: string): T {
  requireOk(error);
  if (data === null) {
    throw new Error(fallback);
  }
  return data;
}

/** Trims an optional friend tag, returning `null` when blank. */
export function normalizeTag(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Generates a RFC 4122 UUIDv4 string, including on non-HTTPS LAN origins. */
export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `kith-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

/** Checks whether an email address has a valid basic `local@domain.tld` shape. */
export function isValidEmailAddress(email: string): boolean {
  const trimmed = email.trim();
  return trimmed.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(trimmed);
}

/** Normalizes and validates an email address, throwing a friendly Error if invalid. */
export function normalizeValidEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!isValidEmailAddress(normalized)) {
    throw new Error('Please enter a valid email address (for example, name@example.com).');
  }
  return normalized;
}

/** Throws a friendly Error when `noteDate` is not a valid YYYY-MM-DD date. */
export function assertValidNoteDate(noteDate: string): void {
  if (!isValidIsoDate(noteDate)) {
    throw new Error('Please choose a valid note date.');
  }
}

/** Throws a friendly Error when extracted note plain text is empty. */
export function assertNonEmptyNoteContent(contentText: string): void {
  if (contentText.trim().length === 0) {
    throw new Error('Please write something in your note before saving.');
  }
}

/** Validates avatar MIME type and 2 MB size cap, returning canonical MIME type. */
export function assertAllowedAvatarUpload(fileBlob: Blob, mimeType: string): string {
  const lower = mimeType.trim().toLowerCase();
  const normalized = lower === 'image/jpg' ? 'image/jpeg' : lower;
  if (!ALLOWED_AVATAR_MIMES.has(normalized)) {
    throw new Error('Avatars must be a WebP, JPEG, or PNG image.');
  }
  if (fileBlob.size <= 0 || fileBlob.size > MAX_AVATAR_UPLOAD_BYTES) {
    throw new Error('Resized avatar must be smaller than 2 MB.');
  }
  return normalized;
}

/** Maps a validated avatar MIME type to its file extension. */
export function extensionFromAvatarMimeType(mimeType: string): string {
  if (mimeType === 'image/jpeg') {
    return 'jpg';
  }
  if (mimeType === 'image/png') {
    return 'png';
  }
  return 'webp';
}

/** Extracts a caller-scoped Storage path (`{userId}/{file}`) from a Supabase avatar URL. */
export function extractAvatarStoragePath(
  avatarUrl: string | null | undefined, userId: string, expectedOrigin?: string,
): string | null {
  if (typeof avatarUrl !== 'string' || avatarUrl.length === 0 || userId.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(avatarUrl);
    const validScheme = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    const validOrigin = expectedOrigin === undefined || parsed.origin === expectedOrigin;
    if (!validScheme || !validOrigin || !parsed.pathname.startsWith(AVATAR_PUBLIC_PREFIX)) {
      return null;
    }
    const decoded = decodeURIComponent(parsed.pathname.slice(AVATAR_PUBLIC_PREFIX.length));
    const segments = decoded.split('/');
    if (
      segments.length !== 2 || decoded.includes('%') || decoded.includes('\\') ||
      decoded.includes('..') || CONTROL_CHAR_PATTERN.test(decoded)
    ) {
      return null;
    }
    const [folder, fileName] = segments;
    if (folder !== userId || fileName === '.' || fileName === '..' || !AVATAR_FILENAME_PATTERN.test(fileName)) {
      return null;
    }
    return `${folder}/${fileName}`;
  } catch {
    return null;
  }
}

/** Builds a validated snake_case Postgres update patch for `public.friends`. */
export function buildSupabaseFriendPatch(input: Partial<UpsertFriendInput>): Record<string, string | null> {
  const patch: Record<string, string | null> = {};
  if (input.firstName !== undefined) {
    const trimmed = input.firstName.trim();
    if (trimmed.length === 0) {
      throw new Error('First name is required.');
    }
    patch.first_name = trimmed;
  }
  if (input.lastNameOrTag !== undefined) {
    patch.last_name_or_tag = normalizeTag(input.lastNameOrTag);
  }
  if (input.avatarUrl !== undefined) {
    patch.avatar_url = input.avatarUrl;
  }
  if (input.pinnedContext !== undefined) {
    patch.pinned_context = input.pinnedContext;
  }
  return patch;
}

/** Builds a validated, sanitized snake_case Postgres update patch for `public.notes`. */
export function buildSupabaseNotePatch(input: Partial<Omit<UpsertNoteInput, 'friendId'>>): Record<string, string | boolean> {
  const patch: Record<string, string | boolean> = {};
  if (input.contentHtml !== undefined) {
    const sanitizedHtml = sanitizeNoteHtml(input.contentHtml);
    const contentText = htmlToPlainText(sanitizedHtml);
    assertNonEmptyNoteContent(contentText);
    patch.content_html = sanitizedHtml;
    patch.content_text = contentText;
  }
  if (input.noteDate !== undefined) {
    assertValidNoteDate(input.noteDate);
    patch.note_date = input.noteDate;
  }
  if (input.isMeetup !== undefined) {
    patch.is_meetup = input.isMeetup;
  }
  return patch;
}
