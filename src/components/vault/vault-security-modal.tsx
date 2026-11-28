/**
 * @fileoverview Accessible Vault Security modal allowing unlocked users to
 * change their Vault Passphrase or regenerate their Recovery Key without
 * re-encrypting journal rows.
 */

'use client';

import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import type { FormEvent, ReactElement } from 'react';
import { useRef, useState } from 'react';

import { RecoveryKeyPanel } from '@/components/vault/recovery-key-panel';
import { MIN_VAULT_PASSPHRASE_LENGTH, validateVaultPassphrase } from '@/lib/crypto/vault-crypto';
import { getVaultSession } from '@/lib/crypto/vault-session';
import type { SessionUser } from '@/lib/types';
import { useModalDialog } from '@/lib/use-modal-dialog';

import styles from './vault-gate.module.css';

/** Props for the VaultSecurityModal component. */
export interface VaultSecurityModalProps {
  isOpen: boolean;
  user: SessionUser;
  onClose: () => void;
}

type SecurityTab = 'passphrase' | 'recovery';

function VaultSecurityModalContent({
  user,
  onClose,
}: Omit<VaultSecurityModalProps, 'isOpen'>): ReactElement {
  const [activeTab, setActiveTab] = useState<SecurityTab>('passphrase');
  const [currentPassphrase, setCurrentPassphrase] = useState<string>('');
  const [newPassphrase, setNewPassphrase] = useState<string>('');
  const [confirmPassphrase, setConfirmPassphrase] = useState<string>('');
  const [regeneratedKey, setRegeneratedKey] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  useModalDialog({
    isOpen: true,
    disabled: isBusy,
    onClose,
    containerRef: sheetRef,
  });

  function switchTab(nextTab: SecurityTab): void {
    setActiveTab(nextTab);
    setErrorMessage(null);
    setSuccessMessage(null);
    setCurrentPassphrase('');
    setNewPassphrase('');
    setConfirmPassphrase('');
    setRegeneratedKey(null);
  }

  async function handleChangePassphrase(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isBusy) {
      return;
    }
    if (currentPassphrase.length === 0) {
      setErrorMessage('Please enter your current passphrase.');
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
    setIsBusy(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await getVaultSession().changePassphrase(user.id, currentPassphrase, newPassphrase);
      setCurrentPassphrase('');
      setNewPassphrase('');
      setConfirmPassphrase('');
      setSuccessMessage('Vault passphrase updated. Your other devices stay synced.');
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not update your passphrase.',
      );
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRegenerateRecoveryKey(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isBusy) {
      return;
    }
    if (currentPassphrase.length === 0) {
      setErrorMessage('Please enter your current passphrase to confirm.');
      return;
    }
    setIsBusy(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const result = await getVaultSession().regenerateRecoveryKey(user.id, currentPassphrase);
      setCurrentPassphrase('');
      setRegeneratedKey(result.recoveryKey);
      setSuccessMessage('New recovery key generated. Your previous recovery key is now invalid.');
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not regenerate your recovery key.',
      );
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onClose();
        }
      }}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vault-security-modal-title"
      >
        <div className={styles.modalHeaderRow}>
          <h2 id="vault-security-modal-title" className={`serif-heading ${styles.modalTitle}`}>
            Vault security
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close vault security modal"
          >
            <X size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.tabRow} role="tablist" aria-label="Vault security actions">
          <button
            id="vault-tab-passphrase"
            type="button"
            role="tab"
            aria-selected={activeTab === 'passphrase'}
            className={`${styles.tabButton} ${activeTab === 'passphrase' ? styles.tabButtonActive : ''}`}
            onClick={() => switchTab('passphrase')}
            disabled={isBusy}
          >
            Change passphrase
          </button>
          <button
            id="vault-tab-recovery"
            type="button"
            role="tab"
            aria-selected={activeTab === 'recovery'}
            className={`${styles.tabButton} ${activeTab === 'recovery' ? styles.tabButtonActive : ''}`}
            onClick={() => switchTab('recovery')}
            disabled={isBusy}
          >
            Recovery key
          </button>
        </div>

        {errorMessage !== null ? (
          <div className={styles.alertError} role="alert">
            <AlertCircle size={18} strokeWidth={1.8} className={styles.alertIcon} aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        {successMessage !== null ? (
          <div className={styles.alertSuccess} role="status">
            <CheckCircle2 size={18} strokeWidth={1.8} className={styles.alertIcon} aria-hidden="true" />
            <span>{successMessage}</span>
          </div>
        ) : null}

        {activeTab === 'passphrase' ? (
          <form className={styles.form} onSubmit={handleChangePassphrase} noValidate>
            <div className="field-group">
              <label htmlFor="vault-current-passphrase-input" className="field-label">
                Current passphrase
              </label>
              <input
                id="vault-current-passphrase-input"
                type="password"
                autoComplete="current-password"
                className="text-input"
                value={currentPassphrase}
                onChange={(event) => {
                  setCurrentPassphrase(event.target.value);
                  setErrorMessage(null);
                }}
                disabled={isBusy}
                required
              />
            </div>

            <div className="field-group">
              <label htmlFor="vault-new-passphrase-input" className="field-label">
                New passphrase
              </label>
              <input
                id="vault-new-passphrase-input"
                type="password"
                autoComplete="new-password"
                className="text-input"
                placeholder={`At least ${MIN_VAULT_PASSPHRASE_LENGTH} characters`}
                value={newPassphrase}
                onChange={(event) => {
                  setNewPassphrase(event.target.value);
                  setErrorMessage(null);
                }}
                disabled={isBusy}
                required
              />
            </div>

            <div className="field-group">
              <label htmlFor="vault-confirm-new-passphrase-input" className="field-label">
                Confirm new passphrase
              </label>
              <input
                id="vault-confirm-new-passphrase-input"
                type="password"
                autoComplete="new-password"
                className="text-input"
                value={confirmPassphrase}
                onChange={(event) => {
                  setConfirmPassphrase(event.target.value);
                  setErrorMessage(null);
                }}
                disabled={isBusy}
                required
              />
            </div>

            <div className={styles.modalFooter}>
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={isBusy}>
                Close
              </button>
              <button
                id="vault-change-passphrase-submit"
                type="submit"
                className="btn btn-primary"
                disabled={isBusy}
              >
                {isBusy ? 'Updating…' : 'Update passphrase'}
              </button>
            </div>
          </form>
        ) : (
          <div className={styles.form}>
            {regeneratedKey !== null ? (
              <>
                <RecoveryKeyPanel recoveryKey={regeneratedKey} userEmail={user.email} />
                <div className={styles.modalFooter}>
                  <button type="button" className="btn btn-primary" onClick={onClose}>
                    Done
                  </button>
                </div>
              </>
            ) : (
              <form className={styles.form} onSubmit={handleRegenerateRecoveryKey} noValidate>
                <div className="field-group">
                  <label htmlFor="vault-regen-passphrase-input" className="field-label">
                    Confirm current passphrase
                  </label>
                  <input
                    id="vault-regen-passphrase-input"
                    type="password"
                    autoComplete="current-password"
                    className="text-input"
                    value={currentPassphrase}
                    onChange={(event) => {
                      setCurrentPassphrase(event.target.value);
                      setErrorMessage(null);
                    }}
                    disabled={isBusy}
                    required
                  />
                  <span className="field-hint">
                    Generating a new recovery key immediately invalidates your previous one.
                  </span>
                </div>

                <div className={styles.modalFooter}>
                  <button type="button" className="btn btn-secondary" onClick={onClose} disabled={isBusy}>
                    Cancel
                  </button>
                  <button
                    id="vault-regenerate-recovery-submit"
                    type="submit"
                    className="btn btn-primary"
                    disabled={isBusy}
                  >
                    {isBusy ? 'Generating…' : 'Generate new recovery key'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Renders the Vault Security modal when open. */
export function VaultSecurityModal(props: VaultSecurityModalProps): ReactElement | null {
  if (!props.isOpen) {
    return null;
  }
  return <VaultSecurityModalContent user={props.user} onClose={props.onClose} />;
}
