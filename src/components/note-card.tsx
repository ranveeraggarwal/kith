/**
 * @fileoverview Journal note card displaying a formatted calendar date,
 * optional "Note only" pill, sanitized rich-text body, and Edit/Delete actions.
 */

'use client';

import { Pencil, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { useMemo } from 'react';

import { formatNoteDateDisplay } from '@/lib/dates';
import { PRIVACY_READONLY_HINT, scrambleHtml } from '@/lib/privacy-scramble';
import { sanitizeNoteHtml } from '@/lib/sanitize';
import type { Note } from '@/lib/types';

import styles from './note-card.module.css';

/** Props for the NoteCard component. */
export interface NoteCardProps {
  note: Note;
  isPrivacyMode?: boolean;
  onEdit: (note: Note) => void;
  onDelete: (note: Note) => void;
}

/**
 * Renders a single chronological rich-text note card for a friend.
 */
export function NoteCard({
  note,
  isPrivacyMode = false,
  onEdit,
  onDelete,
}: NoteCardProps): ReactElement {
  const formattedDate = formatNoteDateDisplay(note.noteDate);
  const displayHtml = useMemo((): string => {
    return isPrivacyMode
      ? scrambleHtml(note.contentHtml)
      : sanitizeNoteHtml(note.contentHtml);
  }, [note.contentHtml, isPrivacyMode]);

  return (
    <article className={`journal-card ${styles.card}`}>
      <header className={styles.header}>
        <div className={styles.metaGroup}>
          <time dateTime={note.noteDate} className={styles.dateLabel}>
            {formattedDate}
          </time>
          {!note.isMeetup ? (
            <span className="pill-muted">Note only</span>
          ) : null}
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className="icon-btn"
            disabled={isPrivacyMode}
            onClick={() => {
              onEdit(note);
            }}
            aria-label={`Edit note from ${formattedDate}`}
            aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
            title={isPrivacyMode ? PRIVACY_READONLY_HINT : 'Edit note'}
          >
            <Pencil size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`icon-btn ${styles.deleteButton}`}
            disabled={isPrivacyMode}
            onClick={() => {
              onDelete(note);
            }}
            aria-label={`Delete note from ${formattedDate}`}
            aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
            title={isPrivacyMode ? PRIVACY_READONLY_HINT : 'Delete note'}
          >
            <Trash2 size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div
        className="note-prose"
        dangerouslySetInnerHTML={{ __html: displayHtml }}
      />
    </article>
  );
}
