/**
 * @fileoverview Magic Link login page supporting both live Supabase OTP
 * authentication and Local Preview Mode's simulated sign-in flow.
 */

'use client';

import { AlertCircle, BookHeart, MailCheck, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { getRepository } from '@/lib/data/get-repository';

import styles from './login.module.css';

const AUTH_CALLBACK_ERROR =
  'That sign-in link has expired or could not be verified. Please request a fresh magic link.';

interface ConfirmationCardProps {
  email: string;
  isPreviewMode: boolean;
  completingPreview: boolean;
  onOpenSimulatedLink: () => void;
  onResetEmail: () => void;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

function ConfirmationCard({
  email,
  isPreviewMode,
  completingPreview,
  onOpenSimulatedLink,
  onResetEmail,
}: ConfirmationCardProps): ReactNode {
  const heading = isPreviewMode ? 'Your magic link is ready' : 'Check your inbox';

  return (
    <div className={styles.confirmationBox} role="status" aria-live="polite">
      <div className={styles.confirmationIcon} aria-hidden="true">
        <MailCheck size={22} strokeWidth={1.85} />
      </div>
      <h2 className={`serif-heading ${styles.confirmationHeading}`}>{heading}</h2>
      <p className={styles.confirmationBody}>
        {isPreviewMode ? (
          <>
            Local Preview Mode prepared a simulated sign-in link for{' '}
            <span className={styles.emailHighlight}>{email}</span>.
          </>
        ) : (
          <>
            We sent a one-time sign-in link to{' '}
            <span className={styles.emailHighlight}>{email}</span>. Open it on this
            device to continue.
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

/**
 * Renders the Kith Magic Link sign-in screen and redirects signed-in users to `/`.
 */
export default function LoginPage(): ReactNode {
  const router = useRouter();
  const repo = getRepository();

  const [checkingSession, setCheckingSession] = useState<boolean>(true);
  const [email, setEmail] = useState<string>('');
  const [sentEmail, setSentEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [completingPreview, setCompletingPreview] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get('error') === 'auth_callback_failed') {
      setErrorMessage(AUTH_CALLBACK_ERROR);
    }

    async function checkExistingSession(): Promise<void> {
      try {
        const user = await repo.getCurrentUser();
        if (active && user !== null) {
          router.replace('/');
          return;
        }
      } catch {
        // Ignore transient lookup errors and allow manual sign-in.
      }
      if (active) {
        setCheckingSession(false);
      }
    }

    void checkExistingSession();
    return () => {
      active = false;
    };
  }, [repo, router]);

  async function handleRequestMagicLink(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);
    const trimmed = email.trim();
    if (trimmed.length === 0) {
      setErrorMessage('Please enter your email address.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await repo.requestMagicLink(trimmed, window.location.origin);
      setSentEmail(result.email);
    } catch (err: unknown) {
      setErrorMessage(
        getErrorMessage(err, 'Could not send a magic link. Please try again.'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOpenSimulatedLink(): Promise<void> {
    if (sentEmail === null) {
      return;
    }
    setErrorMessage(null);
    setCompletingPreview(true);
    try {
      await repo.completePreviewSignIn(sentEmail);
      router.replace('/');
    } catch (err: unknown) {
      setErrorMessage(getErrorMessage(err, 'Could not complete preview sign-in.'));
      setCompletingPreview(false);
    }
  }

  function handleResetEmail(): void {
    setSentEmail(null);
    setErrorMessage(null);
  }

  if (checkingSession) {
    return (
      <main className={styles.page}>
        <div className="loading-shell" role="status" aria-live="polite">
          Opening your journal…
        </div>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="login-heading">
        <header className={styles.brandHeader}>
          <div className={styles.brandMark} aria-hidden="true">
            <BookHeart size={24} strokeWidth={1.75} />
          </div>
          <h1 id="login-heading" className={`serif-heading ${styles.title}`}>
            Kith
          </h1>
          <p className={styles.subtitle}>
            Remember the details that matter with the people you love.
          </p>
        </header>

        {errorMessage !== null && (
          <div className={styles.alertError} role="alert">
            <AlertCircle size={18} className={styles.alertIcon} aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {sentEmail === null ? (
          <form className={styles.form} onSubmit={handleRequestMagicLink} noValidate>
            <div className="field-group">
              <label htmlFor="login-email-input" className="field-label">
                Email address
              </label>
              <input
                id="login-email-input"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="you@example.com"
                className="text-input"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={submitting}
                required
              />
            </div>

            <button
              id="login-submit-button"
              type="submit"
              className={`btn btn-primary ${styles.fullWidthButton}`}
              disabled={submitting}
            >
              {submitting ? 'Sending link…' : 'Send Magic Link'}
            </button>

            <p className={styles.helperCopy}>
              Passwordless sign-in—we will send a one-time link to open your journal.
            </p>
          </form>
        ) : (
          <ConfirmationCard
            email={sentEmail}
            isPreviewMode={repo.isPreviewMode}
            completingPreview={completingPreview}
            onOpenSimulatedLink={handleOpenSimulatedLink}
            onResetEmail={handleResetEmail}
          />
        )}

        {repo.isPreviewMode && (
          <aside className={styles.previewNotice} aria-label="Local Preview Mode">
            <span className={styles.previewBadge}>Local Preview Mode</span>
            <span>
              Supabase credentials are not configured, so Kith saves your journal
              locally in this browser with sample friends to explore right away.
            </span>
          </aside>
        )}
      </section>
    </main>
  );
}
