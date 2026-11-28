/**
 * @fileoverview Static Terms of Service page for Kith (used for Google OAuth
 * Brand Verification when publishing the consent screen to production).
 */

import Link from 'next/link';
import type { ReactElement } from 'react';

import { AppHeader } from '@/components/app-header';

/** Renders Kith's Terms of Service. */
export default function TermsPage(): ReactElement {
  return (
    <>
      <AppHeader />
      <main className="journal-shell" style={{ paddingBlock: '32px', maxWidth: '680px' }}>
        <article style={{ display: 'flex', flexDirection: 'column', gap: '16px', lineHeight: 1.65 }}>
          <h1 className="serif-heading">Terms of Service</h1>
          <p>
            <strong>Kith</strong> is provided as-is for personal friendship journaling. You retain
            full ownership and responsibility for all content saved in your browser or synced to
            Kith&apos;s hidden app data folder in your personal Google Drive.
          </p>
          <p>
            Because Kith operates with zero server-side database, you are responsible for keeping
            backups of important data (via Google Drive sync or JSON backup export). Browser storage
            clearing or Google Drive account changes may affect locally stored entries.
          </p>
          <p>
            <Link href="/" className="btn btn-secondary">
              Back to Kith
            </Link>
          </p>
        </article>
      </main>
    </>
  );
}
