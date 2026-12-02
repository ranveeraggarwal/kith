/**
 * @fileoverview Popover UI for Kith's local-only backup tools and connected
 * Google Drive sync menu (sync status, key-in-envelope disclosure,
 * corrupted-file recovery, JSON export/import, and two-option disconnect/wipe).
 */

'use client';

import { Download, LogOut, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { ChangeEvent, ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';

import type { SyncStateSnapshot } from '@/lib/drive/journal-types';

import styles from './drive-sync-control.module.css';

const MAX_IMPORT_FILE_BYTES = 50 * 1024 * 1024;

function formatLastSynced(iso: string | null): string {
  if (iso === null) {
    return 'Not synced yet';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Synced';
  }
  return `Last synced ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/** Props for `DriveBackupRow`. */
export interface DriveBackupRowProps {
  isPrivacyMode?: boolean;
  onExportJson: () => Promise<void>;
  onImportJson: (rawJson: string) => Promise<{ friendCount: number; noteCount: number }>;
  onNotice: (message: string | null) => void;
}

/** Portable JSON export and import buttons available in both local and Drive modes. */
export function DriveBackupRow({
  isPrivacyMode = false,
  onExportJson,
  onImportJson,
  onNotice,
}: DriveBackupRowProps): ReactElement {
  const importInputRef = useRef<HTMLInputElement | null>(null);

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    if (isPrivacyMode) {
      return;
    }
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) {
      return;
    }
    onNotice(null);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      onNotice('Backup file is larger than 50 MB.');
      return;
    }
    try {
      const summary = await onImportJson(await file.text());
      onNotice(`Imported backup (${summary.friendCount} friends, ${summary.noteCount} notes).`);
    } catch (error: unknown) {
      onNotice(error instanceof Error ? error.message : 'Could not import backup file.');
    }
  }

  return (
    <div className={styles.backupRow}>
      <button
        id="export-journal-button"
        type="button"
        className={`btn btn-ghost ${styles.backupBtn}`}
        onClick={() => {
          void onExportJson();
        }}
      >
        <Download size={14} strokeWidth={1.8} aria-hidden="true" />
        <span>Export JSON</span>
      </button>
      <button
        id="import-journal-button"
        type="button"
        className={`btn btn-ghost ${styles.backupBtn}`}
        disabled={isPrivacyMode}
        title={isPrivacyMode ? 'Turn off privacy mode to import' : undefined}
        aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
        onClick={() => {
          if (isPrivacyMode) {
            return;
          }
          importInputRef.current?.click();
        }}
      >
        <Upload size={14} strokeWidth={1.8} aria-hidden="true" />
        <span>Import JSON</span>
      </button>
      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          void handleFileChange(event);
        }}
      />
    </div>
  );
}

/** Props for `DriveSyncPopover`. */
export interface DriveSyncPopoverProps {
  snapshot: SyncStateSnapshot;
  isBusy: boolean;
  isPrivacyMode?: boolean;
  backupNotice: string | null;
  onSyncNow: () => void;
  onRecoverCorrupted: () => Promise<void>;
  onDisconnect: (wipeLocal: boolean) => Promise<void>;
  onExportJson: () => Promise<void>;
  onImportJson: (rawJson: string) => Promise<{ friendCount: number; noteCount: number }>;
  onNotice: (message: string | null) => void;
}

/** Connected Google Drive sync details popover with envelope disclosure and disconnect choices. */
export function DriveSyncPopover({
  snapshot,
  isBusy,
  isPrivacyMode = false,
  backupNotice,
  onSyncNow,
  onRecoverCorrupted,
  onDisconnect,
  onExportJson,
  onImportJson,
  onNotice,
}: DriveSyncPopoverProps): ReactElement {
  const [showDisconnectChoices, setShowDisconnectChoices] = useState<boolean>(false);
  const keepLocalBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (showDisconnectChoices) {
      keepLocalBtnRef.current?.focus();
    }
  }, [showDisconnectChoices]);

  const displayedEmail = isPrivacyMode ? 'Hidden in privacy mode' : snapshot.email;

  return (
    <div className={styles.popover} role="dialog" aria-label="Google Drive sync settings">
      <div className={styles.popoverHeader}>
        <span className={styles.popoverTitle}>Google Drive Sync</span>
        {displayedEmail !== null ? (
          <span
            className={styles.popoverEmail}
            title={isPrivacyMode ? undefined : displayedEmail}
          >
            {displayedEmail}
          </span>
        ) : null}
      </div>

      <p className={styles.popoverMeta}>
        Stored in Kith&apos;s hidden Google Drive <strong>appDataFolder</strong> (invisible in Drive
        UI, isolated from other apps, wrapped in per-file AES-256-GCM envelopes with a random key
        in each envelope for passwordless sync). {formatLastSynced(snapshot.lastSyncedAt)}.
      </p>

      {snapshot.storageWarning !== null ? (
        <p className={styles.popoverError} role="alert">{snapshot.storageWarning}</p>
      ) : null}
      {snapshot.errorMessage !== null ? (
        <p className={styles.popoverError} role="alert">{snapshot.errorMessage}</p>
      ) : null}
      {backupNotice !== null ? (
        <p className={styles.popoverMeta} role="status">{backupNotice}</p>
      ) : null}

      <div className={styles.popoverActions}>
        {snapshot.status === 'corrupted' ? (
          <button
            id="recover-drive-button"
            type="button"
            className={`btn btn-primary ${styles.popoverActionBtn}`}
            disabled={isBusy}
            onClick={() => {
              void onRecoverCorrupted();
            }}
          >
            Quarantine broken file &amp; push local copy
          </button>
        ) : null}

        <button
          id="sync-now-button"
          type="button"
          className={`btn btn-secondary ${styles.popoverActionBtn}`}
          onClick={onSyncNow}
          disabled={snapshot.status === 'syncing' || snapshot.status === 'offline' || isBusy}
        >
          <RefreshCw
            size={15}
            strokeWidth={1.9}
            className={snapshot.status === 'syncing' ? styles.spin : undefined}
            aria-hidden="true"
          />
          <span>{snapshot.status === 'syncing' ? 'Syncing…' : 'Sync now'}</span>
        </button>

        <DriveBackupRow
          isPrivacyMode={isPrivacyMode}
          onExportJson={onExportJson}
          onImportJson={onImportJson}
          onNotice={onNotice}
        />

        {!showDisconnectChoices ? (
          <button
            id="disconnect-drive-button"
            type="button"
            className={`btn btn-ghost ${styles.popoverActionBtn}`}
            onClick={() => setShowDisconnectChoices(true)}
            disabled={isBusy}
          >
            <LogOut size={15} strokeWidth={1.8} aria-hidden="true" />
            <span>Disconnect Google Drive</span>
          </button>
        ) : (
          <div className={styles.disconnectBox}>
            <p className={styles.popoverMeta}>Keep local copy on this device or erase it?</p>
            <button
              ref={keepLocalBtnRef}
              id="disconnect-keep-local-button"
              type="button"
              className={`btn btn-secondary ${styles.popoverActionBtn}`}
              disabled={isBusy}
              onClick={() => {
                void onDisconnect(false);
              }}
            >
              <LogOut size={14} strokeWidth={1.8} aria-hidden="true" />
              <span>Disconnect (keep local copy)</span>
            </button>
            <button
              id="disconnect-wipe-local-button"
              type="button"
              className={`btn btn-danger ${styles.popoverActionBtn}`}
              disabled={isBusy || isPrivacyMode}
              title={
                isPrivacyMode
                  ? 'Turn off privacy mode to erase local data'
                  : undefined
              }
              aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
              onClick={() => {
                if (isPrivacyMode) {
                  return;
                }
                void onDisconnect(true);
              }}
            >
              <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
              <span>Disconnect &amp; erase this device</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
