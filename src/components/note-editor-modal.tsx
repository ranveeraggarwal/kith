/**
 * @fileoverview Bottom-sheet (mobile) and centered modal (desktop) editor for
 * creating or updating rich-text friend notes with debounced localStorage
 * draft recovery.
 */

'use client';

import { X } from 'lucide-react';
import { type FormEvent, type ReactElement, useEffect, useState } from 'react';

import { RichTextEditor } from '@/components/rich-text-editor';
import { getTodayLocalIso, isValidIsoDate } from '@/lib/dates';
import {
  clearNoteDraft,
  DRAFT_DEBOUNCE_MS,
  loadNoteDraft,
  saveNoteDraft,
} from '@/lib/drafts';
import { isEmptyNoteHtml, sanitizeNoteHtml } from '@/lib/sanitize';
import type { Note } from '@/lib/types';

import styles from './note-editor-modal.module.css';

/** Validated note payload emitted when the user submits NoteEditorModal. */
export interface NoteEditorSubmitPayload {
  contentHtml: string;
  noteDate: string;
  isMeetup: boolean;
}

/** Props for the NoteEditorModal component. */
export interface NoteEditorModalProps {
  isOpen: boolean;
  friendId: string;
  friendName: string;
  initialNote?: Note | null;
  onClose: () => void;
  onSubmit: (payload: NoteEditorSubmitPayload) => Promise<void>;
}

/** Resolves the primary submit button text based on modal mode and state. */
function getSubmitLabel(isSaving: boolean, isEditMode: boolean): string {
  if (isSaving) {
    return 'Saving…';
  }
  if (isEditMode) {
    return 'Save changes';
  }
  return 'Save note';
}

/**
 * Renders the rich-text note editor modal with date picker, meetup toggle, and
 * automatic localStorage draft persistence.
 */
export function NoteEditorModal({
  isOpen,
  friendId,
  friendName,
  initialNote = null,
  onClose,
  onSubmit,
}: NoteEditorModalProps): ReactElement | null {
  const noteId = initialNote?.id ?? null;
  const isEditMode = initialNote !== null;

  const [contentHtml, setContentHtml] = useState<string>('');
  const [noteDate, setNoteDate] = useState<string>(getTodayLocalIso());
  const [isMeetup, setIsMeetup] = useState<boolean>(true);
  const [draftRestored, setDraftRestored] = useState<boolean>(false);
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const savedDraft = loadNoteDraft(friendId, noteId);
    if (savedDraft !== null) {
      setContentHtml(savedDraft.contentHtml);
      setNoteDate(savedDraft.noteDate);
      setIsMeetup(savedDraft.isMeetup);
      setDraftRestored(true);
    } else {
      setContentHtml(initialNote?.contentHtml ?? '');
      setNoteDate(initialNote?.noteDate ?? getTodayLocalIso());
      setIsMeetup(initialNote?.isMeetup ?? true);
      setDraftRestored(false);
    }

    setIsDirty(false);
    setIsSaving(false);
    setErrorMessage(null);
  }, [isOpen, friendId, noteId, initialNote]);

  useEffect(() => {
    if (!isOpen || !isDirty) {
      return undefined;
    }

    const timerId = window.setTimeout(() => {
      if (isEmptyNoteHtml(contentHtml)) {
        clearNoteDraft(friendId, noteId);
        return;
      }
      const draftDate = isValidIsoDate(noteDate) ? noteDate : getTodayLocalIso();
      saveNoteDraft(friendId, noteId, { contentHtml, noteDate: draftDate, isMeetup });
    }, DRAFT_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [isOpen, isDirty, friendId, noteId, contentHtml, noteDate, isMeetup]);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !isSaving) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) {
    return null;
  }

  const handleDiscardDraft = (): void => {
    clearNoteDraft(friendId, noteId);
    setContentHtml(initialNote?.contentHtml ?? '');
    setNoteDate(initialNote?.noteDate ?? getTodayLocalIso());
    setIsMeetup(initialNote?.isMeetup ?? true);
    setDraftRestored(false);
    setIsDirty(false);
    setErrorMessage(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (isEmptyNoteHtml(contentHtml)) {
      setErrorMessage('Write a note before saving.');
      return;
    }
    if (!isValidIsoDate(noteDate)) {
      setErrorMessage('Please choose a valid date.');
      return;
    }

    setErrorMessage(null);
    setIsSaving(true);
    try {
      await onSubmit({
        contentHtml: sanitizeNoteHtml(contentHtml),
        noteDate,
        isMeetup,
      });
      setIsDirty(false);
      clearNoteDraft(friendId, noteId);
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Failed to save note. Please try again.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const modalTitle = isEditMode
    ? `Edit note for ${friendName}`
    : `New note for ${friendName}`;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSaving) {
          onClose();
        }
      }}
    >
      <div
        className={`modal-sheet ${styles.sheet}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="note-editor-modal-title"
      >
        <div className={styles.headerRow}>
          <h2 id="note-editor-modal-title" className={`serif-heading ${styles.title}`}>
            {modalTitle}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close note editor"
          >
            <X size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        {draftRestored ? (
          <div className={styles.draftBanner} role="status">
            <span className={styles.draftText}>Draft restored</span>
            <button
              type="button"
              className={`btn btn-ghost ${styles.discardButton}`}
              onClick={handleDiscardDraft}
              disabled={isSaving}
            >
              Discard draft
            </button>
          </div>
        ) : null}

        <form className={styles.form} onSubmit={handleSubmit} noValidate>
          <div className="field-group">
            <span className="field-label">Note</span>
            <RichTextEditor
              contentHtml={contentHtml}
              onChange={(nextHtml) => {
                setContentHtml(nextHtml);
                setIsDirty(true);
              }}
              disabled={isSaving}
              ariaLabel={`Note about ${friendName}`}
            />
          </div>

          <div className={styles.metaGrid}>
            <div className="field-group">
              <label htmlFor="note-date-input" className="field-label">
                Date
              </label>
              <input
                id="note-date-input"
                type="date"
                className="text-input"
                value={noteDate}
                onChange={(event) => {
                  setNoteDate(event.target.value);
                  setIsDirty(true);
                }}
                disabled={isSaving}
                required
              />
            </div>

            <div className={styles.meetupCard}>
              <label htmlFor="note-is-meetup-toggle" className={styles.meetupLabel}>
                <input
                  id="note-is-meetup-toggle"
                  type="checkbox"
                  className={styles.meetupCheckbox}
                  checked={isMeetup}
                  onChange={(event) => {
                    setIsMeetup(event.target.checked);
                    setIsDirty(true);
                  }}
                  disabled={isSaving}
                />
                <span>Counts as meetup</span>
              </label>
            </div>
          </div>

          <span className="field-hint">
            Leave &ldquo;Counts as meetup&rdquo; off for gift ideas or quick
            reminders so they don&apos;t reset your last-met counter.
          </span>

          {errorMessage !== null ? (
            <p className="field-error" role="alert">
              {errorMessage}
            </p>
          ) : null}

          <div className={styles.footerActions}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={isSaving}
            >
              Cancel
            </button>
            <button
              id="note-save-button"
              type="submit"
              className="btn btn-primary"
              disabled={isSaving}
            >
              {getSubmitLabel(isSaving, isEditMode)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
