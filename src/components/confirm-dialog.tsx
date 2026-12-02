/**
 * @fileoverview Accessible confirmation dialog for destructive or irreversible
 * Kith actions such as deleting a friend or deleting a note.
 */

'use client';

import type { ReactElement } from 'react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';

import { BottomSheetHandle } from '@/components/bottom-sheet-handle';
import { useModalDialog } from '@/lib/use-modal-dialog';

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
  errorMessage?: string | null;
  confirmButtonId?: string;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}

/**
 * Renders a modal confirmation dialog supporting focus trapping, focus
 * restoration, Escape-to-cancel, and backdrop click dismissal.
 */
export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  isDestructive = false,
  isBusy = false,
  errorMessage = null,
  confirmButtonId,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): ReactElement | null {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const isConfirmingRef = useRef<boolean>(false);

  useModalDialog({
    isOpen,
    disabled: isBusy,
    onClose: onCancel,
    containerRef: sheetRef,
  });

  if (!isOpen || typeof document === 'undefined') {
    return null;
  }

  const handleConfirmClick = async (): Promise<void> => {
    if (isBusy || isConfirmingRef.current) {
      return;
    }
    isConfirmingRef.current = true;
    try {
      await onConfirm();
    } finally {
      isConfirmingRef.current = false;
    }
  };

  const confirmClass = isDestructive ? 'btn btn-danger' : 'btn btn-primary';
  const busyLabel = isDestructive ? 'Deleting…' : 'Working…';

  return createPortal(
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
        ref={sheetRef}
        tabIndex={-1}
        className={`modal-sheet ${styles.dialogSheet}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-description"
      >
        <BottomSheetHandle sheetRef={sheetRef} onDismiss={onCancel} disabled={isBusy} />

        <h2
          id="confirm-dialog-title"
          className={`serif-heading ${styles.title}`}
        >
          {title}
        </h2>
        <p id="confirm-dialog-description" className={styles.description}>
          {description}
        </p>
        {errorMessage !== null ? (
          <p className={`field-error ${styles.errorText}`} role="alert">
            {errorMessage}
          </p>
        ) : null}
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
              void handleConfirmClick();
            }}
            disabled={isBusy}
          >
            {isBusy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
