/**
 * @fileoverview Modal form for creating or editing a friend profile with
 * deferred client-side avatar upload and accessible dialog focus management.
 */

'use client';

import { X } from 'lucide-react';
import type { FormEvent, ReactElement } from 'react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { BottomSheetHandle } from '@/components/bottom-sheet-handle';
import type { FriendFormDraftState } from '@/components/discard-changes-bar';
import {
  buildUpsertFriendInput, createInitialFriendFormDraft, DiscardChangesBar,
  getFriendSubmitLabel, isFriendFormDirty,
} from '@/components/discard-changes-bar';
import { FriendAvatarPicker } from '@/components/friend-avatar-picker';
import { usePrivacyMode } from '@/components/privacy-context';
import type { Friend, UpsertFriendInput } from '@/lib/types';
import { useModalDialog } from '@/lib/use-modal-dialog';
import {
  MAX_FRIEND_NAME_LENGTH, MAX_FRIEND_TAG_LENGTH, MAX_PINNED_CONTEXT_LENGTH,
  validateFirstName, validateLastNameOrTag, validatePinnedContext,
} from '@/lib/validation';

import styles from './friend-form-modal.module.css';

/** Props for the FriendFormModal component. */
export interface FriendFormModalProps {
  isOpen: boolean;
  initialFriend?: Friend | null;
  onClose: () => void;
  onSubmit: (input: UpsertFriendInput) => Promise<void>;
  onUploadAvatar: (blob: Blob, mimeType: string) => Promise<string>;
  onDiscardAvatar?: (avatarUrl: string) => Promise<void>;
}

