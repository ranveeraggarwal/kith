/**
 * @fileoverview Data-loading and mutation hook for the Friend Detail screen,
 * coordinating E2EE vault gating, friend/note fetching, lock/sign-out cleanup,
 * and delete operations.
 */

'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import type { NoteEditorSubmitPayload } from '@/components/note-editor-modal';
import type { VaultGateState } from '@/components/vault/use-vault-gate';
import { useVaultGate } from '@/components/vault/use-vault-gate';
import { getRepository, signOutAndClearLocalData } from '@/lib/data/get-repository';
import { clearFriendNoteDrafts, clearNoteDraft } from '@/lib/drafts';
import { buildLoginPathWithNext } from '@/lib/supabase/redirect';
import type { Friend, Note, SessionUser, UpsertFriendInput } from '@/lib/types';

/** Target entity currently pending confirmation in the delete dialog. */
export type FriendDeleteTarget = { kind: 'friend' } | { kind: 'note'; note: Note };

/** Return contract for the useFriendDetail hook. */
export interface UseFriendDetailResult {
  user: SessionUser | null;
  vaultGateState: VaultGateState;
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
  handleLockVault: () => Promise<void>;
  updateCurrentFriend: (patch: Partial<UpsertFriendInput>) => Promise<void>;
  saveNote: (editingNote: Note | null, payload: NoteEditorSubmitPayload) => Promise<void>;
  confirmDelete: (target: FriendDeleteTarget) => Promise<boolean>;
}

function toErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

/**
 * Loads the authenticated session, E2EE vault state, friend profile, and
 * timeline notes for `friendId` with mutation and cleanup handlers.
 */
export function useFriendDetail(friendId: string): UseFriendDetailResult {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [friend, setFriend] = useState<Friend | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [loadAttempt, setLoadAttempt] = useState<number>(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const vaultGate = useVaultGate(user);

  useEffect(() => {
    let isCancelled = false;
    async function loadSession(): Promise<void> {
      setSessionError(null);
      try {
        const currentUser = await getRepository().getCurrentUser();
        if (isCancelled) {
          return;
        }
        if (currentUser === null) {
          const requestedPath = `${window.location.pathname}${window.location.search}`;
          router.replace(buildLoginPathWithNext(requestedPath, window.location.origin));
          return;
        }
        setUser(currentUser);
      } catch (error: unknown) {
        if (!isCancelled) {
          setSessionError(toErrorMessage(error, 'Could not verify your session.'));
        }
      }
    }
    void loadSession();
    return () => {
      isCancelled = true;
    };
  }, [router, loadAttempt]);

  useEffect(() => {
    if (user === null || vaultGate.gateState !== 'unlocked') {
      return undefined;
    }
    let isCancelled = false;
    async function loadDetail(): Promise<void> {
      setIsLoadingData(true);
      setFriend(null);
      setNotes([]);
      setLoadError(null);
      setActionError(null);
      setDeleteError(null);
      try {
        if (friendId.length === 0) {
          return;
        }
        const repo = getRepository();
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
          setIsLoadingData(false);
        }
      }
    }
    void loadDetail();
    return () => {
      isCancelled = true;
    };
  }, [friendId, user, vaultGate.gateState, loadAttempt]);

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

  async function handleLockVault(): Promise<void> {
    setFriend(null);
    setNotes([]);
    await vaultGate.lockVault();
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

  const effectiveError = sessionError ?? vaultGate.vaultError ?? loadError;
  const isLoading =
    effectiveError === null &&
    (user === null || vaultGate.gateState === 'checking' || (vaultGate.gateState === 'unlocked' && isLoadingData));

  return {
    user,
    vaultGateState: vaultGate.gateState,
    friend,
    notes,
    isLoading,
    loadError: effectiveError,
    actionError,
    deleteError,
    isSigningOut,
    isDeleting,
    retryLoad: () => {
      if (vaultGate.gateState === 'error') {
        vaultGate.retryVaultCheck();
      }
      setLoadAttempt((attempt) => attempt + 1);
    },
    clearDeleteError: () => setDeleteError(null),
    handleSignOut,
    handleLockVault,
    updateCurrentFriend,
    saveNote,
    confirmDelete,
  };
}
