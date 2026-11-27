/**
 * @fileoverview Friend Detail screen displaying a friend's profile header,
 * inline-editable pinned context, chronological rich-text note timeline, and
 * TipTap note creation/editing modal.
 */

'use client';

import { ArrowDownUp, ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { type ReactElement, useEffect, useMemo, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FriendAvatar } from '@/components/friend-avatar';
import { FriendFormModal } from '@/components/friend-form-modal';
import { NoteCard } from '@/components/note-card';
import { NoteEditorModal, type NoteEditorSubmitPayload } from '@/components/note-editor-modal';
import { PinnedContextCard } from '@/components/pinned-context-card';
import { getRepository } from '@/lib/data/get-repository';
import { formatDaysSinceMet, formatNoteDateDisplay } from '@/lib/dates';
import { computeFriendStats, sortNotesChronologically } from '@/lib/friends-logic';
import type { Friend, Note, NoteSortOrder, SessionUser, UpsertFriendInput } from '@/lib/types';

import styles from './friend-detail.module.css';

const RECENT_BADGE_THRESHOLD_DAYS = 7;

type DeleteTarget = { kind: 'friend' } | { kind: 'note'; note: Note };

interface DeleteDialogCopy {
  title: string;
  description: string;
  confirmLabel: string;
  confirmButtonId: string;
}

/** Resolves the CSS class string for the friend recency badge. */
function getRecencyBadgeClass(daysSinceMet: number | null): string {
  if (daysSinceMet !== null && daysSinceMet >= 0 && daysSinceMet <= RECENT_BADGE_THRESHOLD_DAYS) {
    return 'recency-badge recency-badge-recent';
  }
  return 'recency-badge';
}

/** Extracts a user-facing error message from an unknown thrown value. */
function toErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** Builds confirmation dialog copy for deleting either a friend or a note. */
function getDeleteDialogCopy(target: DeleteTarget | null, friendName: string): DeleteDialogCopy {
  if (target?.kind === 'friend') {
    return {
      title: `Delete ${friendName}?`,
      description: 'This permanently deletes their profile and every note you wrote for them. This cannot be undone.',
      confirmLabel: 'Delete friend',
      confirmButtonId: 'confirm-delete-friend-button',
    };
  }
  const dateLabel = target?.kind === 'note' ? formatNoteDateDisplay(target.note.noteDate) : '';
  return {
    title: 'Delete this note?',
    description: dateLabel.length > 0
      ? `This permanently deletes your note from ${dateLabel}.`
      : 'This permanently deletes this note.',
    confirmLabel: 'Delete note',
    confirmButtonId: 'confirm-delete-note-button',
  };
}

/** Loads the current session, friend profile, and notes for a route ID. */
async function fetchFriendDetail(friendId: string): Promise<{
  user: SessionUser | null;
  friend: Friend | null;
  notes: Note[];
}> {
  const repo = getRepository();
  const user = await repo.getCurrentUser();
  if (user === null || friendId.length === 0) {
    return { user, friend: null, notes: [] };
  }
  const [friend, notes] = await Promise.all([
    repo.getFriendById(friendId),
    repo.listNotesForFriend(friendId),
  ]);
  return { user, friend, notes };
}

/**
 * Renders the authenticated Friend Detail page at `/friends/[id]`.
 */
export default function FriendDetailPage(): ReactElement {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const friendId = typeof params.id === 'string' ? params.id : '';

  const [user, setUser] = useState<SessionUser | null>(null);
  const [friend, setFriend] = useState<Friend | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);
  const [noteOrder, setNoteOrder] = useState<NoteSortOrder>('desc');
  const [isEditFriendOpen, setIsEditFriendOpen] = useState<boolean>(false);
  const [isNoteModalOpen, setIsNoteModalOpen] = useState<boolean>(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  useEffect(() => {
    let isCancelled = false;
    setIsLoading(true);
    setLoadError(null);
    fetchFriendDetail(friendId)
      .then((result) => {
        if (isCancelled) {
          return;
        }
        if (result.user === null) {
          router.replace('/login');
          return;
        }
        setUser(result.user);
        setFriend(result.friend);
        setNotes(result.notes);
      })
      .catch((error: unknown) => {
        if (!isCancelled) {
          setLoadError(toErrorMessage(error, 'Could not load this friend profile.'));
        }
      })
      .finally(() => {
        if (!isCancelled) {
          setIsLoading(false);
        }
      });
    return () => {
      isCancelled = true;
    };
  }, [friendId, router]);

  const sortedNotes = useMemo((): Note[] => sortNotesChronologically(notes, noteOrder), [notes, noteOrder]);
  const stats = useMemo(() => (friend === null ? null : computeFriendStats(friend, notes)), [friend, notes]);

  const handleSignOut = async (): Promise<void> => {
    setIsSigningOut(true);
    try {
      await getRepository().signOut();
      router.replace('/login');
    } finally {
      setIsSigningOut(false);
    }
  };

  const updateCurrentFriend = async (patch: Partial<UpsertFriendInput>): Promise<void> => {
    if (friend === null) {
      return;
    }
    setFriend(await getRepository().updateFriend(friend.id, patch));
  };

  const handleOpenNewNote = (): void => {
    setEditingNote(null);
    setIsNoteModalOpen(true);
  };

  const handleSaveNote = async (payload: NoteEditorSubmitPayload): Promise<void> => {
    if (friend === null) {
      return;
    }
    const repo = getRepository();
    if (editingNote !== null) {
      const updated = await repo.updateNote(editingNote.id, payload);
      setNotes((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      return;
    }
    const created = await repo.createNote({ friendId: friend.id, ...payload });
    setNotes((items) => [created, ...items]);
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (deleteTarget === null || friend === null) {
      return;
    }
    setActionError(null);
    setIsDeleting(true);
    try {
      if (deleteTarget.kind === 'friend') {
        await getRepository().deleteFriend(friend.id);
        setDeleteTarget(null);
        router.push('/');
        return;
      }
      const targetId = deleteTarget.note.id;
      await getRepository().deleteNote(targetId);
      setNotes((items) => items.filter((item) => item.id !== targetId));
      setDeleteTarget(null);
    } catch (error) {
      const fallback = deleteTarget.kind === 'friend'
        ? 'Could not delete friend. Please try again.'
        : 'Could not delete note. Please try again.';
      setActionError(toErrorMessage(error, fallback));
    } finally {
      setIsDeleting(false);
    }
  };

  const renderMainContent = (): ReactElement => {
    if (isLoading) {
      return <div className="loading-shell">Loading friend timeline…</div>;
    }
    if (loadError !== null || friend === null || stats === null) {
      return (
        <section className={`journal-card ${styles.notFoundCard}`}>
          <h1 className={`serif-heading ${styles.notFoundTitle}`}>
            {loadError !== null ? 'Something went wrong' : 'Friend not found'}
          </h1>
          <p className={styles.notFoundBody}>
            {loadError ?? 'This friend may have been removed or the link is no longer valid.'}
          </p>
          <Link id="back-to-home-link" href="/" className="btn btn-primary">Back to friends</Link>
        </section>
      );
    }

    const noteCountLabel = stats.noteCount === 1 ? '1 note' : `${stats.noteCount} notes`;
    const orderLabel = noteOrder === 'desc' ? 'Newest first' : 'Oldest first';

    return (
      <>
        <Link id="back-to-home-link" href="/" className={styles.backLink}>
          <ArrowLeft size={17} strokeWidth={2} aria-hidden="true" />
          <span>Back to friends</span>
        </Link>

        <section className={`journal-card ${styles.profileCard}`} aria-label="Friend profile">
          <div className={styles.profileTop}>
            <FriendAvatar friendId={friend.id} firstName={friend.firstName} lastNameOrTag={friend.lastNameOrTag} avatarUrl={friend.avatarUrl} size="lg" />
            <div className={styles.identity}>
              <h1 className={`serif-heading ${styles.friendName}`}>
                {friend.firstName}
                {friend.lastNameOrTag !== null ? <span className={styles.friendTag}> · {friend.lastNameOrTag}</span> : null}
              </h1>
              <div className={styles.statsRow}>
                <span className={getRecencyBadgeClass(stats.daysSinceMet)}>
                  {formatDaysSinceMet(stats.daysSinceMet)}
                </span>
                <span className={styles.noteCount}>{noteCountLabel}</span>
              </div>
            </div>
          </div>

          <div className={styles.profileActions}>
            <button id="edit-friend-button" type="button" className={`btn btn-secondary ${styles.profileActionBtn}`} onClick={() => setIsEditFriendOpen(true)}>
              <Pencil size={15} strokeWidth={1.9} aria-hidden="true" />
              <span>Edit Friend</span>
            </button>
            <button id="delete-friend-button" type="button" className={`btn btn-danger ${styles.profileActionBtn}`} onClick={() => setDeleteTarget({ kind: 'friend' })}>
              <Trash2 size={15} strokeWidth={1.9} aria-hidden="true" />
              <span>Delete Friend</span>
            </button>
          </div>
        </section>

        {actionError !== null ? <p className="field-error" role="alert">{actionError}</p> : null}

        <PinnedContextCard pinnedContext={friend.pinnedContext} onSave={(nextPinnedContext) => updateCurrentFriend({ pinnedContext: nextPinnedContext })} />

        <section className={styles.timelineSection} aria-labelledby="notes-heading">
          <div className={styles.timelineHeader}>
            <h2 id="notes-heading" className={`serif-heading ${styles.sectionHeading}`}>Notes</h2>
            <div className={styles.timelineControls}>
              <button id="toggle-note-order-button" type="button" className={`btn btn-secondary ${styles.orderButton}`} onClick={() => setNoteOrder((current) => (current === 'desc' ? 'asc' : 'desc'))}>
                <ArrowDownUp size={15} strokeWidth={1.9} aria-hidden="true" />
                <span>{orderLabel}</span>
              </button>
              <button type="button" className={`btn btn-primary ${styles.desktopNewNoteBtn}`} onClick={handleOpenNewNote}>
                <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                <span>New note</span>
              </button>
            </div>
          </div>

          {sortedNotes.length === 0 ? (
            <div className={`journal-card ${styles.emptyState}`}>
              <h3 className={`serif-heading ${styles.emptyTitle}`}>No notes for {friend.firstName} yet</h3>
              <p className={styles.emptyDescription}>
                Jot down what you talked about next time you catch up so it is right here when you meet again.
              </p>
              <button type="button" className="btn btn-primary" onClick={handleOpenNewNote}>
                <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                <span>Write first note</span>
              </button>
            </div>
          ) : (
            <div className={styles.notesList}>
              {sortedNotes.map((note) => (
                <NoteCard key={note.id} note={note} onEdit={(target) => { setEditingNote(target); setIsNoteModalOpen(true); }} onDelete={(target) => setDeleteTarget({ kind: 'note', note: target })} />
              ))}
            </div>
          )}
        </section>
      </>
    );
  };

  const deleteCopy = getDeleteDialogCopy(deleteTarget, friend?.firstName ?? 'this friend');

  return (
    <>
      <AppHeader user={user} onSignOut={handleSignOut} isSigningOut={isSigningOut} />
      <main className={`journal-shell ${styles.main}`}>{renderMainContent()}</main>
      {friend !== null ? (
        <>
          <button id="add-note-fab" type="button" className={styles.fab} onClick={handleOpenNewNote} aria-label={`Add note for ${friend.firstName}`} title="Add note">
            <Plus size={26} strokeWidth={2.2} aria-hidden="true" />
          </button>
          <FriendFormModal isOpen={isEditFriendOpen} initialFriend={friend} onClose={() => setIsEditFriendOpen(false)} onSubmit={updateCurrentFriend} onUploadAvatar={(blob, mimeType) => getRepository().uploadAvatar(blob, mimeType)} />
          <NoteEditorModal isOpen={isNoteModalOpen} friendId={friend.id} friendName={friend.firstName} initialNote={editingNote} onClose={() => { setIsNoteModalOpen(false); setEditingNote(null); }} onSubmit={handleSaveNote} />
          <ConfirmDialog isOpen={deleteTarget !== null} isDestructive isBusy={isDeleting} onConfirm={handleConfirmDelete} onCancel={() => setDeleteTarget(null)} {...deleteCopy} />
        </>
      ) : null}
    </>
  );
}