function FriendFormModalContent(
  props: Omit<FriendFormModalProps, 'isOpen'> & { initialFriend: Friend | null },
): ReactElement {
  const { initialFriend, onClose, onSubmit, onUploadAvatar, onDiscardAvatar } = props;
  // Freeze the baseline on mount so background Drive syncs never flip avatar diff detection.
  const [baselineFriend] = useState<Friend | null>(() => initialFriend);
  const [draft, setDraft] = useState<FriendFormDraftState>(() =>
    createInitialFriendFormDraft(baselineFriend),
  );
  const [isProcessingAvatar, setIsProcessingAvatar] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState<boolean>(false);

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const firstNameInputRef = useRef<HTMLInputElement | null>(null);
  const isSubmittingRef = useRef<boolean>(false);
  const uploadedUnsavedUrlRef = useRef<string | null>(null);

  const isEditMode = baselineFriend !== null;
  const isBusy = isSaving || isProcessingAvatar;
  const isDirty = isFriendFormDirty(draft, baselineFriend);

  function closeAndCleanup(): void {
    if (uploadedUnsavedUrlRef.current !== null && onDiscardAvatar !== undefined) {
      const orphanUrl = uploadedUnsavedUrlRef.current;
      uploadedUnsavedUrlRef.current = null;
      void onDiscardAvatar(orphanUrl);
    }
    onClose();
  }

  function updateDraft(patch: Partial<FriendFormDraftState>): void {
    setDraft((prev) => ({ ...prev, ...patch }));
    setShowDiscardConfirm(false);
    if (errorMessage !== null) {
      setErrorMessage(null);
    }
  }

  function handleDismissRequest(): void {
    if (isBusy) {
      return;
    }
    if (isDirty) {
      setShowDiscardConfirm(true);
      return;
    }
    closeAndCleanup();
  }

  function handleEscape(): void {
    if (isBusy) {
      return;
    }
    if (showDiscardConfirm) {
      setShowDiscardConfirm(false);
      return;
    }
    handleDismissRequest();
  }

  useModalDialog({ isOpen: true, disabled: isBusy, onClose: handleEscape, containerRef: sheetRef, initialFocusRef: firstNameInputRef });

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSubmittingRef.current || isProcessingAvatar) {
      return;
    }
    setShowDiscardConfirm(false);
    try {
      validateFirstName(draft.firstName);
      validateLastNameOrTag(draft.lastNameOrTag);
      validatePinnedContext(draft.pinnedContext);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : 'Please check your friend details.');
      const trimmedName = draft.firstName.trim();
      if (trimmedName.length === 0 || trimmedName.length > MAX_FRIEND_NAME_LENGTH) {
        firstNameInputRef.current?.focus();
      }
      return;
    }

    isSubmittingRef.current = true;
    setErrorMessage(null);
    setIsSaving(true);
    try {
      let resolvedAvatarUrl = draft.avatarUrl;
      if (draft.stagedAvatar !== null) {
        resolvedAvatarUrl = await onUploadAvatar(draft.stagedAvatar.blob, draft.stagedAvatar.mimeType);
        uploadedUnsavedUrlRef.current = resolvedAvatarUrl;
        setDraft((prev) => ({ ...prev, avatarUrl: resolvedAvatarUrl, stagedAvatar: null }));
      }
      await onSubmit(buildUpsertFriendInput(draft, resolvedAvatarUrl, baselineFriend));
      uploadedUnsavedUrlRef.current = null;
      onClose();
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to save friend. Please try again.');
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  }

  const previewFriendId = baselineFriend?.id ?? 'new-friend-preview';
  const submitLabel = getFriendSubmitLabel(isSaving, isEditMode);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          handleDismissRequest();
        }
      }}
    >
      <div ref={sheetRef} tabIndex={-1} className="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="friend-modal-title">
        <BottomSheetHandle sheetRef={sheetRef} onDismiss={handleDismissRequest} disabled={isBusy} />
        <div className={styles.headerRow}>
          <h2 id="friend-modal-title" className={`serif-heading ${styles.title}`}>
            {isEditMode ? 'Edit friend' : 'Add friend'}
          </h2>
          <button type="button" className="icon-btn" onClick={handleDismissRequest} disabled={isBusy} aria-label="Close modal">
            <X size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        <form className={styles.form} onSubmit={handleFormSubmit} noValidate>
          <FriendAvatarPicker
            friendId={previewFriendId}
            firstName={draft.firstName}
            lastNameOrTag={draft.lastNameOrTag}
            avatarUrl={draft.avatarUrl}
            isDisabled={isBusy}
            onStageAvatar={(stagedAvatar, avatarUrl) => updateDraft({ stagedAvatar, avatarUrl })}
            onProcessingChange={setIsProcessingAvatar}
            onError={setErrorMessage}
          />

          <div className="field-group">
            <label htmlFor="friend-first-name-input" className="field-label">First name *</label>
            <input
              ref={firstNameInputRef}
              id="friend-first-name-input"
              type="text"
              className="text-input"
              placeholder="e.g., Alex"
              maxLength={MAX_FRIEND_NAME_LENGTH}
              value={draft.firstName}
              onChange={(event) => updateDraft({ firstName: event.target.value })}
              aria-invalid={errorMessage !== null && (draft.firstName.trim().length === 0 || draft.firstName.trim().length > MAX_FRIEND_NAME_LENGTH)}
              aria-describedby={errorMessage !== null ? 'friend-form-error' : undefined}
              required
              disabled={isBusy}
            />
          </div>

          <div className="field-group">
            <label htmlFor="friend-tag-input" className="field-label">Last name or context tag</label>
            <input
              id="friend-tag-input"
              type="text"
              className="text-input"
              placeholder="e.g., Chen or Running club"
              maxLength={MAX_FRIEND_TAG_LENGTH}
              value={draft.lastNameOrTag}
              onChange={(event) => updateDraft({ lastNameOrTag: event.target.value })}
              disabled={isBusy}
            />
            <span className="field-hint">Helps distinguish friends who share the same first name.</span>
          </div>

          <div className="field-group">
            <label htmlFor="friend-pinned-context-input" className="field-label">Pinned context</label>
            <textarea
              id="friend-pinned-context-input"
              className="text-area"
              rows={3}
              maxLength={MAX_PINNED_CONTEXT_LENGTH}
              placeholder="Partner, workplace, dietary notes, kids, gift ideas…"
              value={draft.pinnedContext}
              onChange={(event) => updateDraft({ pinnedContext: event.target.value })}
              disabled={isBusy}
            />
          </div>

          {errorMessage !== null ? (
            <p id="friend-form-error" className="field-error" role="alert">{errorMessage}</p>
          ) : null}

          {showDiscardConfirm ? (
            <DiscardChangesBar
              disabled={isBusy}
              onKeepEditing={() => setShowDiscardConfirm(false)}
              onDiscard={closeAndCleanup}
            />
          ) : null}

          <div className={styles.footerActions}>
            <button type="button" className="btn btn-secondary" onClick={handleDismissRequest} disabled={isBusy}>
              Cancel
            </button>
            <button id="friend-save-button" type="submit" className="btn btn-primary" disabled={isBusy}>
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Renders a modal form for adding or editing a friend with deferred avatar upload. */
export function FriendFormModal(props: FriendFormModalProps): ReactElement | null {
  const { isPrivacyMode } = usePrivacyMode();
  if (!props.isOpen || isPrivacyMode || typeof document === 'undefined') {
    return null;
  }
  const initialFriend = props.initialFriend ?? null;
  return createPortal(
    <FriendFormModalContent
      key={initialFriend?.id ?? 'new'}
      initialFriend={initialFriend}
      onClose={props.onClose}
      onSubmit={props.onSubmit}
      onUploadAvatar={props.onUploadAvatar}
      onDiscardAvatar={props.onDiscardAvatar}
    />,
    document.body,
  );
}
