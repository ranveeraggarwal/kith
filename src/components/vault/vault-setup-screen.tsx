/**
 * @fileoverview First-time E2EE vault setup screen prompting the user to choose
 * a Vault Passphrase and save their one-time Recovery Key.
 */

'use client';

import { AlertCircle, KeyRound, ShieldCheck } from 'lucide-react';
import type { FormEvent, ReactElement } from 'react';
import { useState } from 'react';

import { RecoveryKeyPanel } from '@/components/vault/recovery-key-panel';
import { MIN_VAULT_PASSPHRASE_LENGTH, validateVaultPassphrase } from '@/lib/crypto/vault-crypto';
import { getVaultSession } from '@/lib/crypto/vault-session';
import type { SessionUser } from '@/lib/types';

import styles from './vault-gate.module.css';

/** Props for the VaultSetupScreen component. */
export interface VaultSetupScreenProps {
  user: SessionUser;
  onSignOut: () => Promise<void>;
  isSigningOut: boolean;
}

/** Renders the two-step first-time E2EE vault creation and recovery-key backup flow. */
export function VaultSetupScreen({
  user,
  onSignOut,
  isSigningOut,
}: VaultSetupScreenProps): ReactElement {
  const [passphrase, setPassphrase] = useState<string>('');
  const [confirmPassphrase, setConfirmPassphrase] = useState<string>('');
  const [rememberDevice, setRememberDevice] = useState<boolean>(true);
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [confirmedSaved, setConfirmedSaved] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleCreateVault(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }
    try {
      validateVaultPassphrase(passphrase);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : 'Invalid passphrase.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setErrorMessage('Passphrases do not match.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await getVaultSession().setupVault(user.id, passphrase, rememberDevice);
      setPassphrase('');
      setConfirmPassphrase('');
      setRecoveryKey(result.recoveryKey);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not create your encrypted vault.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleContinue(): void {
    try {
      getVaultSession().completeSetupUnlock(user.id);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not open your journal. Please retry.',
      );
    }
  }

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="vault-setup-heading">
        <div className={styles.header}>
          <div className={styles.iconBadge} aria-hidden="true">
            {recoveryKey === null ? (
              <ShieldCheck size={24} strokeWidth={1.8} />
            ) : (
              <KeyRound size={24} strokeWidth={1.8} />
            )}
          </div>
          <h1 id="vault-setup-heading" className={`serif-heading ${styles.title}`}>
            {recoveryKey === null ? 'Protect your journal' : 'Save your recovery key'}
          </h1>
          <span className={styles.accountPill} title={user.email}>
            {user.email}
          </span>
          <p className={styles.subtitle}>
            {recoveryKey === null
              ? 'Create a vault passphrase to encrypt all your friends, notes, and photos before they leave this device.'
              : 'Store this one-time key somewhere safe before entering your journal.'}
          </p>
        </div>

        {errorMessage !== null ? (
          <div className={styles.alertError} role="alert">
            <AlertCircle size={18} strokeWidth={1.8} className={styles.alertIcon} aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        {recoveryKey === null ? (
          <form className={styles.form} onSubmit={handleCreateVault} noValidate>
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
              <label htmlFor="vault-setup-passphrase-input" className="field-label">
                Vault passphrase
              </label>
              <input
                id="vault-setup-passphrase-input"
                type="password"
                autoComplete="new-password"
                className="text-input"
                placeholder={`At least ${MIN_VAULT_PASSPHRASE_LENGTH} characters`}
                value={passphrase}
                onChange={(event) => {
                  setPassphrase(event.target.value);
                  setErrorMessage(null);
                }}
                disabled={isSubmitting}
                required
              />
              <span className="field-hint">
                Your password manager can save and sync this passphrase across your devices.
              </span>
            </div>

            <div className="field-group">
              <label htmlFor="vault-setup-confirm-input" className="field-label">
                Confirm passphrase
              </label>
              <input
                id="vault-setup-confirm-input"
                type="password"
                autoComplete="new-password"
                className="text-input"
                placeholder="Re-enter your passphrase"
                value={confirmPassphrase}
                onChange={(event) => {
                  setConfirmPassphrase(event.target.value);
                  setErrorMessage(null);
                }}
                disabled={isSubmitting}
                required
              />
            </div>

            <label htmlFor="vault-setup-remember-checkbox" className={styles.checkboxLabel}>
              <input
                id="vault-setup-remember-checkbox"
                type="checkbox"
                className={styles.checkboxInput}
                checked={rememberDevice}
                onChange={(event) => setRememberDevice(event.target.checked)}
                disabled={isSubmitting}
              />
              <span>Stay unlocked on this device</span>
            </label>

            <button
              id="vault-setup-submit-button"
              type="submit"
              className={`btn btn-primary ${styles.fullWidthButton}`}
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Creating encrypted vault…' : 'Create encrypted vault'}
            </button>
          </form>
        ) : (
          <div className={styles.form}>
            <RecoveryKeyPanel recoveryKey={recoveryKey} userEmail={user.email} />

            <label htmlFor="vault-recovery-saved-checkbox" className={styles.checkboxLabel}>
              <input
                id="vault-recovery-saved-checkbox"
                type="checkbox"
                className={styles.checkboxInput}
                checked={confirmedSaved}
                onChange={(event) => setConfirmedSaved(event.target.checked)}
              />
              <span>I have saved my recovery key in a safe place</span>
            </label>

            <button
              id="vault-setup-continue-button"
              type="button"
              className={`btn btn-primary ${styles.fullWidthButton}`}
              onClick={handleContinue}
              disabled={!confirmedSaved}
            >
              Continue to journal
            </button>
          </div>
        )}

        <div className={styles.secondaryLinks}>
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
