/**
 * @fileoverview Shared validation, normalization, ID generation, avatar upload
 * guard, and note sanitization helpers for Kith's local-first data repository.
 */

import { isValidIsoDate } from '@/lib/dates';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import { assertValidNoteLengths } from '@/lib/validation';

/** Maximum uploaded avatar blob size (2 MB). */
export const MAX_AVATAR_UPLOAD_BYTES = 2 * 1024 * 1024;

const ALLOWED_AVATAR_MIMES: ReadonlySet<string> = new Set(['image/webp', 'image/jpeg', 'image/png']);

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

/** Sanitizes note HTML, extracts plain text, and enforces non-empty and length bounds. */
export function prepareSanitizedNoteContent(rawHtml: string): { contentHtml: string; contentText: string } {
  const contentHtml = sanitizeNoteHtml(rawHtml);
  const contentText = htmlToPlainText(contentHtml);
  assertNonEmptyNoteContent(contentText);
  assertValidNoteLengths(contentHtml, contentText);
  return { contentHtml, contentText };
}
