/**
 * @fileoverview Info modal / bottom sheet explaining what Kith is, how local
 * storage and Google Drive sync work, and how to self-host from GitHub.
 */

'use client';

import { Cloud, Code2, ExternalLink, HardDrive, Heart, X } from 'lucide-react';
import type { ReactElement } from 'react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';

import { useModalDialog } from '@/lib/use-modal-dialog';

import styles from './info-modal.module.css';

/** Canonical GitHub repository URL for self-hosting Kith. */
export const KITH_GITHUB_URL = 'https://github.com/ranveeraggarwal/kith';

/** Props for the InfoModal component. */
export interface InfoModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function InfoModalContent({ onClose }: { onClose: () => void }): ReactElement {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const doneButtonRef = useRef<HTMLButtonElement | null>(null);

  useModalDialog({
    isOpen: true,
    onClose,
    containerRef: sheetRef,
    initialFocusRef: doneButtonRef,
  });

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={sheetRef}
        id="info-modal"
        tabIndex={-1}
        className="modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="info-modal-title"
      >
        <div className={styles.headerRow}>
          <div className={styles.titleLockup}>
            <p className={styles.eyebrow}>About Kith</p>
            <h2 id="info-modal-title" className={`serif-heading ${styles.title}`}>
              A little notebook for your friends
            </h2>
          </div>
          <button
            id="info-close-button"
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close info modal"
          >
            <X size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        <ul className={styles.sectionList} aria-label="How Kith works">
          <li className={styles.sectionItem}>
            <span className={styles.sectionIcon} aria-hidden="true">
              <Heart size={18} strokeWidth={1.85} />
            </span>
            <div className={styles.sectionCopy}>
              <h3 className={styles.sectionTitle}>What is this thing?</h3>
              <p className={styles.sectionDesc}>
                A little notebook for your friends. Jot down what&apos;s new after a hangout so
                you remember it next time.
              </p>
            </div>
          </li>

          <li className={styles.sectionItem}>
            <span className={styles.sectionIcon} aria-hidden="true">
              <HardDrive size={18} strokeWidth={1.85} />
            </span>
            <div className={styles.sectionCopy}>
              <h3 className={styles.sectionTitle}>How does it work?</h3>
              <p className={styles.sectionDesc}>
                Saved right in your browser. No account needed, works offline, and you can export
                a backup anytime.
              </p>
            </div>
          </li>

          <li className={styles.sectionItem}>
            <span className={styles.sectionIcon} aria-hidden="true">
              <Cloud size={18} strokeWidth={1.85} />
            </span>
            <div className={styles.sectionCopy}>
              <h3 className={styles.sectionTitle}>How does sync work?</h3>
              <p className={styles.sectionDesc}>
                Connect Google Drive to sync across devices. Your notes stay encrypted in a hidden
                folder in your own Drive.
              </p>
            </div>
          </li>

          <li className={styles.sectionItem}>
            <span className={styles.sectionIcon} aria-hidden="true">
              <Code2 size={18} strokeWidth={1.85} />
            </span>
            <div className={styles.sectionCopy}>
              <h3 className={styles.sectionTitle}>Want to self-host it?</h3>
              <p className={styles.sectionDesc}>
                Rather run your own copy? Grab the code on GitHub and deploy it on Vercel in
                minutes.
              </p>
              <a
                id="info-github-link"
                href={KITH_GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.repoLink}
              >
                <span>github.com/ranveeraggarwal/kith</span>
                <ExternalLink size={14} strokeWidth={2} aria-hidden="true" />
              </a>
            </div>
          </li>
        </ul>

        <div className={styles.footerActions}>
          <button
            ref={doneButtonRef}
            id="info-done-button"
            type="button"
            className={`btn btn-primary ${styles.doneBtn}`}
            onClick={onClose}
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Renders the Kith info modal / bottom sheet in a portal when open.
 */
export function InfoModal({ isOpen, onClose }: InfoModalProps): ReactElement | null {
  if (!isOpen || typeof document === 'undefined') {
    return null;
  }
  return createPortal(<InfoModalContent onClose={onClose} />, document.body);
}
