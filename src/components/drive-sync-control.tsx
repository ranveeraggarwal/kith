/**
 * @fileoverview Header control displaying local-only backup menu or Google
 * Drive (`appDataFolder`) connection, live sync status, and conflict modal.
 */

'use client';

import {
  AlertCircle,
  Check,
  Cloud,
  CloudOff,
  HardDrive,
  RefreshCw,
} from 'lucide-react';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { DriveAccountConflictModal } from '@/components/drive-account-conflict-modal';
import { DriveBackupRow, DriveSyncPopover } from '@/components/drive-sync-popover';
import { usePrivacyMode } from '@/components/privacy-context';
import { buildGoogleConnectPath } from '@/lib/auth/redirect';
import { getDriveSyncManager, getLocalJournalRepository } from '@/lib/data/get-repository';
import type { SyncStateSnapshot } from '@/lib/drive/journal-types';

import styles from './drive-sync-control.module.css';

const SERVER_SNAPSHOT: SyncStateSnapshot = {
  configured: false,
  connected: false,
  email: null,
  sub: null,
  status: 'local',
  lastSyncedAt: null,
  errorMessage: null,
  hasPendingChanges: false,
  accountConflict: null,
  storageWarning: null,
};

function subscribeSync(listener: () => void): () => void {
  return getDriveSyncManager().subscribe(listener);
}

function getClientSyncSnapshot(): SyncStateSnapshot {
  return getDriveSyncManager().getSnapshot();
}

function getServerSyncSnapshot(): SyncStateSnapshot {
  return SERVER_SNAPSHOT;
}

function getStatusLabel(snapshot: SyncStateSnapshot): string {
  if (snapshot.status === 'syncing') {
    return 'Syncing…';
  }
  if (snapshot.status === 'offline') {
    return 'Offline';
  }
  if (snapshot.status === 'corrupted') {
    return 'Needs recovery';
  }
  if (snapshot.status === 'account-conflict') {
    return 'Confirm sync';
  }
  if (snapshot.status === 'error') {
    return 'Sync error';
  }
  if (snapshot.hasPendingChanges) {
    return 'Pending…';
  }
  return 'Synced';
}

function getSyncButtonStatusClass(snapshot: SyncStateSnapshot, isErrorLike: boolean): string {
  if (isErrorLike) {
    return styles.syncButtonError;
  }
  if (snapshot.status === 'synced' && !snapshot.hasPendingChanges) {
    return styles.syncButtonSynced;
  }
  return '';
}

function renderSyncStatusIcon(snapshot: SyncStateSnapshot, isErrorLike: boolean): ReactElement {
  if (snapshot.status === 'syncing') {
    return <RefreshCw size={16} strokeWidth={1.9} className={styles.spin} aria-hidden="true" />;
  }
  if (snapshot.status === 'offline') {
    return <CloudOff size={16} strokeWidth={1.8} aria-hidden="true" />;
  }
  if (isErrorLike) {
    return <AlertCircle size={16} strokeWidth={1.8} aria-hidden="true" />;
  }
  return <Check size={16} strokeWidth={2.2} aria-hidden="true" />;
}

