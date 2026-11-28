/**
 * @fileoverview Static Privacy Policy page for Kith explaining local-first
 * IndexedDB storage and optional Google Drive (`drive.file`) synchronization.
 */

import Link from 'next/link';
import type { ReactElement } from 'react';

import { AppHeader } from '@/components/app-header';

/** Renders Kith's Privacy Policy (required for Google OAuth consent verification). */
export default function PrivacyPage(): ReactElement {
  return (
    <>
      <AppHeader />
      <main className="journal-shell" style={{ paddingBlock: '32px', maxWidth: '680px' }}>
        <article style={{ display: 'flex', flexDirection: 'column', gap: '16px', lineHeight: 1.65 }}>
          <h1 className="serif-heading">Privacy Policy</h1>
          <p>
            <strong>Kith</strong> is a local-first personal friendship journal with zero server-side
            database. We do not store, inspect, analyze, or sell your friends, notes, or photos on
            any Kith server.
          </p>
          <h2 className="serif-heading">Local Browser Storage</h2>
          <p>
            By default, all friends, notes, avatars, and drafts are saved exclusively in your
            browser&apos;s IndexedDB and localStorage. You can export or import a portable JSON
            backup anytime.
          </p>
          <h2 className="serif-heading">Optional Google Drive Sync</h2>
          <p>
            If you choose to connect Google Drive, Kith requests only the non-sensitive{' '}
            <code>drive.file</code> scope (plus <code>openid email</code> to display your connected
            account). Kith can access only the files it creates inside your own{' '}
            <code>Kith Journal/</code> folder (<code>journal.json</code> and <code>avatars/</code>).
            Your browser syncs directly with Google Drive; Kith&apos;s server only seals your OAuth
            refresh token inside an encrypted HTTP-only cookie to mint short-lived access tokens.
          </p>
          <p>
            Note that <code>Kith Journal/journal.json</code> is stored as readable JSON in your
            Google Drive (not end-to-end encrypted), governed by your Google account&apos;s security
            and privacy controls. You can disconnect Google Drive—and optionally erase local browser
            data—at any time from the header menu, or revoke access in your Google Account settings.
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
