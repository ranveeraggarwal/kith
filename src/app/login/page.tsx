/**
 * @fileoverview Magic Link login page supporting both live Supabase OTP
 * authentication and Local Preview Mode's simulated sign-in flow.
 */

'use client';

import { AlertCircle, BookHeart } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { PreviewModeBanner } from '@/components/preview-mode-banner';
import { getRepository } from '@/lib/data/get-repository';
import { isValidEmailAddress } from '@/lib/data/repo-helpers';
import { isPartialSupabaseConfig, isUnconfiguredProductionPreview } from '@/lib/supabase/config';
import { resolveSafeNextPath, stripAuthErrorParam } from '@/lib/supabase/redirect';

import { ConfirmationCard } from './confirmation-card';
import styles from './login.module.css';

const AUTH_CALLBACK_ERROR =
  'That sign-in link has expired or could not be verified. Please request a fresh magic link.';
const INVALID_EMAIL_ERROR =
  'Please enter a valid email address (for example, name@example.com).';

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback;
}

function getSafeNextFromLocation(): string {
  if (typeof window === 'undefined') {
    return '/';
  }
  const rawNext = new URLSearchParams(window.location.search).get('next');
  return resolveSafeNextPath(rawNext, window.location.origin);
}

function clearAuthCallbackQuery(): void {
  if (typeof window === 'undefined') {
    return;
  }
  const cleanedUrl = stripAuthErrorParam(window.location.href);
  if (cleanedUrl !== null) {
    window.history.replaceState(window.history.state, '', cleanedUrl);
  }
}

/** Renders the Kith Magic Link sign-in screen and preserves safe post-login redirects. */
export default function LoginPage(): ReactNode {
  const router = useRouter();
  const repo = getRepository();
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef<boolean>(false);

  const [checkingSession, setCheckingSession] = useState<boolean>(true);
  const [email, setEmail] = useState<string>('');
  const [sentEmail, setSentEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [completingPreview, setCompletingPreview] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function checkExistingSession(): Promise<void> {
      const hasAuthCallbackError =
        new URLSearchParams(window.location.search).get('error') === 'auth_callback_failed';
      try {
        const user = await repo.getCurrentUser();
        if (active && user !== null) {
          router.replace(getSafeNextFromLocation());
          return;
        }
      } catch {
        // Ignore transient lookup errors and allow manual sign-in.
      }
      if (active) {
        if (hasAuthCallbackError) {
          setErrorMessage(AUTH_CALLBACK_ERROR);
        }
        setCheckingSession(false);
      }
    }

    void checkExistingSession();
    return () => {
      active = false;
    };
  }, [repo, router]);

  function handleEmailChange(nextValue: string): void {
    setEmail(nextValue);
    clearAuthCallbackQuery();
    if (errorMessage !== null) {
      setErrorMessage(null);
    }
  }

  async function handleRequestMagicLink(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }
    clearAuthCallbackQuery();
    setErrorMessage(null);

    const trimmed = email.trim();
    if (!isValidEmailAddress(trimmed)) {
      setErrorMessage(INVALID_EMAIL_ERROR);
      emailInputRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await repo.requestMagicLink(
        trimmed,
        window.location.origin,
        getSafeNextFromLocation(),
      );
      setSentEmail(result.email);
    } catch (err: unknown) {
      setErrorMessage(getErrorMessage(err, 'Could not send a magic link. Please try again.'));
    } finally {
      submittingRef.current = false;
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
      router.replace(getSafeNextFromLocation());
    } catch (err: unknown) {
      setErrorMessage(getErrorMessage(err, 'Could not complete preview sign-in.'));
      setCompletingPreview(false);
    }
  }

  function handleResetEmail(): void {
    clearAuthCallbackQuery();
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

  const showPreviewWarning =
    isPartialSupabaseConfig() || isUnconfiguredProductionPreview();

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
          <div id="login-error" className={styles.alertError} role="alert">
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
                ref={emailInputRef}
                id="login-email-input"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="you@example.com"
                className="text-input"
                value={email}
                onChange={(event) => handleEmailChange(event.target.value)}
                aria-invalid={errorMessage !== null}
                aria-describedby={errorMessage !== null ? 'login-error' : undefined}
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

        {repo.isPreviewMode && showPreviewWarning && <PreviewModeBanner />}

        {repo.isPreviewMode && !showPreviewWarning && (
          <aside className={styles.previewNotice} aria-label="Local Preview Mode">
            <span className={styles.previewBadge}>Local Preview Mode</span>
            <span>
              Your journal saves right in this browser with sample friends ready to explore — no
              account needed.
            </span>
          </aside>
        )}
      </section>
    </main>
  );
}
