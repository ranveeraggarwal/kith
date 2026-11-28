/**
 * @fileoverview Stateful hook managing note-editor draft restoration, debounced
 * persistence (AES-256-GCM encrypted in live Supabase mode), synchronous flush
 * on dismissal, and discard/save cleanup.
 */

'use client';

import { useEffect, useRef, useState } from 'react';

import { getVaultSession } from '@/lib/crypto/vault-session';
import { getRepository } from '@/lib/data/get-repository';
import { getTodayLocalIso } from '@/lib/dates';
import {
  clearNoteDraft,
  DRAFT_DEBOUNCE_MS,
  loadNoteDraft,
  saveNoteDraft,
} from '@/lib/drafts';
import { loadEncryptedNoteDraft, saveEncryptedNoteDraft } from '@/lib/encrypted-drafts';
import { isEmptyNoteHtml, sanitizeNoteHtml } from '@/lib/sanitize';
import type { Note } from '@/lib/types';

const SINGLE_LI_PARAGRAPH_PATTERN = /<li><p>((?:(?!<\/?p>)[\s\S])*?)<\/p><\/li>/g;

/** Current editable note draft fields. */
export interface NoteDraftFields {
  contentHtml: string;
  noteDate: string;
  isMeetup: boolean;
}

/** Return contract for the useNoteDraft hook. */
export interface UseNoteDraftResult {
  fields: NoteDraftFields;
  draftRestored: boolean;
  updateFields: (patch: Partial<NoteDraftFields>) => void;
  getLatestFields: () => NoteDraftFields;
  flushIfDirty: () => void;
  discardDraft: () => void;
  markSavedAndClear: () => void;
}

function getActiveEncryptionContext(): { userId: string; dek: CryptoKey } | null {
  const vault = getVaultSession();
  const snap = vault.getSnapshot();
  if (snap.status !== 'unlocked' || snap.userId === null) {
    return null;
  }
  const active = vault.getActiveDekIfUnlocked(snap.userId);
  if (active === null) {
    return null;
  }
  return { userId: snap.userId, dek: active.dek };
}

/** Normalizes sanitized note HTML for equivalence checks across TipTap serialization. */
export function normalizeComparableNoteHtml(html: string): string {
  return sanitizeNoteHtml(html).replace(SINGLE_LI_PARAGRAPH_PATTERN, '<li>$1</li>');
}

/** Reports whether draft fields match an existing saved note without semantic changes. */
export function matchesInitialNote(
  fields: NoteDraftFields,
  initialNote: Note | null,
): boolean {
  if (initialNote === null) {
    return false;
  }
  return (
    normalizeComparableNoteHtml(fields.contentHtml) ===
      normalizeComparableNoteHtml(initialNote.contentHtml) &&
    fields.noteDate === initialNote.noteDate &&
    fields.isMeetup === initialNote.isMeetup
  );
}

/** Persists a modified draft or clears storage when empty or equal to the initial note. */
export function persistOrClearDraft(
  friendId: string,
  noteId: string | null,
  fields: NoteDraftFields,
  initialNote: Note | null,
  storage?: Storage,
): void {
  if (isEmptyNoteHtml(fields.contentHtml) || matchesInitialNote(fields, initialNote)) {
    clearNoteDraft(friendId, noteId, storage);
    return;
  }
  saveNoteDraft(friendId, noteId, fields, storage);
}

function persistOrClearActiveDraft(
  isPreviewMode: boolean,
  friendId: string,
  noteId: string | null,
  fields: NoteDraftFields,
  initialNote: Note | null,
  writeGenerationRef: { current: number },
): void {
  writeGenerationRef.current += 1;
  const generation = writeGenerationRef.current;
  if (isPreviewMode) {
    persistOrClearDraft(friendId, noteId, fields, initialNote);
    return;
  }
  if (isEmptyNoteHtml(fields.contentHtml) || matchesInitialNote(fields, initialNote)) {
    clearNoteDraft(friendId, noteId);
    return;
  }
  const encryption = getActiveEncryptionContext();
  if (encryption === null) {
    return;
  }
  void saveEncryptedNoteDraft(
    friendId,
    noteId,
    fields,
    encryption.dek,
    encryption.userId,
    undefined,
    () => writeGenerationRef.current === generation,
  );
}

/**
 * Manages localStorage draft recovery, debounced auto-save, and flush-on-close
 * for an active NoteEditorModal session (encrypting drafts in live E2EE mode).
 */
