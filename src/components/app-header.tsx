/**
 * @fileoverview Shared sticky top header with Kith wordmark, theme toggle,
 * sign-out button, and optional Local Preview Mode banner.
 */

'use client';

import { LogOut } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { PreviewModeBanner } from '@/components/preview-mode-banner';
import { ThemeToggle } from '@/components/theme-toggle';
import type { SessionUser } from '@/lib/types';

import styles from './app-header.module.css';

/** Props for the AppHeader component. */
export interface AppHeaderProps {
  user: SessionUser | null;
  onSignOut: () => Promise<void> | void;
  isSigningOut?: boolean;
}

/**
 * Renders the top navigation header shared by Kith authenticated views.
 */
export function AppHeader({
  user,
  onSignOut,
  isSigningOut = false,
}: AppHeaderProps): ReactElement {
  return (
    <>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.brandLink} aria-label="Kith home">
            <span className={`serif-heading ${styles.brandWordmark}`}>Kith</span>
            <span className={styles.brandTagline}>Relationship journal</span>
          </Link>

          <nav className={styles.actions} aria-label="Account and display">
            {user !== null ? (
              <span className={styles.userEmail} title={user.email}>
                {user.email}
              </span>
            ) : null}

            <ThemeToggle />

            <button
              id="sign-out-button"
              type="button"
              className={styles.signOutButton}
              onClick={() => {
                void onSignOut();
              }}
              disabled={isSigningOut}
              title="Sign out"
            >
              <LogOut size={16} strokeWidth={1.8} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </nav>
        </div>
      </header>

      {user !== null && user.isPreviewMode ? (
        <div className={styles.previewBannerWrap}>
          <PreviewModeBanner />
        </div>
      ) : null}
    </>
  );
}
