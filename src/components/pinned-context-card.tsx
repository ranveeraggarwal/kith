/**
 * @fileoverview Inline-editable card displaying evergreen context about a
 * friend (partner, workplace, kids, dietary notes, gift ideas) above their
 * chronological note timeline.
 */

'use client';

import { Pencil, Pin, Plus } from 'lucide-react';
import type { FormEvent, KeyboardEvent, ReactElement } from 'react';
import { useRef, useState } from 'react';

import { PRIVACY_READONLY_HINT, scrambleText } from '@/lib/privacy-scramble';
import { MAX_PINNED_CONTEXT_LENGTH, validatePinnedContext } from '@/lib/validation';

import styles from './pinned-context-card.module.css';

/** Props for the PinnedContextCard component. */
export interface PinnedContextCardProps {
  pinnedContext: string;
  isPrivacyMode?: boolean;
  onSave: (nextPinnedContext: string) => Promise<void>;
}

/**
 * Renders the friend's pinned context with inline persistence.
 */
export function PinnedContextCard({
  pinnedContext,
  isPrivacyMode = false,
  onSave,
}: PinnedContextCardProps): ReactElement {
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [draftText, setDraftText] = useState<string>(pinnedContext);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isSubmittingRef = useRef<boolean>(false);

  const handleStartEdit = (): void => {
    if (isPrivacyMode) {
      return;
    }
    setDraftText(pinnedContext);
    setErrorMessage(null);
    setIsEditing(true);
  };

  const handleCancelEdit = (): void => {
    if (isSaving || isSubmittingRef.current) {
      return;
    }
    setDraftText(pinnedContext);
    setErrorMessage(null);
    setIsEditing(false);
  };

  const saveDraftContext = async (): Promise<void> => {
    if (isPrivacyMode || isSubmittingRef.current || isSaving) {
      return;
    }
    let validatedContext: string;
    try {
      validatedContext = validatePinnedContext(draftText);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Pinned context is too long.',
      );
      return;
    }
    isSubmittingRef.current = true;
    setErrorMessage(null);
    setIsSaving(true);

    try {
      await onSave(validatedContext);
      setIsEditing(false);
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : 'Could not save pinned context. Please try again.';
      setErrorMessage(message);
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Escape' && !isSaving) {
      event.preventDefault();
      handleCancelEdit();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void saveDraftContext();
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void saveDraftContext();
  };

  const handleBodyClick = (): void => {
    if (isPrivacyMode) {
      return;
    }
    const selection = window.getSelection();
    if (selection !== null && selection.toString().length > 0) {
      return;
    }
    handleStartEdit();
  };

  if (isEditing && !isPrivacyMode) {
    return (
      <section
        id="pinned-context-card"
        className={`journal-card ${styles.card}`}
        aria-label="Pinned context"
      >
        <form className={styles.form} onSubmit={handleSubmit}>
          <div className="field-group">
            <label htmlFor="pinned-context-textarea" className="field-label">
              Pinned context
            </label>
            <textarea
              id="pinned-context-textarea"
              className="text-area"
              rows={3}
              maxLength={MAX_PINNED_CONTEXT_LENGTH}
              placeholder="Partner, workplace, kids, dietary notes, gift ideas…"
              value={draftText}
              onChange={(event) => {
                setDraftText(event.target.value);
                if (errorMessage !== null) {
                  setErrorMessage(null);
                }
              }}
              onKeyDown={handleKeyDown}
              disabled={isSaving}
              autoFocus
            />
          </div>

          {errorMessage !== null ? (
            <p className="field-error" role="alert">
              {errorMessage}
            </p>
          ) : null}

          <div className={styles.formActions}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCancelEdit}
              disabled={isSaving}
            >
              Cancel
            </button>
            <button
              id="save-pinned-context-button"
              type="submit"
              className="btn btn-primary"
              disabled={isSaving}
            >
              {isSaving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </section>
    );
  }

  const hasContent = pinnedContext.trim().length > 0;

  if (!hasContent) {
    return (
      <section id="pinned-context-card" aria-label="Pinned context">
        <button
          type="button"
          className={styles.emptyPrompt}
          disabled={isPrivacyMode}
          title={isPrivacyMode ? PRIVACY_READONLY_HINT : undefined}
          aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
          onClick={handleStartEdit}
        >
          <Plus
            size={17}
            strokeWidth={2}
            className={styles.emptyIcon}
            aria-hidden="true"
          />
          <span>Add quick context: partner, job, favorites…</span>
        </button>
      </section>
    );
  }

  const displayText = isPrivacyMode ? scrambleText(pinnedContext) : pinnedContext;
  const bodyClassName = isPrivacyMode
    ? `${styles.bodyText} ${styles.bodyTextReadOnly}`
    : styles.bodyText;

  return (
    <section
      id="pinned-context-card"
      className={`journal-card ${styles.card}`}
      aria-label="Pinned context"
    >
      <div className={styles.headerRow}>
        <span className={styles.labelGroup}>
          <Pin size={13} strokeWidth={2} aria-hidden="true" />
          <span>Pinned context</span>
        </span>
        <button
          type="button"
          className={`btn btn-ghost ${styles.editButton}`}
          disabled={isPrivacyMode}
          title={isPrivacyMode ? PRIVACY_READONLY_HINT : undefined}
          aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
          onClick={handleStartEdit}
        >
          <Pencil size={14} strokeWidth={1.9} aria-hidden="true" />
          <span>Edit context</span>
        </button>
      </div>

      <p className={bodyClassName} onClick={handleBodyClick}>
        {displayText}
      </p>
    </section>
  );
}
