/**
 * @fileoverview Header control displaying local-only status or Google Drive
 * (`Kith Journal/`) connection, live sync state, manual sync trigger, and
 * disconnect menu.
 */

'use client';

import {
  AlertCircle,
  Check,
  Cloud,
  CloudOff,
  HardDrive,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { buildGoogleConnectPath } from '@/lib/auth/redirect';
import { getDriveSyncManager } from '@/lib/data/get-repository';
import type { SyncStateSnapshot } from '@/lib/drive/journal-types';

import styles from './drive-sync-control.module.css';

const SERVER_SNAPSHOT: SyncStateSnapshot = {
  configured: false,
  connected: false,
  email: null,
  status: 'local',
  lastSyncedAt: null,
  errorMessage: null,
  hasPendingChanges: false,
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

function getStatusLabel(snapshot: SyncStateSnapshot): string {
  if (snapshot.status === 'syncing') {
    return 'Syncing…';
  }
  if (snapshot.status === 'offline') {
    return 'Offline';
  }
  if (snapshot.status === 'error') {
    return 'Sync error';
  }
  if (snapshot.hasPendingChanges) {
    return 'Pending…';
  }
  return 'Synced';
}

/** Renders the local-only indicator or Google Drive sync menu in the top header. */
export function DriveSyncControl(): ReactElement {
  const syncManager = getDriveSyncManager();
  const snapshot = useSyncExternalStore(
    subscribeSync,
    getClientSyncSnapshot,
    getServerSyncSnapshot,
  );
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);
  const [isDisconnecting, setIsDisconnecting] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void syncManager.initialize();
  }, [syncManager]);

  useEffect(() => {
    if (!isMenuOpen) {
      return undefined;
    }
    function handleOutsideClick(event: MouseEvent): void {
      if (containerRef.current !== null && !containerRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setIsMenuOpen(false);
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

  async function handleDisconnect(): Promise<void> {
    setIsDisconnecting(true);
    try {
      await syncManager.disconnectDrive();
      setIsMenuOpen(false);
    } finally {
      setIsDisconnecting(false);
    }
  }

  if (!snapshot.configured) {
    return (
      <span
        id="drive-status-badge"
        className={styles.localBadge}
        title="Saved locally in this browser. Configure Google OAuth environment variables to enable Google Drive sync."
      >
        <HardDrive size={14} strokeWidth={1.8} aria-hidden="true" />
        <span>Local</span>
      </span>
    );
  }

  if (!snapshot.connected) {
    const needsReauth = snapshot.status === 'reauth-required';
    return (
      <button
        id="connect-drive-button"
        type="button"
        className={`${styles.connectLink} ${needsReauth ? styles.syncButtonError : ''}`}
        onClick={handleConnectDrive}
        title={needsReauth ? 'Reconnect Google Drive sync' : 'Connect Google Drive for multi-device sync'}
      >
        <Cloud size={16} strokeWidth={1.8} aria-hidden="true" />
        <span className={styles.buttonLabel}>
          {needsReauth ? 'Reconnect Drive' : 'Connect Google Drive'}
        </span>
      </button>
    );
  }

  const label = getStatusLabel(snapshot);
  const statusClass =
    snapshot.status === 'error'
      ? styles.syncButtonError
      : snapshot.status === 'synced' && !snapshot.hasPendingChanges
        ? styles.syncButtonSynced
        : '';

  return (
    <div ref={containerRef} className={styles.wrapper}>
      <button
        id="drive-sync-button"
        type="button"
        className={`${styles.syncButton} ${statusClass}`}
        onClick={() => setIsMenuOpen((open) => !open)}
        aria-expanded={isMenuOpen}
        aria-haspopup="dialog"
        aria-label={`Google Drive sync: ${label}`}
        title={snapshot.email !== null ? `Google Drive (${snapshot.email}) — ${label}` : label}
      >
        {snapshot.status === 'syncing' ? (
          <RefreshCw size={16} strokeWidth={1.9} className={styles.spin} aria-hidden="true" />
        ) : snapshot.status === 'offline' ? (
          <CloudOff size={16} strokeWidth={1.8} aria-hidden="true" />
        ) : snapshot.status === 'error' ? (
          <AlertCircle size={16} strokeWidth={1.8} aria-hidden="true" />
        ) : (
          <Check size={16} strokeWidth={2.2} aria-hidden="true" />
        )}
        <span className={styles.buttonLabel}>{label}</span>
      </button>

      {isMenuOpen ? (
        <div className={styles.popover} role="dialog" aria-label="Google Drive sync settings">
          <div className={styles.popoverHeader}>
            <span className={styles.popoverTitle}>Google Drive Sync</span>
            {snapshot.email !== null ? (
              <span className={styles.popoverEmail} title={snapshot.email}>
                {snapshot.email}
              </span>
            ) : null}
          </div>

          <p className={styles.popoverMeta}>
            Stored in your private <strong>Kith Journal/</strong> folder.{' '}
            {formatLastSynced(snapshot.lastSyncedAt)}.
          </p>

          {snapshot.errorMessage !== null ? (
            <p className={styles.popoverError} role="alert">
              {snapshot.errorMessage}
            </p>
          ) : null}

          <div className={styles.popoverActions}>
            <button
              id="sync-now-button"
              type="button"
              className={`btn btn-secondary ${styles.popoverActionBtn}`}
              onClick={() => {
                void syncManager.syncNow();
              }}
              disabled={snapshot.status === 'syncing' || snapshot.status === 'offline'}
            >
              <RefreshCw
                size={15}
                strokeWidth={1.9}
                className={snapshot.status === 'syncing' ? styles.spin : undefined}
                aria-hidden="true"
              />
              <span>{snapshot.status === 'syncing' ? 'Syncing…' : 'Sync now'}</span>
            </button>

            <button
              id="disconnect-drive-button"
              type="button"
              className={`btn btn-ghost ${styles.popoverActionBtn}`}
              onClick={() => {
                void handleDisconnect();
              }}
              disabled={isDisconnecting}
            >
              <LogOut size={15} strokeWidth={1.8} aria-hidden="true" />
              <span>{isDisconnecting ? 'Disconnecting…' : 'Disconnect Google Drive'}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
