/**
 * @fileoverview Bottom-sheet (mobile) and centered modal (desktop) editor for
 * creating or updating rich-text friend notes with synchronous-flush
 * localStorage draft recovery and WCAG dialog focus management.
 */

'use client';

import { X } from 'lucide-react';
import type { FormEvent, KeyboardEvent, ReactElement } from 'react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { BottomSheetHandle } from '@/components/bottom-sheet-handle';
import { RichTextEditor } from '@/components/rich-text-editor';
import { isValidIsoDate } from '@/lib/dates';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import type { Note } from '@/lib/types';
import { useModalDialog } from '@/lib/use-modal-dialog';
import { useNoteDraft } from '@/lib/use-note-draft';
import { assertValidNoteLengths } from '@/lib/validation';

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

function getSubmitLabel(isSaving: boolean, isEditMode: boolean): string {
  if (isSaving) {
    return 'Saving…';
  }
  return isEditMode ? 'Save changes' : 'Save note';
}

function NoteEditorForm(
  props: Omit<NoteEditorModalProps, 'isOpen'> & { initialNote: Note | null },
): ReactElement {
  const { friendId, friendName, initialNote, onClose, onSubmit } = props;
  const isEditMode = initialNote !== null;
  const draft = useNoteDraft(friendId, initialNote);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const isSubmittingRef = useRef<boolean>(false);

  function handleRequestClose(): void {
    if (isSaving || isSubmittingRef.current) {
      return;
    }
    draft.flushIfDirty();
    onClose();
  }

  useModalDialog({
    isOpen: true,
    disabled: isSaving,
    skipInitialFocus: true,
    onClose: handleRequestClose,
    containerRef: sheetRef,
  });

  async function submitNote(): Promise<void> {
    if (isSubmittingRef.current || isSaving) {
      return;
    }
    const latest = draft.getLatestFields();
    const sanitizedHtml = sanitizeNoteHtml(latest.contentHtml);
    const plainText = htmlToPlainText(sanitizedHtml);
    if (plainText.length === 0) {
      setErrorMessage('Write a note before saving.');
      return;
    }
    if (!isValidIsoDate(latest.noteDate)) {
      setErrorMessage('Please choose a valid date.');
      return;
    }
    try {
      assertValidNoteLengths(sanitizedHtml, plainText);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : 'Note is too long to save.');
      return;
    }
    isSubmittingRef.current = true;
    setErrorMessage(null);
    setIsSaving(true);
    try {
      await onSubmit({ contentHtml: sanitizedHtml, noteDate: latest.noteDate, isMeetup: latest.isMeetup });
      draft.markSavedAndClear();
      onClose();
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to save note. Please try again.');
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void submitNote();
  }

  function handleFormKeyDown(event: KeyboardEvent<HTMLFormElement>): void {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void submitNote();
    }
  }

  const modalTitle = isEditMode ? `Edit note for ${friendName}` : `New note for ${friendName}`;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSaving) {
          handleRequestClose();
        }
      }}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        className={`modal-sheet ${styles.sheet}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="note-editor-modal-title"
      >
        <BottomSheetHandle sheetRef={sheetRef} onDismiss={handleRequestClose} disabled={isSaving} />

        <div className={styles.headerRow}>
          <h2 id="note-editor-modal-title" className={`serif-heading ${styles.title}`}>
            {modalTitle}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={handleRequestClose}
            disabled={isSaving}
            aria-label="Close note editor"
          >
            <X size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        {draft.draftRestored ? (
          <div className={styles.draftBanner} role="status">
            <span className={styles.draftText}>Draft restored</span>
            <button
              type="button"
              className={`btn btn-ghost ${styles.discardButton}`}
              onClick={() => {
                draft.discardDraft();
                setErrorMessage(null);
              }}
              disabled={isSaving}
            >
              Discard draft
            </button>
          </div>
        ) : null}

        <form className={styles.form} onSubmit={handleFormSubmit} onKeyDown={handleFormKeyDown} noValidate>
          <div className="field-group">
            <span className="field-label">Note</span>
            <RichTextEditor
              contentHtml={draft.fields.contentHtml}
              onChange={(nextHtml) => { draft.updateFields({ contentHtml: nextHtml }); setErrorMessage(null); }}
              onSubmitShortcut={() => { void submitNote(); }}
              autoFocus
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
                value={draft.fields.noteDate}
                onChange={(event) => { draft.updateFields({ noteDate: event.target.value }); setErrorMessage(null); }}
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
                  checked={draft.fields.isMeetup}
                  aria-describedby="note-meetup-hint"
                  onChange={(event) => draft.updateFields({ isMeetup: event.target.checked })}
                  disabled={isSaving}
                />
                <span>Counts as meetup</span>
              </label>
            </div>
          </div>

          <span id="note-meetup-hint" className="field-hint">
            Leave &ldquo;Counts as meetup&rdquo; off for gift ideas or quick reminders
            so they don&apos;t reset your last-met counter.
          </span>

          {errorMessage !== null ? (
            <p className="field-error" role="alert">{errorMessage}</p>
          ) : null}

          <div className={styles.footerActions}>
            <button type="button" className="btn btn-secondary" onClick={handleRequestClose} disabled={isSaving}>
              Cancel
            </button>
            <button id="note-save-button" type="submit" className="btn btn-primary" disabled={isSaving}>
              {getSubmitLabel(isSaving, isEditMode)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Renders the rich-text note editor modal with date picker, meetup toggle, and draft recovery. */
export function NoteEditorModal(props: NoteEditorModalProps): ReactElement | null {
  if (!props.isOpen || typeof document === 'undefined') {
    return null;
  }
  const initialNote = props.initialNote ?? null;
  return createPortal(
    <NoteEditorForm
      key={`${props.friendId}:${initialNote?.id ?? 'new'}`}
      {...props}
      initialNote={initialNote}
    />,
    document.body,
  );
}