/** Renders local-only backup tools or Google Drive sync controls in the header. */
export function DriveSyncControl(): ReactElement {
  const { isPrivacyMode } = usePrivacyMode();
  const syncManager = getDriveSyncManager();
  const localRepo = getLocalJournalRepository();
  const snapshot = useSyncExternalStore(
    subscribeSync,
    getClientSyncSnapshot,
    getServerSyncSnapshot,
  );
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    void syncManager.initialize();
  }, [syncManager]);

  useEffect(() => {
    if (!isMenuOpen) {
      return undefined;
    }
    function handleOutsideClick(event: MouseEvent): void {
      if (
        containerRef.current !== null &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setIsMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setIsMenuOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMenuOpen]);

  function handleConnectDrive(): void {
    const requestedPath = `${window.location.pathname}${window.location.search}`;
    window.location.assign(buildGoogleConnectPath(requestedPath, window.location.origin));
  }

  async function handleExportJson(): Promise<void> {
    setBackupNotice(null);
    try {
      const json = await localRepo.exportJournalJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `kith-journal-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setBackupNotice('Exported JSON backup.');
    } catch (error: unknown) {
      setBackupNotice(error instanceof Error ? error.message : 'Could not export backup.');
    }
  }

  async function handleDisconnect(wipeLocal: boolean): Promise<void> {
    if (wipeLocal && isPrivacyMode) {
      return;
    }
    setIsBusy(true);
    try {
      await syncManager.disconnectDrive({ wipeLocal });
      setIsMenuOpen(false);
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRecoverCorrupted(): Promise<void> {
    setIsBusy(true);
    try {
      await syncManager.recoverCorruptedJournal();
    } finally {
      setIsBusy(false);
    }
  }

  if (!snapshot.configured) {
    return (
      <div ref={containerRef} className={styles.wrapper}>
        <button
          ref={triggerRef}
          id="drive-status-badge"
          type="button"
          className={styles.localBadge}
          onClick={() => setIsMenuOpen((open) => !open)}
          aria-expanded={isMenuOpen}
          aria-haspopup="dialog"
          title="Saved locally in this browser. Click to export or import a JSON backup."
        >
          <HardDrive size={14} strokeWidth={1.8} aria-hidden="true" />
          <span>Local</span>
        </button>

        {isMenuOpen ? (
          <div className={styles.popover} role="dialog" aria-label="Local journal storage">
            <div className={styles.popoverHeader}>
              <span className={styles.popoverTitle}>Local Browser Storage</span>
            </div>
            <p className={styles.popoverMeta}>
              Your journal is stored locally in this browser. Export a JSON backup anytime to keep a
              portable copy.
            </p>
            {snapshot.storageWarning !== null ? (
              <p className={styles.popoverError} role="alert">{snapshot.storageWarning}</p>
            ) : null}
            {backupNotice !== null ? (
              <p className={styles.popoverMeta} role="status">{backupNotice}</p>
            ) : null}
            <div className={styles.popoverActions}>
              <DriveBackupRow
                isPrivacyMode={isPrivacyMode}
                onExportJson={handleExportJson}
                onImportJson={(raw) => localRepo.importJournalJson(raw)}
                onNotice={setBackupNotice}
              />
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (!snapshot.connected) {
    const needsReauth = snapshot.status === 'reauth-required';
    const connectLabel = needsReauth ? 'Reconnect Drive' : 'Connect Google Drive';
    return (
      <button
        id="connect-drive-button"
        type="button"
        className={`${styles.connectLink} ${needsReauth ? styles.syncButtonError : ''}`}
        onClick={handleConnectDrive}
        aria-label={connectLabel}
        title="Connect Google Drive for multi-device sync (stored in Kith's hidden appDataFolder)"
      >
        <Cloud size={16} strokeWidth={1.8} aria-hidden="true" />
        <span className={styles.buttonLabel}>{connectLabel}</span>
      </button>
    );
  }

  const label = getStatusLabel(snapshot);
  const isErrorLike =
    snapshot.status === 'error' ||
    snapshot.status === 'corrupted' ||
    snapshot.status === 'account-conflict';
  const statusClass = getSyncButtonStatusClass(snapshot, isErrorLike);
  let syncButtonTitle = label;
  if (isPrivacyMode) {
    syncButtonTitle = `Google Drive — ${label}`;
  } else if (snapshot.email !== null) {
    syncButtonTitle = `Google Drive (${snapshot.email}) — ${label}`;
  }

  return (
    <>
      <div ref={containerRef} className={styles.wrapper}>
        <button
          ref={triggerRef}
          id="drive-sync-button"
          type="button"
          className={`${styles.syncButton} ${statusClass}`}
          onClick={() => setIsMenuOpen((open) => !open)}
          aria-expanded={isMenuOpen}
          aria-haspopup="dialog"
          aria-label={`Google Drive sync: ${label}`}
          title={syncButtonTitle}
        >
          {renderSyncStatusIcon(snapshot, isErrorLike)}
          <span className={styles.buttonLabel}>{label}</span>
        </button>

        {isMenuOpen ? (
          <DriveSyncPopover
            snapshot={snapshot}
            isBusy={isBusy}
            isPrivacyMode={isPrivacyMode}
            backupNotice={backupNotice}
            onSyncNow={() => {
              void syncManager.syncNow();
            }}
            onRecoverCorrupted={handleRecoverCorrupted}
            onDisconnect={handleDisconnect}
            onExportJson={handleExportJson}
            onImportJson={(raw) => localRepo.importJournalJson(raw)}
            onNotice={setBackupNotice}
          />
        ) : null}
      </div>

      {snapshot.accountConflict !== null && !isPrivacyMode ? (
        <DriveAccountConflictModal
          conflict={snapshot.accountConflict}
          onResolve={(strategy) => syncManager.resolveAccountConflict(strategy)}
          onDisconnect={() => syncManager.disconnectDrive({ wipeLocal: false })}
        />
      ) : null}
    </>
  );
}
