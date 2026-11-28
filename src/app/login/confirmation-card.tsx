/**
 * @fileoverview Post-submit Magic Link confirmation card for the `/login`
 * screen, supporting both live Supabase email delivery and Local Preview Mode.
 */

'use client';

import { MailCheck, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';

import styles from './login.module.css';

/** Props for `ConfirmationCard`. */
export interface ConfirmationCardProps {
  email: string;
  isPreviewMode: boolean;
  completingPreview: boolean;
  onOpenSimulatedLink: () => void;
  onResetEmail: () => void;
}

/** Renders the magic-link sent confirmation card and preview sign-in action. */
export function ConfirmationCard({
  email,
  isPreviewMode,
  completingPreview,
  onOpenSimulatedLink,
  onResetEmail,
}: ConfirmationCardProps): ReactNode {
  return (
    <div className={styles.confirmationBox} role="status" aria-live="polite">
      <div className={styles.confirmationIcon} aria-hidden="true">
        <MailCheck size={22} strokeWidth={1.85} />
      </div>
      <h2 className={`serif-heading ${styles.confirmationHeading}`}>
        {isPreviewMode ? 'Your magic link is ready' : 'Check your inbox'}
      </h2>
      <p className={styles.confirmationBody}>
        {isPreviewMode ? (
          <>
            Local Preview Mode prepared a simulated sign-in link for{' '}
            <span className={styles.emailHighlight}>{email}</span>.
          </>
        ) : (
          <>
            We sent a one-time sign-in link to{' '}
            <span className={styles.emailHighlight}>{email}</span>. Open it on this device to
            continue.
          </>
        )}
      </p>
      <div className={styles.confirmationActions}>
        {isPreviewMode && (
          <button
            id="demo-magic-link-button"
            type="button"
            className={`btn btn-primary ${styles.fullWidthButton}`}
            onClick={onOpenSimulatedLink}
            disabled={completingPreview}
          >
            <Sparkles size={17} aria-hidden="true" />
            {completingPreview ? 'Opening journal…' : 'Open Simulated Magic Link'}
          </button>
        )}
        <button
          type="button"
          className={`btn btn-ghost ${styles.fullWidthButton}`}
          onClick={onResetEmail}
          disabled={completingPreview}
        >
          Use a different email
        </button>
      </div>
    </div>
  );
}
