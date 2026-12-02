/**
 * @fileoverview Chronological note timeline section for a friend profile with
 * Newest/Oldest order toggle, desktop quick-add button, and empty-state card.
 */

'use client';

import { ArrowDownUp, Plus } from 'lucide-react';
import type { ReactElement } from 'react';

import { NoteCard } from '@/components/note-card';
import { PRIVACY_READONLY_HINT } from '@/lib/privacy-scramble';
import type { Note, NoteSortOrder } from '@/lib/types';

import styles from '@/app/friends/[id]/friend-detail.module.css';

/** Props for the FriendNoteTimeline component. */
export interface FriendNoteTimelineProps {
  friendName: string;
  notes: readonly Note[];
  noteOrder: NoteSortOrder;
  isPrivacyMode?: boolean;
  onToggleOrder: () => void;
  onNewNote: () => void;
  onEditNote: (note: Note) => void;
  onDeleteNote: (note: Note) => void;
}

/**
 * Renders the chronological note timeline and controls on `/friends/[id]`.
 */
export function FriendNoteTimeline({
  friendName,
  notes,
  noteOrder,
  isPrivacyMode = false,
  onToggleOrder,
  onNewNote,
  onEditNote,
  onDeleteNote,
}: FriendNoteTimelineProps): ReactElement {
  const orderLabel = noteOrder === 'desc' ? 'Newest first' : 'Oldest first';

  return (
    <section className={styles.timelineSection} aria-labelledby="notes-heading">
      <div className={styles.timelineHeader}>
        <h2 id="notes-heading" className={`serif-heading ${styles.sectionHeading}`}>
          Notes
        </h2>
        <div className={styles.timelineControls}>
          <button
            id="toggle-note-order-button"
            type="button"
            className={`btn btn-secondary ${styles.orderButton}`}
            onClick={onToggleOrder}
          >
            <ArrowDownUp size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>{orderLabel}</span>
          </button>
          <button
            type="button"
            className={`btn btn-primary ${styles.desktopNewNoteBtn}`}
            disabled={isPrivacyMode}
            title={isPrivacyMode ? PRIVACY_READONLY_HINT : undefined}
            aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
            onClick={onNewNote}
          >
            <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
            <span>New note</span>
          </button>
        </div>
      </div>

      {notes.length === 0 ? (
        <div className={`journal-card ${styles.emptyState}`}>
          <h3 className={`serif-heading ${styles.emptyTitle}`}>
            No notes for {friendName} yet
          </h3>
          <p className={styles.emptyDescription}>
            Jot down what you talked about next time you catch up so it is right here
            when you meet again.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isPrivacyMode}
            title={isPrivacyMode ? PRIVACY_READONLY_HINT : undefined}
            aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
            onClick={onNewNote}
          >
            <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
            <span>Write first note</span>
          </button>
        </div>
      ) : (
        <div className={styles.notesList}>
          {notes.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              isPrivacyMode={isPrivacyMode}
              onEdit={onEditNote}
              onDelete={onDeleteNote}
            />
          ))}
        </div>
      )}
    </section>
  );
}
