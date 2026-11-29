/**
 * @fileoverview LocalStorage draft persistence helpers for Kith's rich-text
 * note editor. Validates untrusted stored JSON and safely ignores empty,
 * corrupted, or restricted storage environments.
 */

import { getTodayLocalIso, isValidIsoDate } from '@/lib/dates';
import { isEmptyNoteHtml } from '@/lib/sanitize';
import type { NoteDraft } from '@/lib/types';

/** Debounce interval in milliseconds for auto-saving note editor drafts. */
export const DRAFT_DEBOUNCE_MS = 300;

const DRAFT_KEY_PREFIX = 'kith:draft:';

/**
 * Resolves the target Storage implementation, safely catching SecurityError
 * when accessing `window.localStorage` in private or sandboxed contexts.
 */
function resolveStorage(storage?: Storage): Storage | null {
  if (storage !== undefined) {
    return storage;
  }
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Validates that an unknown parsed JSON value conforms to NoteDraft. */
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

/** Removes all keys matching `prefix` from storage without index-shift bugs. */
function removeKeysByPrefix(prefix: string, storage?: Storage): void {
  const targetStorage = resolveStorage(storage);
  if (targetStorage === null) {
    return;
  }

  const keysToRemove: string[] = [];
  try {
    const count = targetStorage.length;
    for (let index = 0; index < count; index += 1) {
      const key = targetStorage.key(index);
      if (key !== null && key.startsWith(prefix)) {
        keysToRemove.push(key);
      }
    }
  } catch {
    return;
  }

  for (const key of keysToRemove) {
    try {
      targetStorage.removeItem(key);
    } catch {
      // Ignore storage access errors cleanly.
    }
  }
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
  return `${DRAFT_KEY_PREFIX}${friendId}:${scope}`;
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

  if (!isNoteDraft(parsed) || isEmptyNoteHtml(parsed.contentHtml)) {
    return null;
  }

  return parsed;
}

/**
 * Persists a note draft to storage with a fresh `savedAt` timestamp. Clears
 * any existing draft instead if the draft HTML contains no visible text, and
 * falls back to today's local ISO date if `noteDate` is temporarily empty.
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
  const safeNoteDate = isValidIsoDate(draft.noteDate)
    ? draft.noteDate
    : getTodayLocalIso();
  const payload: NoteDraft = {
    contentHtml: draft.contentHtml,
    noteDate: safeNoteDate,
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

/**
 * Removes all persisted drafts belonging to a specific friend (new and edited).
 *
 * @param friendId Identifier of the friend whose drafts should be purged.
 * @param storage Optional Storage override for unit tests.
 */
export function clearFriendNoteDrafts(
  friendId: string,
  storage?: Storage,
): void {
  removeKeysByPrefix(`${DRAFT_KEY_PREFIX}${friendId}:`, storage);
}

const draftWipeListeners = new Set<() => void>();

/**
 * Notifies all active `useNoteDraft` subscribers that drafts were wiped
 * (e.g. on disconnect/account switch) so they suppress pending flush writes.
 */
export function notifyNoteDraftsWiped(): void {
  for (const listener of draftWipeListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors during teardown.
    }
  }
}

/**
 * Subscribes to global note draft wipe events and returns an unsubscribe callback.
 *
 * @param listener Callback invoked when all note drafts are wiped.
 * @returns Cleanup function to unsubscribe.
 */
export function subscribeNoteDraftWipe(listener: () => void): () => void {
  draftWipeListeners.add(listener);
  return () => {
    draftWipeListeners.delete(listener);
  };
}

/**
 * Removes all persisted Kith note drafts across every friend (e.g. on sign-out).
 *
 * @param storage Optional Storage override for unit tests.
 */
export function clearAllNoteDrafts(storage?: Storage): void {
  removeKeysByPrefix(DRAFT_KEY_PREFIX, storage);
  notifyNoteDraftsWiped();
}
