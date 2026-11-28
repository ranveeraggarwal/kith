/**
 * @fileoverview Accessible friend avatar preview, local canvas resize staging
 * (with object URL cleanup and stale-request cancellation), and remove button.
 */

'use client';

import { Camera, Trash2 } from 'lucide-react';
import type { ChangeEvent, ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';

import { FriendAvatar } from '@/components/friend-avatar';
import { resizeAvatarImage } from '@/lib/avatar-image';

import styles from './friend-form-modal.module.css';

/** Resized avatar blob staged locally until form submission. */
export interface StagedAvatarFile {
  blob: Blob;
  mimeType: string;
}

/** Props for the FriendAvatarPicker component. */
export interface FriendAvatarPickerProps {
  friendId: string;
  firstName: string;
  lastNameOrTag: string | null;
  avatarUrl: string | null;
  isDisabled: boolean;
  onStageAvatar: (staged: StagedAvatarFile | null, nextAvatarUrl: string | null) => void;
  onProcessingChange: (isProcessing: boolean) => void;
  onError: (message: string | null) => void;
}

/**
 * Renders the avatar preview alongside accessible Upload and Remove buttons,
 * staging resized photos locally so canceled edits never orphan uploads.
 */
export function FriendAvatarPicker({
  friendId,
  firstName,
  lastNameOrTag,
  avatarUrl,
  isDisabled,
  onStageAvatar,
  onProcessingChange,
  onError,
}: FriendAvatarPickerProps): ReactElement {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const requestIdRef = useRef<number>(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);

  function revokePreviewUrl(): void {
    const stale = previewUrlRef.current;
    if (stale !== null) {
      previewUrlRef.current = null;
      window.setTimeout(() => {
        URL.revokeObjectURL(stale);
      }, 100);
    }
  }

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      revokePreviewUrl();
    };
  }, []);

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) {
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    onError(null);
    setIsProcessing(true);
    onProcessingChange(true);

    try {
      const resized = await resizeAvatarImage(file);
      if (requestIdRef.current !== requestId) {
        return;
      }
      const nextPreviewUrl = URL.createObjectURL(resized.blob);
      revokePreviewUrl();
      previewUrlRef.current = nextPreviewUrl;
      setPreviewUrl(nextPreviewUrl);
      onStageAvatar({ blob: resized.blob, mimeType: resized.mimeType }, avatarUrl);
    } catch (error: unknown) {
      if (requestIdRef.current !== requestId) {
        return;
      }
      onError(
        error instanceof Error
          ? error.message
          : 'Could not process that photo. Please try another image.',
      );
    } finally {
      if (requestIdRef.current === requestId) {
        setIsProcessing(false);
        onProcessingChange(false);
      }
    }
  }

  function handleRemove(): void {
    requestIdRef.current += 1;
    setIsProcessing(false);
    onProcessingChange(false);
    revokePreviewUrl();
    setPreviewUrl(null);
    onStageAvatar(null, null);
  }

  const displayedUrl = previewUrl ?? avatarUrl;

  return (
    <div className={styles.avatarSection}>
      <FriendAvatar
        friendId={friendId}
        firstName={firstName.trim() || '?'}
        lastNameOrTag={lastNameOrTag !== null ? lastNameOrTag.trim() || null : null}
        avatarUrl={displayedUrl}
        size="lg"
      />
      <div className={styles.avatarControls}>
        <div className={styles.avatarButtons}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isDisabled}
            onClick={() => fileInputRef.current?.click()}
          >
            <Camera size={16} strokeWidth={1.9} aria-hidden="true" />
            <span>{isProcessing ? 'Processing…' : 'Upload photo'}</span>
          </button>
          <input
            ref={fileInputRef}
            id="friend-avatar-file-input"
            type="file"
            accept="image/*"
            hidden
            tabIndex={-1}
            aria-hidden="true"
            disabled={isDisabled}
            onChange={(event) => {
              void handleFileChange(event);
            }}
          />
          {displayedUrl !== null ? (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={isDisabled}
              onClick={handleRemove}
            >
              <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
              <span>Remove</span>
            </button>
          ) : null}
        </div>
        <span className="field-hint">Optional. Cropped to fit automatically.</span>
      </div>
    </div>
  );
}
