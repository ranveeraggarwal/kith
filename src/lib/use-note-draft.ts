/**
 * @fileoverview Stateful hook managing note-editor draft restoration, debounced
 * persistence, synchronous flush on dismissal, and discard/save cleanup.
 */

'use client';

import { useEffect, useRef, useState } from 'react';

import { getTodayLocalIso } from '@/lib/dates';
import {
  clearNoteDraft,
  DRAFT_DEBOUNCE_MS,
  loadNoteDraft,
  saveNoteDraft,
  subscribeNoteDraftWipe,
} from '@/lib/drafts';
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

/**
 * Manages localStorage draft recovery, debounced auto-save, and synchronous
 * flush-on-close for an active NoteEditorModal session.
 */
export function useNoteDraft(
  friendId: string,
  initialNote: Note | null,
): UseNoteDraftResult {
  const noteId = initialNote?.id ?? null;

  const [initial] = useState<{ fields: NoteDraftFields; restored: boolean }>(() => {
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

  useEffect(() => {
    if (!isDirty) {
      return undefined;
    }
    const timerId = window.setTimeout(() => {
      if (!skipFlushRef.current && isDirtyRef.current) {
        persistOrClearDraft(friendId, noteId, latestRef.current, initialNote);
        isDirtyRef.current = false;
      }
    }, DRAFT_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [isDirty, friendId, noteId, fields, initialNote]);

  useEffect(() => {
    function flushPending(): void {
      if (!skipFlushRef.current && isDirtyRef.current) {
        persistOrClearDraft(friendId, noteId, latestRef.current, initialNote);
        isDirtyRef.current = false;
      }
    }
    function handleVisibilityChange(): void {
      if (document.visibilityState === 'hidden') {
        flushPending();
      }
    }
    const unsubscribeWipe = subscribeNoteDraftWipe(() => {
      skipFlushRef.current = true;
      isDirtyRef.current = false;
      setIsDirty(false);
      setDraftRestored(false);
    });
    window.addEventListener('pagehide', flushPending);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      unsubscribeWipe();
      window.removeEventListener('pagehide', flushPending);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushPending();
    };
  }, [friendId, noteId, initialNote]);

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
      persistOrClearDraft(friendId, noteId, latestRef.current, initialNote);
      isDirtyRef.current = false;
    }
  }

  function discardDraft(): void {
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
