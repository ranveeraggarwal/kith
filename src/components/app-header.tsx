/**
 * @fileoverview Shared sticky top header with Kith wordmark, optional Google
 * Drive sync status control, and theme switcher.
 */

'use client';

import Link from 'next/link';
import type { ReactElement } from 'react';

import { DriveSyncControl } from '@/components/drive-sync-control';
import { InfoButton } from '@/components/info-button';
import { usePrivacyMode } from '@/components/privacy-context';
import { PrivacyToggle } from '@/components/privacy-toggle';
import { ThemeToggle } from '@/components/theme-toggle';

import styles from './app-header.module.css';

/**
 * Renders the top navigation header shared across Kith views.
 */
export function AppHeader(): ReactElement {
  const { isPrivacyMode } = usePrivacyMode();

  return (
    <>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.brandLink} aria-label="Kith home">
            <span className={styles.brandLockup}>
              <span className={`serif-heading ${styles.brandWordmark}`}>Kith</span>
              <span className={styles.brandTagline}>Relationship journal</span>
            </span>
          </Link>

          <nav className={styles.actions} aria-label="Sync and display">
            <PrivacyToggle />
            <DriveSyncControl />
            <InfoButton />
            <ThemeToggle />
          </nav>
        </div>
      </header>

      {isPrivacyMode ? (
        <div className={styles.privacyBanner}>
          <p
            id="privacy-readonly-hint"
            className={styles.privacyBannerInner}
            role="status"
          >
            Privacy mode is on — text is scrambled. Turn off privacy mode to edit.
          </p>
        </div>
      ) : null}
    </>
  );
}
