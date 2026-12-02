/**
 * @fileoverview Confirmation modal shown when connecting Google Drive while
 * local journal entries exist or when switching Google accounts, preventing
 * silent cross-account data merging.
 */

'use client';

import type { ReactElement } from 'react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { usePrivacyMode } from '@/components/privacy-context';
import type { AccountConflictInfo } from '@/lib/drive/journal-types';
import { useModalDialog } from '@/lib/use-modal-dialog';

import styles from './drive-sync-control.module.css';

/** Props for `DriveAccountConflictModal`. */
export interface DriveAccountConflictModalProps {
  conflict: AccountConflictInfo;
  onResolve: (strategy: 'merge' | 'replace-local') => Promise<void>;
  onDisconnect: () => Promise<void>;
}

/** Prompts the user before merging or replacing local journal data on account connect/switch. */
export function DriveAccountConflictModal({
  conflict,
  onResolve,
  onDisconnect,
}: DriveAccountConflictModalProps): ReactElement | null {
  const { isPrivacyMode } = usePrivacyMode();
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement | null>(null);

  useModalDialog({
    isOpen: !isPrivacyMode,
    disabled: isBusy,
    disableEscape: true,
    onClose: () => {
      if (!isBusy) {
        void onDisconnect();
      }
    },
    containerRef: dialogRef,
    initialFocusRef: primaryRef,
  });

  async function runAction(action: () => Promise<void>): Promise<void> {
    if (isPrivacyMode) {
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      await action();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not complete sync setup.');
    } finally {
      setIsBusy(false);
    }
  }

  if (isPrivacyMode || typeof document === 'undefined') {
    return null;
  }

  const isAccountSwitch = conflict.previousEmail !== null && conflict.previousEmail !== conflict.newEmail;
  const itemSummary = `${conflict.localFriendCount} ${conflict.localFriendCount === 1 ? 'friend' : 'friends'} and ${conflict.localNoteCount} ${conflict.localNoteCount === 1 ? 'note' : 'notes'}`;

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drive-conflict-title"
      >
        <h2 id="drive-conflict-title" className="serif-heading">
          {isAccountSwitch ? 'Switched Google Drive account' : 'Sync existing local journal?'}
        </h2>
        <p className={styles.conflictCopy}>
          {isAccountSwitch
            ? `This browser currently holds ${itemSummary} previously synced with ${conflict.previousEmail}. You are now signed in as ${conflict.newEmail}.`
            : `This browser already holds ${itemSummary}. Choose how to sync with ${conflict.newEmail} (stored in Kith's hidden Google Drive appDataFolder).`}
        </p>

        {error !== null ? (
          <p className={styles.popoverError} role="alert">
            {error}
          </p>
        ) : null}

        <div className={styles.conflictActions}>
          <button
            ref={primaryRef}
            id="drive-conflict-merge-button"
            type="button"
            className="btn btn-primary"
            disabled={isBusy}
            onClick={() => {
              void runAction(() => onResolve('merge'));
            }}
          >
            Merge local journal into {conflict.newEmail}
          </button>
          <button
            id="drive-conflict-replace-button"
            type="button"
            className="btn btn-secondary"
            disabled={isBusy}
            onClick={() => {
              void runAction(() => onResolve('replace-local'));
            }}
          >
            Replace this device with {conflict.newEmail}&apos;s Drive
          </button>
          <button
            id="drive-conflict-cancel-button"
            type="button"
            className="btn btn-ghost"
            disabled={isBusy}
            onClick={() => {
              void runAction(onDisconnect);
            }}
          >
            Cancel &amp; stay local
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
