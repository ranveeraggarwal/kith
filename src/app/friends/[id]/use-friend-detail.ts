/**
 * @fileoverview Data-loading and mutation hook for the Friend Detail screen,
 * managing friend/note fetching, sign-out draft cleanup, and delete operations.
 */

'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import type { NoteEditorSubmitPayload } from '@/components/note-editor-modal';
import { getRepository, signOutAndClearLocalData } from '@/lib/data/get-repository';
import { clearFriendNoteDrafts, clearNoteDraft } from '@/lib/drafts';
import { buildLoginPathWithNext } from '@/lib/supabase/redirect';
import type { Friend, Note, SessionUser, UpsertFriendInput } from '@/lib/types';

/** Target entity currently pending confirmation in the delete dialog. */
export type FriendDeleteTarget = { kind: 'friend' } | { kind: 'note'; note: Note };

/** Return contract for the useFriendDetail hook. */
export interface UseFriendDetailResult {
  user: SessionUser | null;
  friend: Friend | null;
  notes: Note[];
  isLoading: boolean;
  loadError: string | null;
  actionError: string | null;
  deleteError: string | null;
  isSigningOut: boolean;
  isDeleting: boolean;
  retryLoad: () => void;
  clearDeleteError: () => void;
  handleSignOut: () => Promise<void>;
  updateCurrentFriend: (patch: Partial<UpsertFriendInput>) => Promise<void>;
  saveNote: (editingNote: Note | null, payload: NoteEditorSubmitPayload) => Promise<void>;
  confirmDelete: (target: FriendDeleteTarget) => Promise<boolean>;
}

function toErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

/**
 * Loads the authenticated session, friend profile, and timeline notes for
 * `friendId` and provides mutation handlers with draft cleanup.
 */
export function useFriendDetail(friendId: string): UseFriendDetailResult {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [friend, setFriend] = useState<Friend | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadAttempt, setLoadAttempt] = useState<number>(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  useEffect(() => {
    let isCancelled = false;
    async function loadDetail(): Promise<void> {
      setIsLoading(true);
      setFriend(null);
      setNotes([]);
      setLoadError(null);
      setActionError(null);
      setDeleteError(null);
      try {
        const repo = getRepository();
        const currentUser = await repo.getCurrentUser();
        if (isCancelled) {
          return;
        }
        if (currentUser === null) {
          const requestedPath = `${window.location.pathname}${window.location.search}`;
          router.replace(buildLoginPathWithNext(requestedPath, window.location.origin));
          return;
        }
        setUser(currentUser);
        if (friendId.length === 0) {
          return;
        }
        const [loadedFriend, loadedNotes] = await Promise.all([
          repo.getFriendById(friendId),
          repo.listNotesForFriend(friendId),
        ]);
        if (!isCancelled) {
          setFriend(loadedFriend);
          setNotes(loadedNotes);
        }
      } catch (error: unknown) {
        if (!isCancelled) {
          setLoadError(toErrorMessage(error, 'Could not load this friend profile.'));
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }
    void loadDetail();
    return () => {
      isCancelled = true;
    };
  }, [friendId, router, loadAttempt]);

  async function handleSignOut(): Promise<void> {
    setIsSigningOut(true);
    setActionError(null);
    try {
      await signOutAndClearLocalData();
      router.replace('/login');
    } catch (error: unknown) {
      setActionError(toErrorMessage(error, 'Could not sign out. Please retry.'));
      setIsSigningOut(false);
    }
  }

  async function updateCurrentFriend(patch: Partial<UpsertFriendInput>): Promise<void> {
    if (friend !== null) {
      setFriend(await getRepository().updateFriend(friend.id, patch));
    }
  }

  async function saveNote(
    editingNote: Note | null,
    payload: NoteEditorSubmitPayload,
  ): Promise<void> {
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
  }

  async function confirmDelete(target: FriendDeleteTarget): Promise<boolean> {
    if (friend === null) {
      return false;
    }
    setDeleteError(null);
    setIsDeleting(true);
    try {
      if (target.kind === 'friend') {
        await getRepository().deleteFriend(friend.id);
        clearFriendNoteDrafts(friend.id);
        router.replace('/');
        return true;
      }
      const targetId = target.note.id;
      await getRepository().deleteNote(targetId);
      clearNoteDraft(friend.id, targetId);
      setNotes((items) => items.filter((item) => item.id !== targetId));
      return true;
    } catch (error: unknown) {
      const fallback =
        target.kind === 'friend'
          ? 'Could not delete friend. Please try again.'
          : 'Could not delete note. Please try again.';
      setDeleteError(toErrorMessage(error, fallback));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }

  return {
    user,
    friend,
    notes,
    isLoading,
    loadError,
    actionError,
    deleteError,
    isSigningOut,
    isDeleting,
    retryLoad: () => setLoadAttempt((attempt) => attempt + 1),
    clearDeleteError: () => setDeleteError(null),
    handleSignOut,
    updateCurrentFriend,
    saveNote,
    confirmDelete,
  };
}
