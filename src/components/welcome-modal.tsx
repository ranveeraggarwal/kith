/**
 * @fileoverview First-time user welcome modal explaining what Kith is, how
 * journal data is stored locally in IndexedDB, and offering optional Google
 * Drive (`appDataFolder`) sync.
 */

'use client';

import { Cloud, HardDrive, ShieldCheck, X } from 'lucide-react';
import type { ReactElement } from 'react';
import { useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { buildGoogleConnectPath } from '@/lib/auth/redirect';
import { getDriveSyncManager } from '@/lib/data/get-repository';
import type { SyncStateSnapshot } from '@/lib/drive/journal-types';
import { useModalDialog } from '@/lib/use-modal-dialog';

import styles from './welcome-modal.module.css';

/** Props for the WelcomeModal component. */
export interface WelcomeModalProps {
  isOpen: boolean;
  onDismiss: () => void;
}

const SERVER_SYNC_SNAPSHOT: SyncStateSnapshot = {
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
  return SERVER_SYNC_SNAPSHOT;
}

function WelcomeModalContent({ onDismiss }: { onDismiss: () => void }): ReactElement {
  const syncSnapshot = useSyncExternalStore(
    subscribeSync,
    getClientSyncSnapshot,
    getServerSyncSnapshot,
  );
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const primaryButtonRef = useRef<HTMLButtonElement | null>(null);

  useModalDialog({
    isOpen: true,
    onClose: onDismiss,
    containerRef: sheetRef,
    initialFocusRef: primaryButtonRef,
  });

  function handleConnectDrive(): void {
    onDismiss();
    const requestedPath = `${window.location.pathname}${window.location.search}`;
    window.location.assign(buildGoogleConnectPath(requestedPath, window.location.origin));
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onDismiss();
        }
      }}
    >
      <div
        ref={sheetRef}
        id="welcome-modal"
        tabIndex={-1}
        className="modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-modal-title"
      >
        <div className={styles.headerRow}>
          <div className={styles.titleLockup}>
            <p className={styles.eyebrow}>Hey there</p>
            <h2 id="welcome-modal-title" className={`serif-heading ${styles.title}`}>
              Welcome to Kith
            </h2>
          </div>
          <button
            id="welcome-close-button"
            type="button"
            className="icon-btn"
            onClick={onDismiss}
            aria-label="Close welcome modal"
          >
            <X size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        <p className={styles.intro}>
          A cozy little notebook for your friendships—jot down catch-ups and life updates so
          you&apos;re always ready for next time.
        </p>

        <ul className={styles.storageList} aria-label="How your information is stored">
          <li className={styles.storageItem}>
            <span className={styles.storageIcon} aria-hidden="true">
              <HardDrive size={18} strokeWidth={1.85} />
            </span>
            <div className={styles.storageCopy}>
              <h3 className={styles.storageTitle}>Stays on your device</h3>
              <p className={styles.storageDesc}>
                Your friends, notes, and photos live right in your browser. No account needed, no
                central database, and it works offline.
              </p>
            </div>
          </li>

          <li className={styles.storageItem}>
            <span className={styles.storageIcon} aria-hidden="true">
              {syncSnapshot.configured ? (
                <Cloud size={18} strokeWidth={1.85} />
              ) : (
                <ShieldCheck size={18} strokeWidth={1.85} />
              )}
            </span>
            <div className={styles.storageCopy}>
              <h3 className={styles.storageTitle}>
                {syncSnapshot.configured
                  ? 'Sync across devices (optional)'
                  : 'Backups whenever you want'}
              </h3>
              <p className={styles.storageDesc}>
                {syncSnapshot.configured
                  ? 'Connect Google Drive anytime to keep an encrypted copy in a hidden app-only folder inside your own Drive.'
                  : 'Running locally here—you can export or import a backup file anytime from the Local menu up top.'}
              </p>
            </div>
          </li>
        </ul>

        <div className={styles.footerActions}>
          {syncSnapshot.configured ? (
            <>
              <button
                id="welcome-stay-local-button"
                type="button"
                className={`btn btn-secondary ${styles.actionBtn}`}
                onClick={onDismiss}
              >
                Stay local for now
              </button>
              <button
                ref={primaryButtonRef}
                id="welcome-connect-drive-button"
                type="button"
                className={`btn btn-primary ${styles.actionBtn}`}
                onClick={handleConnectDrive}
              >
                <Cloud size={17} strokeWidth={1.9} aria-hidden="true" />
                <span>Connect Google Drive</span>
              </button>
            </>
          ) : (
            <button
              ref={primaryButtonRef}
              id="welcome-stay-local-button"
              type="button"
              className={`btn btn-primary ${styles.actionBtn}`}
              onClick={onDismiss}
            >
              Let&apos;s get started
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Renders the first-time user onboarding modal in a portal when active.
 */
export function WelcomeModal({ isOpen, onDismiss }: WelcomeModalProps): ReactElement | null {
  if (!isOpen || typeof document === 'undefined') {
    return null;
  }
  return createPortal(<WelcomeModalContent onDismiss={onDismiss} />, document.body);
}
