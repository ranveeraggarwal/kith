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
} from '@/lib/drafts';
import { isEmptyNoteHtml } from '@/lib/sanitize';
import type { Note } from '@/lib/types';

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

function matchesInitialNote(
  fields: NoteDraftFields,
  initialNote: Note | null,
): boolean {
  if (initialNote === null) {
    return false;
  }
  return (
    fields.contentHtml === initialNote.contentHtml &&
    fields.noteDate === initialNote.noteDate &&
    fields.isMeetup === initialNote.isMeetup
  );
}

function persistOrClearDraft(
  friendId: string,
  noteId: string | null,
  fields: NoteDraftFields,
  initialNote: Note | null,
): void {
  if (isEmptyNoteHtml(fields.contentHtml) || matchesInitialNote(fields, initialNote)) {
    clearNoteDraft(friendId, noteId);
    return;
  }
  saveNoteDraft(friendId, noteId, fields);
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
    if (saved !== null) {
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
    return () => {
      if (!skipFlushRef.current && isDirtyRef.current) {
        persistOrClearDraft(friendId, noteId, latestRef.current, initialNote);
        isDirtyRef.current = false;
      }
    };
  }, [friendId, noteId, initialNote]);

  function updateFields(patch: Partial<NoteDraftFields>): void {
    skipFlushRef.current = false;
    const next: NoteDraftFields = { ...latestRef.current, ...patch };
    latestRef.current = next;
    isDirtyRef.current = true;
    setFields(next);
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
