/**
 * @fileoverview Reusable recovery key display card with one-tap copy and
 * plaintext file download for Kith's E2EE vault setup and key regeneration.
 */

'use client';

import { Check, Copy, Download } from 'lucide-react';
import type { ReactElement } from 'react';
import { useState } from 'react';

import styles from './vault-gate.module.css';

/** Props for the RecoveryKeyPanel component. */
export interface RecoveryKeyPanelProps {
  recoveryKey: string;
  userEmail: string;
  onSavedAction?: () => void;
}

function triggerRecoveryFileDownload(recoveryKey: string, userEmail: string): void {
  const contents = [
    'Kith Personal Journal — Emergency Recovery Key',
    '==============================================',
    '',
    `Account: ${userEmail}`,
    `Created: ${new Date().toISOString()}`,
    '',
    `Recovery Key: ${recoveryKey}`,
    '',
    'Keep this key in a password manager or safe offline location.',
    'Anyone with this key and your account can unlock your encrypted journal.',
    'If you forget your vault passphrase and lose this key, your notes cannot be recovered.',
    '',
  ].join('\n');

  const blob = new Blob([contents], { type: 'text/plain;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = 'kith-recovery-key.txt';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

/** Displays a generated 32-character Recovery Key with copy and download buttons. */
export function RecoveryKeyPanel({
  recoveryKey,
  userEmail,
  onSavedAction,
}: RecoveryKeyPanelProps): ReactElement {
  const [copied, setCopied] = useState<boolean>(false);

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      onSavedAction?.();
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard may be restricted; users can select the monospace code directly.
    }
  }

  function handleDownload(): void {
    triggerRecoveryFileDownload(recoveryKey, userEmail);
    onSavedAction?.();
  }

  return (
    <div className={styles.recoveryPanel}>
      <code id="vault-recovery-key-display" className={styles.recoveryCode}>
        {recoveryKey}
      </code>

      <div className={styles.recoveryActions}>
        <button
          id="vault-copy-recovery-button"
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            void handleCopy();
          }}
        >
          {copied ? (
            <>
              <Check size={16} strokeWidth={2} aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy size={16} strokeWidth={1.8} aria-hidden="true" />
              <span>Copy key</span>
            </>
          )}
        </button>

        <button
          id="vault-download-recovery-button"
          type="button"
          className="btn btn-secondary"
          onClick={handleDownload}
        >
          <Download size={16} strokeWidth={1.8} aria-hidden="true" />
          <span>Download .txt</span>
        </button>
      </div>

      <p className={styles.recoveryWarning}>
        Kith encrypts your friends, notes, and photos on your device before saving them.
        This recovery key is the only way to regain access if you forget your passphrase.
        If you ever misplace it while still unlocked, you can generate a replacement in{' '}
        <strong>Vault security</strong>.
      </p>
    </div>
  );
}
