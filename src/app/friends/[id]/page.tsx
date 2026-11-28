/**
 * @fileoverview Friend Detail screen displaying a friend's profile header,
 * inline-editable pinned context, chronological rich-text note timeline,
 * TipTap note modal, and client-side E2EE vault gating.
 */

'use client';

import { Plus, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { ReactElement } from 'react';
import { useMemo, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FriendFormModal } from '@/components/friend-form-modal';
import { FriendNoteTimeline } from '@/components/friend-note-timeline';
import { FriendProfileHeader } from '@/components/friend-profile-header';
import { NoteEditorModal } from '@/components/note-editor-modal';
import { PinnedContextCard } from '@/components/pinned-context-card';
import { VaultSecurityModal } from '@/components/vault/vault-security-modal';
import { VaultSetupScreen } from '@/components/vault/vault-setup-screen';
import { VaultUnlockScreen } from '@/components/vault/vault-unlock-screen';
import { getRepository } from '@/lib/data/get-repository';
import { formatNoteDateDisplay } from '@/lib/dates';
import { computeFriendStats, sortNotesChronologically } from '@/lib/friends-logic';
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

/** Renders the authenticated Friend Detail page at `/friends/[id]`. */
export default function FriendDetailPage(): ReactElement {
  const params = useParams<{ id: string }>();
  const friendId = typeof params.id === 'string' ? params.id : '';
  const detail = useFriendDetail(friendId);

  const [noteOrder, setNoteOrder] = useState<NoteSortOrder>('desc');
  const [isEditFriendOpen, setIsEditFriendOpen] = useState<boolean>(false);
  const [isNoteModalOpen, setIsNoteModalOpen] = useState<boolean>(false);
  const [isSecurityModalOpen, setIsSecurityModalOpen] = useState<boolean>(false);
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
    setEditingNote(null);
    setIsNoteModalOpen(true);
  }

  function handleRequestDelete(target: FriendDeleteTarget): void {
    detail.clearDeleteError();
    setDeleteTarget(target);
  }

  async function handleConfirmDelete(): Promise<void> {
    if (deleteTarget === null) {
      return;
    }
    const succeeded = await detail.confirmDelete(deleteTarget);
    if (succeeded) {
      setDeleteTarget(null);
    }
  }

  async function handleLockVault(): Promise<void> {
    setIsEditFriendOpen(false);
    setIsNoteModalOpen(false);
    setIsSecurityModalOpen(false);
    setDeleteTarget(null);
    await detail.handleLockVault();
  }

  if (detail.user !== null && detail.vaultGateState === 'needs-setup') {
    return (
      <VaultSetupScreen
        user={detail.user}
        onSignOut={detail.handleSignOut}
        isSigningOut={detail.isSigningOut}
      />
    );
  }

  if (detail.user !== null && detail.vaultGateState === 'locked') {
    return (
      <VaultUnlockScreen
        user={detail.user}
        onSignOut={detail.handleSignOut}
        isSigningOut={detail.isSigningOut}
      />
    );
  }

  if (detail.isLoading || (detail.user === null && detail.loadError === null)) {
    return (
      <main className="journal-shell">
        <div className="loading-shell" role="status" aria-live="polite">
          Loading friend timeline…
        </div>
      </main>
    );
  }

  const friend = detail.friend;
  const deleteCopy = getDeleteDialogCopy(deleteTarget, friend?.firstName ?? 'this friend');

  return (
    <>
      {detail.user !== null ? (
        <AppHeader
          user={detail.user}
          onSignOut={detail.handleSignOut}
          isSigningOut={detail.isSigningOut}
          onLockVault={handleLockVault}
          onOpenVaultSecurity={() => setIsSecurityModalOpen(true)}
        />
      ) : null}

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
              onEditFriend={() => setIsEditFriendOpen(true)}
              onDeleteFriend={() => handleRequestDelete({ kind: 'friend' })}
            />

            {detail.actionError !== null ? (
              <p className="field-error" role="alert">
                {detail.actionError}
              </p>
            ) : null}

            <PinnedContextCard
              key={friend.id}
              pinnedContext={friend.pinnedContext}
              onSave={(nextPinnedContext) =>
                detail.updateCurrentFriend({ pinnedContext: nextPinnedContext })
              }
            />

            <FriendNoteTimeline
              friendName={friend.firstName}
              notes={sortedNotes}
              noteOrder={noteOrder}
              onToggleOrder={() =>
                setNoteOrder((current) => (current === 'desc' ? 'asc' : 'desc'))
              }
              onNewNote={handleOpenNewNote}
              onEditNote={(target) => {
                setEditingNote(target);
                setIsNoteModalOpen(true);
              }}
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
            onClick={handleOpenNewNote}
            aria-label={`Add note for ${friend.firstName}`}
            title="Add note"
          >
            <Plus size={26} strokeWidth={2.2} aria-hidden="true" />
          </button>

          <FriendFormModal
            isOpen={isEditFriendOpen}
            initialFriend={friend}
            onClose={() => setIsEditFriendOpen(false)}
            onSubmit={detail.updateCurrentFriend}
            onUploadAvatar={(blob, mimeType) => getRepository().uploadAvatar(blob, mimeType)}
          />

          <NoteEditorModal
            isOpen={isNoteModalOpen}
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
            isOpen={deleteTarget !== null}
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

      {detail.user !== null && !detail.user.isPreviewMode ? (
        <VaultSecurityModal
          isOpen={isSecurityModalOpen}
          user={detail.user}
          onClose={() => setIsSecurityModalOpen(false)}
        />
      ) : null}
    </>
  );
}
