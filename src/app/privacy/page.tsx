/**
 * @fileoverview Static Privacy Policy page for Kith explaining local-first
 * IndexedDB storage and optional Google Drive (`drive.appdata`) synchronization.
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
            <code>drive.appdata</code> scope (plus <code>openid email</code> to display your
            connected account). Kith stores your synced data exclusively inside Google Drive&apos;s
            hidden, app-private <code>appDataFolder</code>—invisible in the Drive UI, excluded from
            Drive search, and inaccessible to other apps or AI agents. Your browser syncs directly
            with Google Drive; Kith&apos;s server only seals your OAuth refresh token inside an
            encrypted HTTP-only cookie to mint short-lived access tokens.
          </p>
          <p>
            Before upload, Kith wraps your synced journal and avatar binaries in AES-256-GCM
            envelopes with a fresh random per-file key so Kith never writes readable friend names or
            notes into Drive (note: because the per-file key is stored inside the envelope for
            passwordless multi-device sync, this is not passphrase-based zero-knowledge E2EE against
            Google itself). If you previously used an older version of Kith that created a visible{' '}
            <code>Kith Journal/</code> folder, Kith no longer holds permission to read or remove
            visible Drive folders—you can import its <code>journal.json</code> via{' '}
            <strong>Import JSON backup</strong> on a new browser or delete that old folder manually
            in Google Drive once synced. You can disconnect Google Drive—and optionally erase local
            browser data—at any time from the header menu, or revoke access in your Google Account
            settings.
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
