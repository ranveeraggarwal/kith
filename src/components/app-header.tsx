/**
 * @fileoverview Shared sticky top header with Kith wordmark, optional Google
 * Drive sync status control, and theme switcher.
 */

'use client';

import Link from 'next/link';
import type { ReactElement } from 'react';

import { DriveSyncControl } from '@/components/drive-sync-control';
import { ThemeToggle } from '@/components/theme-toggle';

import styles from './app-header.module.css';

/**
 * Renders the top navigation header shared across Kith views.
 */
export function AppHeader(): ReactElement {
  return (
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <Link href="/" className={styles.brandLink} aria-label="Kith home">
          <span className={styles.brandLockup}>
            <span className={`serif-heading ${styles.brandWordmark}`}>Kith</span>
            <span className={styles.brandTagline}>Relationship journal</span>
          </span>
        </Link>

        <nav className={styles.actions} aria-label="Sync and display">
          <DriveSyncControl />
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
