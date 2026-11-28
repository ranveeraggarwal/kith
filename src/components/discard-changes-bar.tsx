/**
 * @fileoverview Compact inline confirmation bar shown inside FriendFormModal
 * when a user attempts to dismiss unsaved edits.
 */

'use client';

import type { ReactElement } from 'react';

import type { StagedAvatarFile } from '@/components/friend-avatar-picker';
import type { Friend, UpsertFriendInput } from '@/lib/types';

import styles from './friend-form-modal.module.css';

/** Snapshot of editable fields in FriendFormModal. */
export interface FriendFormDraftState {
  firstName: string;
  lastNameOrTag: string;
  pinnedContext: string;
  avatarUrl: string | null;
  stagedAvatar: StagedAvatarFile | null;
}

/** Props for the DiscardChangesBar component. */
export interface DiscardChangesBarProps {
  disabled: boolean;
  onKeepEditing: () => void;
  onDiscard: () => void;
}

/** Creates a clean initial draft state from an optional existing friend. */
export function createInitialFriendFormDraft(initialFriend: Friend | null): FriendFormDraftState {
  return {
    firstName: initialFriend?.firstName ?? '',
    lastNameOrTag: initialFriend?.lastNameOrTag ?? '',
    pinnedContext: initialFriend?.pinnedContext ?? '',
    avatarUrl: initialFriend?.avatarUrl ?? null,
    stagedAvatar: null,
  };
}

/** Resolves the primary submit button label for FriendFormModal. */
export function getFriendSubmitLabel(isSaving: boolean, isEditMode: boolean): string {
  if (isSaving) {
    return 'Saving…';
  }
  return isEditMode ? 'Save changes' : 'Add friend';
}

/** Builds a normalized UpsertFriendInput payload from the form draft state. */
export function buildUpsertFriendInput(
  draft: FriendFormDraftState,
  resolvedAvatarUrl: string | null,
): UpsertFriendInput {
  const trimmedTag = draft.lastNameOrTag.trim();
  return {
    firstName: draft.firstName.trim(),
    lastNameOrTag: trimmedTag.length > 0 ? trimmedTag : null,
    avatarUrl: resolvedAvatarUrl,
    pinnedContext: draft.pinnedContext.trim(),
  };
}

/** Reports whether the current form fields differ from the initial friend. */
export function isFriendFormDirty(
  current: FriendFormDraftState,
  initialFriend: Friend | null,
): boolean {
  if (current.stagedAvatar !== null) {
    return true;
  }
  const initialFirstName = (initialFriend?.firstName ?? '').trim();
  const initialTag = (initialFriend?.lastNameOrTag ?? '').trim();
  const initialPinned = (initialFriend?.pinnedContext ?? '').trim();
  const initialAvatar = initialFriend?.avatarUrl ?? null;

  return (
    current.firstName.trim() !== initialFirstName ||
    current.lastNameOrTag.trim() !== initialTag ||
    current.pinnedContext.trim() !== initialPinned ||
    current.avatarUrl !== initialAvatar
  );
}

/** Renders an inline confirmation bar protecting unsaved friend edits. */
export function DiscardChangesBar({
  disabled,
  onKeepEditing,
  onDiscard,
}: DiscardChangesBarProps): ReactElement {
  return (
    <div className={styles.discardBar} role="alert">
      <p className={styles.discardMessage}>Discard unsaved changes?</p>
      <div className={styles.discardActions}>
        <button
          type="button"
          className={`btn btn-secondary ${styles.discardBtn}`}
          onClick={onKeepEditing}
          disabled={disabled}
        >
          Keep editing
        </button>
        <button
          type="button"
          className={`btn btn-danger ${styles.discardBtn}`}
          onClick={onDiscard}
          disabled={disabled}
        >
          Discard
        </button>
      </div>
    </div>
  );
}
