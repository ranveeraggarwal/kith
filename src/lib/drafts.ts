/**
 * @fileoverview LocalStorage draft persistence helpers for Kith's rich-text
 * note editor. Validates untrusted stored JSON and safely ignores empty or
 * corrupted drafts.
 */

import { isValidIsoDate } from '@/lib/dates';
import { isEmptyNoteHtml } from '@/lib/sanitize';
import type { NoteDraft } from '@/lib/types';

/** Debounce interval in milliseconds for auto-saving note editor drafts. */
export const DRAFT_DEBOUNCE_MS = 300;

/**
 * Resolves the target Storage implementation, falling back to browser
 * `window.localStorage` when available.
 *
 * @param storage Optional injected Storage instance for testing.
 * @returns Usable Storage instance, or null in non-browser environments.
 */
function resolveStorage(storage?: Storage): Storage | null {
  if (storage !== undefined) {
    return storage;
  }
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    return window.localStorage;
  }
  return null;
}

/**
 * Validates that an unknown parsed JSON value conforms to the NoteDraft
 * interface with a valid YYYY-MM-DD calendar date.
 *
 * @param value Untrusted value returned by JSON.parse.
 * @returns True when value is a well-formed NoteDraft.
 */
function isNoteDraft(value: unknown): value is NoteDraft {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!('contentHtml' in value) || typeof value.contentHtml !== 'string') {
    return false;
  }
  if (
    !('noteDate' in value) ||
    typeof value.noteDate !== 'string' ||
    !isValidIsoDate(value.noteDate)
  ) {
    return false;
  }
  if (!('isMeetup' in value) || typeof value.isMeetup !== 'boolean') {
    return false;
  }
  if (
    !('savedAt' in value) ||
    typeof value.savedAt !== 'string' ||
    value.savedAt.length === 0
  ) {
    return false;
  }

  return true;
}

/**
 * Builds the deterministic localStorage key for a friend's new or edited note
 * draft.
 *
 * @param friendId Identifier of the friend being annotated.
 * @param noteId Identifier of an existing note being edited, or null/undefined for a new note.
 * @returns Storage key in the format `kith:draft:${friendId}:${noteId ?? 'new'}`.
 */
export function getDraftStorageKey(
  friendId: string,
  noteId?: string | null,
): string {
  const scope = noteId !== undefined && noteId !== null && noteId.length > 0
    ? noteId
    : 'new';
  return `kith:draft:${friendId}:${scope}`;
}

/**
 * Loads and validates a saved note draft from storage. Returns null when no
 * draft exists, when JSON is corrupted, or when the draft has no visible text.
 *
 * @param friendId Identifier of the friend.
 * @param noteId Optional note identifier when editing an existing note.
 * @param storage Optional Storage override for unit tests.
 * @returns Validated non-empty NoteDraft, or null.
 */
export function loadNoteDraft(
  friendId: string,
  noteId?: string | null,
  storage?: Storage,
): NoteDraft | null {
  const targetStorage = resolveStorage(storage);
  if (targetStorage === null) {
    return null;
  }

  const key = getDraftStorageKey(friendId, noteId);
  let raw: string | null = null;
  try {
    raw = targetStorage.getItem(key);
  } catch {
    return null;
  }

  if (raw === null || raw.length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isNoteDraft(parsed)) {
    return null;
  }

  if (isEmptyNoteHtml(parsed.contentHtml)) {
    return null;
  }

  return parsed;
}

/**
 * Persists a note draft to storage with a fresh `savedAt` timestamp. Clears
 * any existing draft instead if the draft HTML contains no visible text.
 *
 * @param friendId Identifier of the friend.
 * @param noteId Optional note identifier when editing an existing note.
 * @param draft Draft fields without the generated savedAt timestamp.
 * @param storage Optional Storage override for unit tests.
 */
export function saveNoteDraft(
  friendId: string,
  noteId: string | null | undefined,
  draft: Omit<NoteDraft, 'savedAt'>,
  storage?: Storage,
): void {
  const targetStorage = resolveStorage(storage);
  if (targetStorage === null) {
    return;
  }

  if (isEmptyNoteHtml(draft.contentHtml)) {
    clearNoteDraft(friendId, noteId, targetStorage);
    return;
  }

  const key = getDraftStorageKey(friendId, noteId);
  const payload: NoteDraft = {
    contentHtml: draft.contentHtml,
    noteDate: draft.noteDate,
    isMeetup: draft.isMeetup,
    savedAt: new Date().toISOString(),
  };

  try {
    targetStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-browsing write failures cleanly.
  }
}

/**
 * Removes any persisted draft for the specified friend and note scope.
 *
 * @param friendId Identifier of the friend.
 * @param noteId Optional note identifier when editing an existing note.
 * @param storage Optional Storage override for unit tests.
 */
export function clearNoteDraft(
  friendId: string,
  noteId?: string | null,
  storage?: Storage,
): void {
  const targetStorage = resolveStorage(storage);
  if (targetStorage === null) {
    return;
  }

  const key = getDraftStorageKey(friendId, noteId);
  try {
    targetStorage.removeItem(key);
  } catch {
    // Ignore storage access errors cleanly.
  }
}
