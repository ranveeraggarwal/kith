/**
 * @fileoverview Modal form for creating or editing a friend profile with
 * client-side 256px avatar resizing and optional pinned context.
 */

'use client';

import { Camera, Trash2, X } from 'lucide-react';
import {
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
  useEffect,
  useState,
} from 'react';

import { FriendAvatar } from '@/components/friend-avatar';
import { resizeAvatarImage } from '@/lib/avatar-image';
import type { Friend, UpsertFriendInput } from '@/lib/types';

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
 * editing a friend profile.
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
  const [isUploadingAvatar, setIsUploadingAvatar] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isEditMode = initialFriend !== null;

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setFirstName(initialFriend?.firstName ?? '');
    setLastNameOrTag(initialFriend?.lastNameOrTag ?? '');
    setPinnedContext(initialFriend?.pinnedContext ?? '');
    setAvatarUrl(initialFriend?.avatarUrl ?? null);
    setErrorMessage(null);
    setIsUploadingAvatar(false);
    setIsSaving(false);
  }, [isOpen, initialFriend]);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !isSaving) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) {
    return null;
  }

  const handleAvatarFileChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    setErrorMessage(null);
    setIsUploadingAvatar(true);

    try {
      const resized = await resizeAvatarImage(file);
      const uploadedUrl = await onUploadAvatar(resized.blob, resized.mimeType);
      setAvatarUrl(uploadedUrl);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Could not process that photo. Please try another image.';
      setErrorMessage(message);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleFormSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    const trimmedFirstName = firstName.trim();
    if (trimmedFirstName.length === 0) {
      setErrorMessage('First name is required.');
      return;
    }

    setErrorMessage(null);
    setIsSaving(true);

    const trimmedTag = lastNameOrTag.trim();
    const payload: UpsertFriendInput = {
      firstName: trimmedFirstName,
      lastNameOrTag: trimmedTag.length > 0 ? trimmedTag : null,
      avatarUrl,
      pinnedContext: pinnedContext.trim(),
    };

    try {
      await onSubmit(payload);
      onClose();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to save friend. Please try again.';
      setErrorMessage(message);
    } finally {
      setIsSaving(false);
    }
  };

  const previewFriendId = initialFriend?.id ?? 'new-friend-preview';
  const isBusy = isSaving || isUploadingAvatar;
  let submitLabel = 'Add friend';
  if (isSaving) {
    submitLabel = 'Saving…';
  } else if (isEditMode) {
    submitLabel = 'Save changes';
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
          <div className={styles.avatarSection}>
            <FriendAvatar
              friendId={previewFriendId}
              firstName={firstName.trim() || '?'}
              lastNameOrTag={lastNameOrTag.trim() || null}
              avatarUrl={avatarUrl}
              size="lg"
            />
            <div className={styles.avatarControls}>
              <div className={styles.avatarButtons}>
                <label
                  htmlFor="friend-avatar-file-input"
                  className={`btn btn-secondary ${styles.uploadLabel}`}
                >
                  <Camera size={16} strokeWidth={1.9} aria-hidden="true" />
                  <span>
                    {isUploadingAvatar ? 'Processing…' : 'Upload photo'}
                  </span>
                </label>
                <input
                  id="friend-avatar-file-input"
                  type="file"
                  accept="image/*"
                  className={styles.hiddenFileInput}
                  disabled={isBusy}
                  onChange={(event) => {
                    void handleAvatarFileChange(event);
                  }}
                />
                {avatarUrl !== null ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={isBusy}
                    onClick={() => {
                      setAvatarUrl(null);
                    }}
                  >
                    <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                ) : null}
              </div>
              <span className="field-hint">
                Optional. Resized automatically to a crisp 256px square.
              </span>
            </div>
          </div>

          <div className="field-group">
            <label htmlFor="friend-first-name-input" className="field-label">
              First name *
            </label>
            <input
              id="friend-first-name-input"
              type="text"
              className="text-input"
              placeholder="e.g., Alex"
              value={firstName}
              onChange={(event) => {
                setFirstName(event.target.value);
              }}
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
              onChange={(event) => {
                setLastNameOrTag(event.target.value);
              }}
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
              onChange={(event) => {
                setPinnedContext(event.target.value);
              }}
              disabled={isBusy}
            />
          </div>

          {errorMessage !== null ? (
            <p className="field-error" role="alert">
              {errorMessage}
            </p>
          ) : null}

          <div className={styles.footerActions}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={isBusy}
            >
              Cancel
            </button>
            <button
              id="friend-save-button"
              type="submit"
              className="btn btn-primary"
              disabled={isBusy}
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
