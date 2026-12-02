/**
 * @fileoverview Local-first Friend Detail screen displaying a friend's profile
 * header, inline-editable pinned context, chronological rich-text note
 * timeline, and TipTap note creation/editing modal.
 */

'use client';

import { Plus, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import type { ReactElement } from 'react';
import { useMemo, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FriendFormModal } from '@/components/friend-form-modal';
import { FriendNoteTimeline } from '@/components/friend-note-timeline';
import { FriendProfileHeader } from '@/components/friend-profile-header';
import { NoteEditorModal } from '@/components/note-editor-modal';
import { PinnedContextCard } from '@/components/pinned-context-card';
import { usePrivacyMode } from '@/components/privacy-context';
import { getLocalJournalRepository, getRepository } from '@/lib/data/get-repository';
import { formatNoteDateDisplay } from '@/lib/dates';
import { computeFriendStats, sortNotesChronologically } from '@/lib/friends-logic';
import { resolveFriendRouteId } from '@/lib/offline-friend-route';
import { PRIVACY_READONLY_HINT, scrambleText } from '@/lib/privacy-scramble';
import type { Note, NoteSortOrder } from '@/lib/types';

import styles from './friend-detail.module.css';
import type { FriendDeleteTarget } from './use-friend-detail';
import { useFriendDetail } from './use-friend-detail';

interface DeleteDialogCopy {
  title: string;
  description: string;
  confirmLabel: string;
  confirmButtonId: string;
}

function getDeleteDialogCopy(
  target: FriendDeleteTarget | null,
  friendName: string,
): DeleteDialogCopy {
  if (target?.kind === 'friend') {
    return {
      title: `Delete ${friendName}?`,
      description:
        'This permanently deletes their profile and every note you wrote for them. This cannot be undone.',
      confirmLabel: 'Delete friend',
      confirmButtonId: 'confirm-delete-friend-button',
    };
  }
  const dateLabel = target?.kind === 'note' ? formatNoteDateDisplay(target.note.noteDate) : '';
  return {
    title: 'Delete this note?',
    description:
      dateLabel.length > 0
        ? `This permanently deletes your note from ${dateLabel}.`
        : 'This permanently deletes this note.',
    confirmLabel: 'Delete note',
    confirmButtonId: 'confirm-delete-note-button',
  };
}

/** Renders the Friend Detail page at `/friends/[id]`. */
export default function FriendDetailPage(): ReactElement {
  const { isPrivacyMode } = usePrivacyMode();
  const params = useParams<{ id: string }>();
  const pathname = usePathname();
  const friendId = resolveFriendRouteId(typeof params.id === 'string' ? params.id : '', pathname);
  const detail = useFriendDetail(friendId);

  const [noteOrder, setNoteOrder] = useState<NoteSortOrder>('desc');
  const [isEditFriendOpen, setIsEditFriendOpen] = useState<boolean>(false);
  const [isNoteModalOpen, setIsNoteModalOpen] = useState<boolean>(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FriendDeleteTarget | null>(null);

  const sortedNotes = useMemo(
    (): Note[] => sortNotesChronologically(detail.notes, noteOrder),
    [detail.notes, noteOrder],
  );
  const stats = useMemo(
    () => (detail.friend === null ? null : computeFriendStats(detail.friend, detail.notes)),
    [detail.friend, detail.notes],
  );

  function handleOpenNewNote(): void {
    if (isPrivacyMode) {
      return;
    }
    setEditingNote(null);
    setIsNoteModalOpen(true);
  }

  function handleEditFriend(): void {
    if (isPrivacyMode) {
      return;
    }
    setIsEditFriendOpen(true);
  }

  function handleEditNote(target: Note): void {
    if (isPrivacyMode) {
      return;
    }
    setEditingNote(target);
    setIsNoteModalOpen(true);
  }

  function handleRequestDelete(target: FriendDeleteTarget): void {
    if (isPrivacyMode) {
      return;
    }
    detail.clearDeleteError();
    setDeleteTarget(target);
  }

  async function handleConfirmDelete(): Promise<void> {
    if (isPrivacyMode || deleteTarget === null) {
      return;
    }
    const succeeded = await detail.confirmDelete(deleteTarget);
    if (succeeded) {
      setDeleteTarget(null);
    }
  }

  if (detail.isLoading) {
    return (
      <>
        <AppHeader />
        <main className="journal-shell">
          <h1 className="sr-only">Friend Timeline</h1>
          <div className="loading-shell" role="status" aria-live="polite">
            Loading friend timeline…
          </div>
        </main>
      </>
    );
  }

  const friend = detail.friend;
  let displayFirstName = '';
  if (friend !== null) {
    displayFirstName = isPrivacyMode ? scrambleText(friend.firstName) : friend.firstName;
  }
  const deleteCopy = getDeleteDialogCopy(
    deleteTarget,
    displayFirstName.length > 0 ? displayFirstName : 'this friend',
  );

  return (
    <>
      <AppHeader />

      <main className={`journal-shell ${styles.main}`}>
        {detail.loadError !== null || friend === null || stats === null ? (
          <section className={`journal-card ${styles.notFoundCard}`}>
            <h1 className={`serif-heading ${styles.notFoundTitle}`}>
              {detail.loadError !== null ? 'Something went wrong' : 'Friend not found'}
            </h1>
            <p className={styles.notFoundBody}>
              {detail.loadError ??
                'This friend may have been removed or the link is no longer valid.'}
            </p>
            {detail.loadError !== null ? (
              <button type="button" className="btn btn-primary" onClick={detail.retryLoad}>
                <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
                <span>Retry</span>
              </button>
            ) : null}
            <Link
              id="back-to-home-link"
              href="/"
              className={detail.loadError !== null ? 'btn btn-secondary' : 'btn btn-primary'}
            >
              Back to friends
            </Link>
          </section>
        ) : (
          <>
            <FriendProfileHeader
              friend={friend}
              daysSinceMet={stats.daysSinceMet}
              noteCount={stats.noteCount}
              isPrivacyMode={isPrivacyMode}
              onEditFriend={handleEditFriend}
              onDeleteFriend={() => handleRequestDelete({ kind: 'friend' })}
            />

            <PinnedContextCard
              key={`${friend.id}:${isPrivacyMode ? 'private' : 'normal'}`}
              pinnedContext={friend.pinnedContext}
              isPrivacyMode={isPrivacyMode}
              onSave={(nextPinnedContext) =>
                detail.updateCurrentFriend({ pinnedContext: nextPinnedContext })
              }
            />

            <FriendNoteTimeline
              friendName={displayFirstName}
              notes={sortedNotes}
              noteOrder={noteOrder}
              isPrivacyMode={isPrivacyMode}
              onToggleOrder={() =>
                setNoteOrder((current) => (current === 'desc' ? 'asc' : 'desc'))
              }
              onNewNote={handleOpenNewNote}
              onEditNote={handleEditNote}
              onDeleteNote={(target) => handleRequestDelete({ kind: 'note', note: target })}
            />
          </>
        )}
      </main>

      {detail.loadError === null && friend !== null ? (
        <>
          <button
            id="add-note-fab"
            type="button"
            className={styles.fab}
            disabled={isPrivacyMode}
            onClick={handleOpenNewNote}
            aria-label={
              isPrivacyMode ? PRIVACY_READONLY_HINT : `Add note for ${friend.firstName}`
            }
            aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
            title={isPrivacyMode ? PRIVACY_READONLY_HINT : 'Add note'}
          >
            <Plus size={26} strokeWidth={2.2} aria-hidden="true" />
          </button>

          <FriendFormModal
            isOpen={isEditFriendOpen && !isPrivacyMode}
            initialFriend={friend}
            onClose={() => setIsEditFriendOpen(false)}
            onSubmit={detail.updateCurrentFriend}
            onUploadAvatar={(blob, mimeType) => getRepository().uploadAvatar(blob, mimeType)}
            onDiscardAvatar={(url) => getLocalJournalRepository().discardStagedAvatarUrl(url)}
          />

          <NoteEditorModal
            isOpen={isNoteModalOpen && !isPrivacyMode}
            friendId={friend.id}
            friendName={friend.firstName}
            initialNote={editingNote}
            onClose={() => {
              setIsNoteModalOpen(false);
              setEditingNote(null);
            }}
            onSubmit={(payload) => detail.saveNote(editingNote, payload)}
          />

          <ConfirmDialog
            isOpen={deleteTarget !== null && !isPrivacyMode}
            isDestructive
            isBusy={detail.isDeleting}
            errorMessage={detail.deleteError}
            onConfirm={handleConfirmDelete}
            onCancel={() => {
              detail.clearDeleteError();
              setDeleteTarget(null);
            }}
            {...deleteCopy}
          />
        </>
      ) : null}
    </>
  );
}
