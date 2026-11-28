/**
 * @fileoverview Vault unlock screen supporting passphrase entry (password-manager
 * friendly) and forgot-passphrase recovery via the user's Recovery Key.
 */

'use client';

import { AlertCircle, KeyRound, Lock } from 'lucide-react';
import type { FormEvent, ReactElement } from 'react';
import { useState } from 'react';

import { MIN_VAULT_PASSPHRASE_LENGTH, validateVaultPassphrase } from '@/lib/crypto/vault-crypto';
import { getVaultSession } from '@/lib/crypto/vault-session';
import type { SessionUser } from '@/lib/types';

import styles from './vault-gate.module.css';

/** Props for the VaultUnlockScreen component. */
export interface VaultUnlockScreenProps {
  user: SessionUser;
  onSignOut: () => Promise<void>;
  isSigningOut: boolean;
}

type UnlockMode = 'passphrase' | 'recovery';

/** Renders the E2EE vault unlock and forgot-passphrase recovery screen. */
export function VaultUnlockScreen({
  user,
  onSignOut,
  isSigningOut,
}: VaultUnlockScreenProps): ReactElement {
  const [mode, setMode] = useState<UnlockMode>('passphrase');
  const [passphrase, setPassphrase] = useState<string>('');
  const [recoveryKey, setRecoveryKey] = useState<string>('');
  const [newPassphrase, setNewPassphrase] = useState<string>('');
  const [confirmPassphrase, setConfirmPassphrase] = useState<string>('');
  const [rememberDevice, setRememberDevice] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handlePassphraseUnlock(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }
    if (passphrase.length === 0) {
      setErrorMessage('Please enter your vault passphrase.');
      return;
    }
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await getVaultSession().unlockWithPassphrase(user.id, passphrase, rememberDevice);
      setPassphrase('');
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not unlock your journal.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRecoveryUnlock(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }
    try {
      validateVaultPassphrase(newPassphrase);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : 'Invalid new passphrase.');
      return;
    }
    if (newPassphrase !== confirmPassphrase) {
      setErrorMessage('New passphrases do not match.');
      return;
    }
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await getVaultSession().recoverWithRecoveryKey(
        user.id,
        recoveryKey,
        newPassphrase,
        rememberDevice,
      );
      setRecoveryKey('');
      setNewPassphrase('');
      setConfirmPassphrase('');
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not recover your vault.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  function switchMode(nextMode: UnlockMode): void {
    setMode(nextMode);
    setErrorMessage(null);
  }

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="vault-unlock-heading">
        <div className={styles.header}>
          <div className={styles.iconBadge} aria-hidden="true">
            {mode === 'passphrase' ? (
              <Lock size={24} strokeWidth={1.8} />
            ) : (
              <KeyRound size={24} strokeWidth={1.8} />
            )}
          </div>
          <h1 id="vault-unlock-heading" className={`serif-heading ${styles.title}`}>
            {mode === 'passphrase' ? 'Unlock your journal' : 'Recover your journal'}
          </h1>
          <span className={styles.accountPill} title={user.email}>
            {user.email}
          </span>
          <p className={styles.subtitle}>
            {mode === 'passphrase'
              ? 'Enter your vault passphrase to decrypt your friends and notes on this device.'
              : 'Enter your saved recovery key and choose a new vault passphrase.'}
          </p>
        </div>

        {errorMessage !== null ? (
          <div className={styles.alertError} role="alert">
            <AlertCircle size={18} strokeWidth={1.8} className={styles.alertIcon} aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        {mode === 'passphrase' ? (
          <form className={styles.form} onSubmit={handlePassphraseUnlock} noValidate>
            <input
              type="email"
              name="username"
              autoComplete="username"
              value={user.email}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              className={styles.hiddenUsername}
            />

            <div className="field-group">
              <label htmlFor="vault-passphrase-input" className="field-label">
                Vault passphrase
              </label>
              <input
                id="vault-passphrase-input"
                type="password"
                autoComplete="current-password"
                className="text-input"
                placeholder="Enter your passphrase"
                value={passphrase}
                onChange={(event) => {
                  setPassphrase(event.target.value);
                  setErrorMessage(null);
                }}
                disabled={isSubmitting}
                required
              />
            </div>

            <label htmlFor="vault-remember-device-checkbox" className={styles.checkboxLabel}>
              <input
                id="vault-remember-device-checkbox"
                type="checkbox"
                className={styles.checkboxInput}
                checked={rememberDevice}
                onChange={(event) => setRememberDevice(event.target.checked)}
                disabled={isSubmitting}
              />
              <span>Stay unlocked on this device</span>
            </label>

            <button
              id="vault-unlock-button"
              type="submit"
              className={`btn btn-primary ${styles.fullWidthButton}`}
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Unlocking…' : 'Unlock journal'}
            </button>
          </form>
        ) : (
          <form className={styles.form} onSubmit={handleRecoveryUnlock} noValidate>
            <div className="field-group">
              <label htmlFor="vault-recovery-key-input" className="field-label">
                Recovery key
              </label>
              <input
                id="vault-recovery-key-input"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="text-input"
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                value={recoveryKey}
                onChange={(event) => {
                  setRecoveryKey(event.target.value);
                  setErrorMessage(null);
                }}
                disabled={isSubmitting}
                required
              />
            </div>

            <div className="field-group">
              <label htmlFor="vault-recovery-new-passphrase-input" className="field-label">
                New vault passphrase
              </label>
              <input
                id="vault-recovery-new-passphrase-input"
                type="password"
                autoComplete="new-password"
                className="text-input"
                placeholder={`At least ${MIN_VAULT_PASSPHRASE_LENGTH} characters`}
                value={newPassphrase}
                onChange={(event) => {
                  setNewPassphrase(event.target.value);
                  setErrorMessage(null);
                }}
                disabled={isSubmitting}
                required
              />
            </div>

            <div className="field-group">
              <label htmlFor="vault-recovery-confirm-input" className="field-label">
                Confirm new passphrase
              </label>
              <input
                id="vault-recovery-confirm-input"
                type="password"
                autoComplete="new-password"
                className="text-input"
                placeholder="Re-enter your new passphrase"
                value={confirmPassphrase}
                onChange={(event) => {
                  setConfirmPassphrase(event.target.value);
                  setErrorMessage(null);
                }}
                disabled={isSubmitting}
                required
              />
            </div>

            <label htmlFor="vault-recovery-remember-checkbox" className={styles.checkboxLabel}>
              <input
                id="vault-recovery-remember-checkbox"
                type="checkbox"
                className={styles.checkboxInput}
                checked={rememberDevice}
                onChange={(event) => setRememberDevice(event.target.checked)}
                disabled={isSubmitting}
              />
              <span>Stay unlocked on this device</span>
            </label>

            <button
              id="vault-recover-submit-button"
              type="submit"
              className={`btn btn-primary ${styles.fullWidthButton}`}
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Resetting passphrase…' : 'Reset passphrase & unlock'}
            </button>
          </form>
        )}

        <div className={styles.secondaryLinks}>
          {mode === 'passphrase' ? (
            <button
              id="vault-switch-recovery-button"
              type="button"
              className="btn btn-ghost"
              onClick={() => switchMode('recovery')}
              disabled={isSubmitting}
            >
              Forgot passphrase? Use recovery key
            </button>
          ) : (
            <button
              id="vault-switch-passphrase-button"
              type="button"
              className="btn btn-ghost"
              onClick={() => switchMode('passphrase')}
              disabled={isSubmitting}
            >
              Back to passphrase
            </button>
          )}

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              void onSignOut();
            }}
            disabled={isSigningOut || isSubmitting}
          >
            {isSigningOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </section>
    </main>
  );
}
