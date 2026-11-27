/**
 * @fileoverview Accessible confirmation dialog for destructive or irreversible
 * Kith actions such as deleting a friend or deleting a note.
 */

'use client';

import { type ReactElement, useEffect } from 'react';

import styles from './confirm-dialog.module.css';

/** Props for the ConfirmDialog component. */
export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  isDestructive?: boolean;
  isBusy?: boolean;
  confirmButtonId?: string;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}

/**
 * Renders a modal confirmation dialog supporting Escape-to-cancel and
 * backdrop click dismissal.
 */
export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  isDestructive = false,
  isBusy = false,
  confirmButtonId,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): ReactElement | null {
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !isBusy) {
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, isBusy, onCancel]);

  if (!isOpen) {
    return null;
  }

  const confirmClass = isDestructive ? 'btn btn-danger' : 'btn btn-primary';

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onCancel();
        }
      }}
    >
      <div
        className={`modal-sheet ${styles.dialogSheet}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-description"
      >
        <h2
          id="confirm-dialog-title"
          className={`serif-heading ${styles.title}`}
        >
          {title}
        </h2>
        <p id="confirm-dialog-description" className={styles.description}>
          {description}
        </p>
        <div className={styles.actions}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onCancel}
            disabled={isBusy}
          >
            {cancelLabel}
          </button>
          <button
            id={confirmButtonId}
            type="button"
            className={confirmClass}
            onClick={() => {
              void onConfirm();
            }}
            disabled={isBusy}
          >
            {isBusy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
