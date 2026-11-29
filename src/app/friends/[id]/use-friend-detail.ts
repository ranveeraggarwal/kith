/**
 * @fileoverview Local-first data-loading and mutation hook for the Friend
 * Detail screen, guarding against stale reload races and refreshing on remote sync.
 */

'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import type { NoteEditorSubmitPayload } from '@/components/note-editor-modal';
import { getDriveSyncManager, getRepository } from '@/lib/data/get-repository';
import { clearFriendNoteDrafts, clearNoteDraft } from '@/lib/drafts';
import { runTrackedMutation } from '@/lib/mutation-seq';
import type { Friend, Note, UpsertFriendInput } from '@/lib/types';

/** Target entity currently pending confirmation in the delete dialog. */
export type FriendDeleteTarget = { kind: 'friend' } | { kind: 'note'; note: Note };

/** Return contract for the useFriendDetail hook. */
export interface UseFriendDetailResult {
  friend: Friend | null;
  notes: Note[];
  isLoading: boolean;
  loadError: string | null;
  deleteError: string | null;
  isDeleting: boolean;
  retryLoad: () => void;
  clearDeleteError: () => void;
  updateCurrentFriend: (patch: Partial<UpsertFriendInput>) => Promise<void>;
  saveNote: (editingNote: Note | null, payload: NoteEditorSubmitPayload) => Promise<void>;
  confirmDelete: (target: FriendDeleteTarget) => Promise<boolean>;
}

function toErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

/**
 * Loads the friend profile and timeline notes for `friendId` from local
 * IndexedDB and refreshes automatically on remote Google Drive updates.
 */
export function useFriendDetail(friendId: string): UseFriendDetailResult {
  const router = useRouter();
  const [friend, setFriend] = useState<Friend | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadAttempt, setLoadAttempt] = useState<number>(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const mutationSeqRef = useRef<number>(0);

  useEffect(() => {
    let isCancelled = false;
    const startedAtSeq = mutationSeqRef.current;
    async function loadDetail(): Promise<void> {
      setLoadError(null);
      try {
        if (friendId.length === 0) {
          setFriend(null);
          setNotes([]);
          return;
        }
        const repo = getRepository();
        const [loadedFriend, loadedNotes] = await Promise.all([
          repo.getFriendById(friendId),
          repo.listNotesForFriend(friendId),
        ]);
        if (isCancelled) {
          return;
        }
        if (mutationSeqRef.current !== startedAtSeq) {
          setLoadAttempt((attempt) => attempt + 1);
          return;
        }
        setFriend(loadedFriend);
        setNotes(loadedNotes);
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
  }, [friendId, loadAttempt]);

  useEffect(() => {
    return getDriveSyncManager().onRemoteDataUpdated(() => {
      setLoadAttempt((attempt) => attempt + 1);
    });
  }, []);

  async function updateCurrentFriend(patch: Partial<UpsertFriendInput>): Promise<void> {
    if (friend === null) {
      return;
    }
    const friendIdToUpdate = friend.id;
    await runTrackedMutation(mutationSeqRef, async () => {
      const updated = await getRepository().updateFriend(friendIdToUpdate, patch);
      setFriend(updated);
    });
  }

  async function saveNote(
    editingNote: Note | null,
    payload: NoteEditorSubmitPayload,
  ): Promise<void> {
    if (friend === null) {
      return;
    }
    const ownerFriendId = friend.id;
    await runTrackedMutation(mutationSeqRef, async () => {
      const repo = getRepository();
      if (editingNote !== null) {
        try {
          const updated = await repo.updateNote(editingNote.id, payload);
          setNotes((items) => items.map((item) => (item.id === updated.id ? updated : item)));
          return;
        } catch (error: unknown) {
          // If another device deleted the note while open, preserve the user's edit as a new note.
          if (!(error instanceof Error) || error.message !== 'Note not found.') {
            throw error;
          }
        }
      }
      const created = await repo.createNote({ friendId: ownerFriendId, ...payload });
      setNotes((items) => [created, ...items]);
    });
  }

  async function confirmDelete(target: FriendDeleteTarget): Promise<boolean> {
    if (friend === null) {
      return false;
    }
    setDeleteError(null);
    setIsDeleting(true);
    mutationSeqRef.current += 1;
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
      // Trailing bump (see `runTrackedMutation`) discards loads that overlapped the delete.
      mutationSeqRef.current += 1;
      setIsDeleting(false);
    }
  }

  return {
    friend,
    notes,
    isLoading,
    loadError,
    deleteError,
    isDeleting,
    retryLoad: () => {
      setIsLoading(true);
      setDeleteError(null);
      setLoadAttempt((attempt) => attempt + 1);
    },
    clearDeleteError: () => setDeleteError(null),
    updateCurrentFriend,
    saveNote,
    confirmDelete,
  };
}