export function useNoteDraft(
  friendId: string,
  initialNote: Note | null,
): UseNoteDraftResult {
  const noteId = initialNote?.id ?? null;
  const isPreviewMode = getRepository().isPreviewMode;

  const [initial] = useState<{ fields: NoteDraftFields; restored: boolean }>(() => {
    if (isPreviewMode) {
      const saved = loadNoteDraft(friendId, noteId);
      if (saved !== null && !matchesInitialNote(saved, initialNote)) {
        return {
          fields: {
            contentHtml: saved.contentHtml,
            noteDate: saved.noteDate,
            isMeetup: saved.isMeetup,
          },
          restored: true,
        };
      }
    }
    return {
      fields: {
        contentHtml: initialNote?.contentHtml ?? '',
        noteDate: initialNote?.noteDate ?? getTodayLocalIso(),
        isMeetup: initialNote?.isMeetup ?? true,
      },
      restored: false,
    };
  });

  const [fields, setFields] = useState<NoteDraftFields>(initial.fields);
  const [draftRestored, setDraftRestored] = useState<boolean>(initial.restored);
  const [isDirty, setIsDirty] = useState<boolean>(false);

  const latestRef = useRef<NoteDraftFields>(initial.fields);
  const isDirtyRef = useRef<boolean>(false);
  const skipFlushRef = useRef<boolean>(false);
  const writeGenerationRef = useRef<number>(0);

  useEffect(() => {
    if (isPreviewMode) {
      return undefined;
    }
    const encryption = getActiveEncryptionContext();
    if (encryption === null) {
      return undefined;
    }
    const { dek, userId } = encryption;
    let active = true;
    async function restoreEncryptedDraft(): Promise<void> {
      const saved = await loadEncryptedNoteDraft(friendId, noteId, dek, userId);
      if (!active || isDirtyRef.current || saved === null || matchesInitialNote(saved, initialNote)) {
        return;
      }
      const restoredFields: NoteDraftFields = {
        contentHtml: saved.contentHtml,
        noteDate: saved.noteDate,
        isMeetup: saved.isMeetup,
      };
      latestRef.current = restoredFields;
      setFields(restoredFields);
      setDraftRestored(true);
    }
    void restoreEncryptedDraft();
    return () => {
      active = false;
    };
  }, [isPreviewMode, friendId, noteId, initialNote]);

  useEffect(() => {
    if (!isDirty) {
      return undefined;
    }
    const timerId = window.setTimeout(() => {
      if (!skipFlushRef.current && isDirtyRef.current) {
        persistOrClearActiveDraft(
          isPreviewMode, friendId, noteId, latestRef.current, initialNote, writeGenerationRef,
        );
        isDirtyRef.current = false;
      }
    }, DRAFT_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [isPreviewMode, isDirty, friendId, noteId, fields, initialNote]);

  useEffect(() => {
    return () => {
      if (!skipFlushRef.current && isDirtyRef.current) {
        persistOrClearActiveDraft(
          isPreviewMode, friendId, noteId, latestRef.current, initialNote, writeGenerationRef,
        );
        isDirtyRef.current = false;
      }
    };
  }, [isPreviewMode, friendId, noteId, initialNote]);

  function updateFields(patch: Partial<NoteDraftFields>): void {
    const next: NoteDraftFields = { ...latestRef.current, ...patch };
    if (
      next.contentHtml === latestRef.current.contentHtml &&
      next.noteDate === latestRef.current.noteDate &&
      next.isMeetup === latestRef.current.isMeetup
    ) {
      return;
    }
    latestRef.current = next;
    setFields(next);
    if (matchesInitialNote(next, initialNote)) {
      writeGenerationRef.current += 1;
      clearNoteDraft(friendId, noteId);
      isDirtyRef.current = false;
      setIsDirty(false);
      return;
    }
    skipFlushRef.current = false;
    isDirtyRef.current = true;
    setIsDirty(true);
  }

  function flushIfDirty(): void {
    if (!skipFlushRef.current && isDirtyRef.current) {
      persistOrClearActiveDraft(
        isPreviewMode, friendId, noteId, latestRef.current, initialNote, writeGenerationRef,
      );
      isDirtyRef.current = false;
    }
  }

  function discardDraft(): void {
    writeGenerationRef.current += 1;
    clearNoteDraft(friendId, noteId);
    const reset: NoteDraftFields = {
      contentHtml: initialNote?.contentHtml ?? '',
      noteDate: initialNote?.noteDate ?? getTodayLocalIso(),
      isMeetup: initialNote?.isMeetup ?? true,
    };
    skipFlushRef.current = true;
    isDirtyRef.current = false;
    latestRef.current = reset;
    setFields(reset);
    setDraftRestored(false);
    setIsDirty(false);
  }

  function markSavedAndClear(): void {
    writeGenerationRef.current += 1;
    skipFlushRef.current = true;
    isDirtyRef.current = false;
    setIsDirty(false);
    setDraftRestored(false);
    clearNoteDraft(friendId, noteId);
  }

  return {
    fields,
    draftRestored,
    updateFields,
    getLatestFields: () => latestRef.current,
    flushIfDirty,
    discardDraft,
    markSavedAndClear,
  };
}
