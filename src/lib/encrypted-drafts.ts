/**
 * @fileoverview AES-256-GCM encrypted localStorage note draft helpers used in
 * live Supabase E2EE mode so unsaved note text never touches browser storage
 * in plaintext.
 */

import {
  buildDraftAad,
  decryptJsonPayload,
  encryptJsonPayload,
} from '@/lib/crypto/payload-crypto';
import { getTodayLocalIso, isValidIsoDate } from '@/lib/dates';
import { clearNoteDraft, getDraftStorageKey } from '@/lib/drafts';
import { isEmptyNoteHtml } from '@/lib/sanitize';
import type { NoteDraft } from '@/lib/types';

interface StoredEncryptedDraft {
  encrypted: true;
  payload: string;
}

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

function getDraftScope(noteId?: string | null): string {
  return noteId !== undefined && noteId !== null && noteId.length > 0 ? noteId : 'new';
}

function isStoredEncryptedDraft(value: unknown): value is StoredEncryptedDraft {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return (
    'encrypted' in value && value.encrypted === true &&
    'payload' in value && typeof value.payload === 'string' && value.payload.length > 0
  );
}

function isValidNoteDraft(value: unknown): value is NoteDraft {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.contentHtml === 'string' &&
    typeof obj.noteDate === 'string' &&
    isValidIsoDate(obj.noteDate) &&
    typeof obj.isMeetup === 'boolean' &&
    typeof obj.savedAt === 'string' &&
    obj.savedAt.length > 0
  );
}

/**
 * Encrypts and persists a note draft in `localStorage` using the active vault
 * DEK. Clears the draft instead when the HTML contains no visible text.
 */
export async function saveEncryptedNoteDraft(
  friendId: string,
  noteId: string | null | undefined,
  draft: Omit<NoteDraft, 'savedAt'>,
  dek: CryptoKey,
  userId: string,
  storage?: Storage,
  shouldCommit?: () => boolean,
): Promise<void> {
  const targetStorage = resolveStorage(storage);
  if (targetStorage === null) {
    return;
  }
  if (isEmptyNoteHtml(draft.contentHtml)) {
    clearNoteDraft(friendId, noteId, targetStorage);
    return;
  }
  const key = getDraftStorageKey(friendId, noteId);
  const safeNoteDate = isValidIsoDate(draft.noteDate) ? draft.noteDate : getTodayLocalIso();
  const payload: NoteDraft = {
    contentHtml: draft.contentHtml,
    noteDate: safeNoteDate,
    isMeetup: draft.isMeetup,
    savedAt: new Date().toISOString(),
  };
  try {
    const encryptedPayload = await encryptJsonPayload(
      dek,
      payload,
      buildDraftAad(userId, friendId, getDraftScope(noteId)),
    );
    if (shouldCommit !== undefined && !shouldCommit()) {
      return;
    }
    const wrapped: StoredEncryptedDraft = { encrypted: true, payload: encryptedPayload };
    targetStorage.setItem(key, JSON.stringify(wrapped));
  } catch {
    // Ignore storage quota or encryption failures cleanly without leaking plaintext.
  }
}

/**
 * Loads and decrypts an encrypted note draft from `localStorage`. Returns
 * `null` if missing, plaintext, corrupted, or encrypted with a different key.
 */
export async function loadEncryptedNoteDraft(
  friendId: string,
  noteId: string | null | undefined,
  dek: CryptoKey,
  userId: string,
  storage?: Storage,
): Promise<NoteDraft | null> {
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
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isStoredEncryptedDraft(parsed)) {
      return null;
    }
    const decrypted = await decryptJsonPayload(
      dek,
      parsed.payload,
      buildDraftAad(userId, friendId, getDraftScope(noteId)),
    );
    if (!isValidNoteDraft(decrypted) || isEmptyNoteHtml(decrypted.contentHtml)) {
      return null;
    }
    return decrypted;
  } catch {
    return null;
  }
}
