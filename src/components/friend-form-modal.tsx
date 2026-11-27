/**
 * @fileoverview Modal form for creating or editing a friend profile with
 * deferred client-side avatar upload and accessible dialog focus management.
 */

'use client';

import { X } from 'lucide-react';
import type { FormEvent, ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';

import type { StagedAvatarFile } from '@/components/friend-avatar-picker';
import { FriendAvatarPicker } from '@/components/friend-avatar-picker';
import type { Friend, UpsertFriendInput } from '@/lib/types';
import { useModalDialog } from '@/lib/use-modal-dialog';

import styles from './friend-form-modal.module.css';

/** Props for the FriendFormModal component. */
export interface FriendFormModalProps {
  isOpen: boolean;
  initialFriend?: Friend | null;
  onClose: () => void;
  onSubmit: (input: UpsertFriendInput) => Promise<void>;
  onUploadAvatar: (blob: Blob, mimeType: string) => Promise<string>;
}

/**
 * Renders a bottom-sheet (mobile) / centered modal (desktop) for adding or
 * editing a friend profile with deferred avatar upload on submit.
 */
export function FriendFormModal({
  isOpen,
  initialFriend = null,
  onClose,
  onSubmit,
  onUploadAvatar,
}: FriendFormModalProps): ReactElement | null {
  const [firstName, setFirstName] = useState<string>('');
  const [lastNameOrTag, setLastNameOrTag] = useState<string>('');
  const [pinnedContext, setPinnedContext] = useState<string>('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [stagedAvatar, setStagedAvatar] = useState<StagedAvatarFile | null>(null);
  const [isProcessingAvatar, setIsProcessingAvatar] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const firstNameInputRef = useRef<HTMLInputElement | null>(null);
  const isSubmittingRef = useRef<boolean>(false);

  const isEditMode = initialFriend !== null;
  const isBusy = isSaving || isProcessingAvatar;

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setFirstName(initialFriend?.firstName ?? '');
    setLastNameOrTag(initialFriend?.lastNameOrTag ?? '');
    setPinnedContext(initialFriend?.pinnedContext ?? '');
    setAvatarUrl(initialFriend?.avatarUrl ?? null);
    setStagedAvatar(null);
    setErrorMessage(null);
    setIsProcessingAvatar(false);
    setIsSaving(false);
    isSubmittingRef.current = false;
  }, [isOpen, initialFriend]);

  useModalDialog({ isOpen, disabled: isBusy, onClose, containerRef: sheetRef });

  if (!isOpen) {
    return null;
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSubmittingRef.current || isProcessingAvatar) {
      return;
    }
    const trimmedFirstName = firstName.trim();
    if (trimmedFirstName.length === 0) {
      setErrorMessage('Please enter a first name.');
      firstNameInputRef.current?.focus();
      return;
    }

    isSubmittingRef.current = true;
    setErrorMessage(null);
    setIsSaving(true);
    try {
      let resolvedAvatarUrl = avatarUrl;
      if (stagedAvatar !== null) {
        resolvedAvatarUrl = await onUploadAvatar(stagedAvatar.blob, stagedAvatar.mimeType);
        setAvatarUrl(resolvedAvatarUrl);
        setStagedAvatar(null);
      }
      const trimmedTag = lastNameOrTag.trim();
      await onSubmit({
        firstName: trimmedFirstName,
        lastNameOrTag: trimmedTag.length > 0 ? trimmedTag : null,
        avatarUrl: resolvedAvatarUrl,
        pinnedContext: pinnedContext.trim(),
      });
      onClose();
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to save friend. Please try again.',
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  }

  const previewFriendId = initialFriend?.id ?? 'new-friend-preview';
  let submitLabel = isEditMode ? 'Save changes' : 'Add friend';
  if (isSaving) {
    submitLabel = 'Saving…';
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onClose();
        }
      }}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="friend-modal-title"
      >
        <div className={styles.headerRow}>
          <h2 id="friend-modal-title" className={`serif-heading ${styles.title}`}>
            {isEditMode ? 'Edit friend' : 'Add friend'}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close modal"
          >
            <X size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        <form className={styles.form} onSubmit={handleFormSubmit} noValidate>
          <FriendAvatarPicker
            key={previewFriendId}
            friendId={previewFriendId}
            firstName={firstName}
            lastNameOrTag={lastNameOrTag}
            avatarUrl={avatarUrl}
            isDisabled={isBusy}
            onStageAvatar={(nextStaged, nextUrl) => {
              setStagedAvatar(nextStaged);
              setAvatarUrl(nextUrl);
            }}
            onProcessingChange={setIsProcessingAvatar}
            onError={setErrorMessage}
          />

          <div className="field-group">
            <label htmlFor="friend-first-name-input" className="field-label">
              First name *
            </label>
            <input
              ref={firstNameInputRef}
              id="friend-first-name-input"
              type="text"
              className="text-input"
              placeholder="e.g., Alex"
              value={firstName}
              onChange={(event) => {
                setFirstName(event.target.value);
                if (errorMessage !== null) {
                  setErrorMessage(null);
                }
              }}
              aria-invalid={errorMessage !== null && firstName.trim().length === 0}
              aria-describedby={errorMessage !== null ? 'friend-form-error' : undefined}
              required
              autoFocus
              disabled={isBusy}
            />
          </div>

          <div className="field-group">
            <label htmlFor="friend-tag-input" className="field-label">
              Last name or context tag
            </label>
            <input
              id="friend-tag-input"
              type="text"
              className="text-input"
              placeholder="e.g., Chen or Running club"
              value={lastNameOrTag}
              onChange={(event) => setLastNameOrTag(event.target.value)}
              disabled={isBusy}
            />
            <span className="field-hint">
              Helps distinguish friends who share the same first name.
            </span>
          </div>

          <div className="field-group">
            <label htmlFor="friend-pinned-context-input" className="field-label">
              Pinned context
            </label>
            <textarea
              id="friend-pinned-context-input"
              className="text-area"
              rows={3}
              placeholder="Partner, workplace, dietary notes, kids, gift ideas…"
              value={pinnedContext}
              onChange={(event) => setPinnedContext(event.target.value)}
              disabled={isBusy}
            />
          </div>

          {errorMessage !== null ? (
            <p id="friend-form-error" className="field-error" role="alert">
              {errorMessage}
            </p>
          ) : null}

          <div className={styles.footerActions}>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={isBusy}>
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
