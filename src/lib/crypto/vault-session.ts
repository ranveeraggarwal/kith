/**
 * @fileoverview Client-side E2EE vault session manager coordinating Supabase
 * `user_vaults` records, in-memory DEK caching, IndexedDB device persistence,
 * and lock/sign-out cleanup callbacks.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import { wipeBytes } from '@/lib/crypto/encoding';
import {
  createInitialVault,
  rewrapVaultPassphrase,
  rewrapVaultRecoveryKey,
  unlockVaultWithPassphrase,
  unlockVaultWithRecoveryKey,
} from '@/lib/crypto/vault-crypto';
import type { VaultRecord } from '@/lib/crypto/vault-crypto';
import {
  fetchUserVaultRecord,
  insertUserVaultRecord,
  updateUserVaultRecord,
} from '@/lib/crypto/vault-db-client';
import {
  clearAllPersistedDeks,
  deletePersistedDek,
  loadPersistedDek,
  savePersistedDek,
} from '@/lib/crypto/vault-key-store';
import { clearAllNoteDrafts } from '@/lib/drafts';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';

/** Lifecycle state of the current user's client-side E2EE vault. */
export type VaultStatus = 'idle' | 'needs-setup' | 'locked' | 'unlocked';

/** Immutable snapshot emitted to React vault subscribers. */
export interface VaultSnapshot {
  status: VaultStatus;
  userId: string | null;
  keyVersion: number | null;
}

/** Error thrown when an encrypted repository operation runs while the vault is locked. */
export class VaultLockedError extends Error {
  constructor(message: string = 'Your journal is locked. Enter your vault passphrase to continue.') {
    super(message);
    this.name = 'VaultLockedError';
  }
}

type VaultListener = () => void;
type VaultLockCleanup = () => void;

/** Manages active in-memory DEK state and `user_vaults` persistence for a session. */
export class VaultSessionManager {
  private snapshot: VaultSnapshot = { status: 'idle', userId: null, keyVersion: null };
  private activeDek: CryptoKey | null = null;
  private cachedRecord: VaultRecord | null = null;
  private readonly listeners = new Set<VaultListener>();
  private readonly lockCleanups = new Set<VaultLockCleanup>();
  private readonly getClient: () => SupabaseClient;

  constructor(clientFactory: () => SupabaseClient = createSupabaseBrowserClient) {
    this.getClient = clientFactory;
  }

  /** Subscribes to vault status changes (compatible with `useSyncExternalStore`). */
  subscribe(listener: VaultListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Registers a cleanup hook executed whenever the vault locks or signs out. */
  registerLockCleanup(cleanup: VaultLockCleanup): () => void {
    this.lockCleanups.add(cleanup);
    return () => {
      this.lockCleanups.delete(cleanup);
    };
  }

  /** Returns the current immutable vault snapshot. */
  getSnapshot(): VaultSnapshot {
    return this.snapshot;
  }

  /** Returns the active non-extractable DEK if unlocked for `userId`, else `null`. */
  getActiveDekIfUnlocked(userId: string): { dek: CryptoKey; keyVersion: number } | null {
    if (
      this.snapshot.status !== 'unlocked' ||
      this.snapshot.userId !== userId ||
      this.activeDek === null ||
      this.snapshot.keyVersion === null
    ) {
      return null;
    }
    return { dek: this.activeDek, keyVersion: this.snapshot.keyVersion };
  }

  /** Returns the active DEK for `userId` or throws `VaultLockedError`. */
  requireActiveDek(userId: string): { dek: CryptoKey; keyVersion: number } {
    const active = this.getActiveDekIfUnlocked(userId);
    if (active === null) {
      throw new VaultLockedError();
    }
    return active;
  }

  /** Resolves whether `userId` needs vault setup, can auto-unlock via IndexedDB, or is locked. */
  async initializeForUser(userId: string): Promise<VaultStatus> {
    if (this.snapshot.status === 'unlocked' && this.snapshot.userId === userId && this.activeDek !== null) {
      return 'unlocked';
    }
    const record = await fetchUserVaultRecord(this.getClient(), userId);
    if (record === null) {
      this.cachedRecord = null;
      this.activeDek = null;
      this.setSnapshot({ status: 'needs-setup', userId, keyVersion: null });
      return 'needs-setup';
    }
    this.cachedRecord = record;
    const persistedDek = await loadPersistedDek(userId, record.keyVersion);
    if (persistedDek !== null) {
      this.activeDek = persistedDek;
      this.setSnapshot({ status: 'unlocked', userId, keyVersion: record.keyVersion });
      return 'unlocked';
    }
    this.activeDek = null;
    this.setSnapshot({ status: 'locked', userId, keyVersion: record.keyVersion });
    return 'locked';
  }

  /** Creates a brand-new vault row for `userId` and returns the one-time Recovery Key. */
  async setupVault(
    userId: string,
    passphrase: string,
    rememberDevice: boolean,
  ): Promise<{ recoveryKey: string }> {
    const created = await createInitialVault(userId, passphrase);
    const outcome = await insertUserVaultRecord(this.getClient(), created.vault);
    if (outcome === 'conflict') {
      await this.initializeForUser(userId);
      throw new Error(
        'A vault was already set up on another device. Please unlock with your existing passphrase.',
      );
    }
    this.cachedRecord = created.vault;
    this.activeDek = created.dek;
    if (rememberDevice) {
      await savePersistedDek(userId, created.vault.keyVersion, created.dek);
    }
    return { recoveryKey: created.recoveryKey };
  }

  /** Marks a freshly set up vault as unlocked after the user confirms saving their recovery key. */
  completeSetupUnlock(userId: string): void {
    if (this.activeDek === null || this.cachedRecord === null || this.cachedRecord.userId !== userId) {
      throw new VaultLockedError();
    }
    this.setSnapshot({ status: 'unlocked', userId, keyVersion: this.cachedRecord.keyVersion });
  }

  /** Unlocks an existing vault using the user's passphrase. */
  async unlockWithPassphrase(
    userId: string,
    passphrase: string,
    rememberDevice: boolean,
  ): Promise<void> {
    const record = await this.requireVaultRecord(userId);
    const unlocked = await unlockVaultWithPassphrase(record, passphrase);
    wipeBytes(unlocked.rawDekBytes);
    await this.activateUnlockedDek(userId, record.keyVersion, unlocked.dek, rememberDevice);
  }

  /** Unwraps the vault with a Recovery Key, sets a new passphrase, and unlocks the device. */
  async recoverWithRecoveryKey(
    userId: string,
    recoveryKey: string,
    newPassphrase: string,
    rememberDevice: boolean,
  ): Promise<void> {
    const record = await this.requireVaultRecord(userId);
    const unlocked = await unlockVaultWithRecoveryKey(record, recoveryKey);
    try {
      const updated = await rewrapVaultPassphrase(record, unlocked.rawDekBytes, newPassphrase);
      await updateUserVaultRecord(this.getClient(), updated);
      this.cachedRecord = updated;
      await this.activateUnlockedDek(userId, updated.keyVersion, unlocked.dek, rememberDevice);
    } finally {
      wipeBytes(unlocked.rawDekBytes);
    }
  }

  /** Re-wraps the DEK under a new passphrase after verifying the current passphrase. */
  async changePassphrase(
    userId: string,
    currentPassphrase: string,
    newPassphrase: string,
  ): Promise<void> {
    const record = await this.requireVaultRecord(userId);
    const unlocked = await unlockVaultWithPassphrase(record, currentPassphrase);
    try {
      const updated = await rewrapVaultPassphrase(record, unlocked.rawDekBytes, newPassphrase);
      await updateUserVaultRecord(this.getClient(), updated);
      this.cachedRecord = updated;
    } finally {
      wipeBytes(unlocked.rawDekBytes);
    }
  }

  /** Generates and persists a fresh Recovery Key after verifying the current passphrase. */
  async regenerateRecoveryKey(
    userId: string,
    currentPassphrase: string,
  ): Promise<{ recoveryKey: string }> {
    const record = await this.requireVaultRecord(userId);
    const unlocked = await unlockVaultWithPassphrase(record, currentPassphrase);
    try {
      const { vault: updated, recoveryKey } = await rewrapVaultRecoveryKey(
        record,
        unlocked.rawDekBytes,
      );
      await updateUserVaultRecord(this.getClient(), updated);
      this.cachedRecord = updated;
      return { recoveryKey };
    } finally {
      wipeBytes(unlocked.rawDekBytes);
    }
  }

  /** Locks the vault immediately, clearing keys, drafts, and decrypted blob caches. */
  async lockVault(userId?: string): Promise<void> {
    const targetUserId = userId ?? this.snapshot.userId;
    this.activeDek = null;
    this.runLockCleanups();
    clearAllNoteDrafts();
    if (targetUserId !== null) {
      await deletePersistedDek(targetUserId);
      this.setSnapshot({ status: 'locked', userId: targetUserId, keyVersion: this.snapshot.keyVersion });
    } else {
      this.setSnapshot({ status: 'idle', userId: null, keyVersion: null });
    }
  }

  /** Clears all in-memory and IndexedDB vault state on sign-out. */
  async resetOnSignOut(): Promise<void> {
    this.activeDek = null;
    this.cachedRecord = null;
    this.runLockCleanups();
    clearAllNoteDrafts();
    await clearAllPersistedDeks();
    this.setSnapshot({ status: 'idle', userId: null, keyVersion: null });
  }

  /** Directly activates a known DEK for unit tests without touching Supabase or IndexedDB. */
  setUnlockedForTesting(userId: string, dek: CryptoKey, keyVersion: number = 1): void {
    this.activeDek = dek;
    this.setSnapshot({ status: 'unlocked', userId, keyVersion });
  }

  private async activateUnlockedDek(
    userId: string,
    keyVersion: number,
    dek: CryptoKey,
    rememberDevice: boolean,
  ): Promise<void> {
    this.activeDek = dek;
    if (rememberDevice) {
      await savePersistedDek(userId, keyVersion, dek);
    } else {
      await deletePersistedDek(userId);
    }
    this.setSnapshot({ status: 'unlocked', userId, keyVersion });
  }

  private async requireVaultRecord(userId: string): Promise<VaultRecord> {
    if (this.cachedRecord !== null && this.cachedRecord.userId === userId) {
      return this.cachedRecord;
    }
    const fetched = await fetchUserVaultRecord(this.getClient(), userId);
    if (fetched === null) {
      this.setSnapshot({ status: 'needs-setup', userId, keyVersion: null });
      throw new Error('No vault found for this account. Please create a vault first.');
    }
    this.cachedRecord = fetched;
    return fetched;
  }

  private runLockCleanups(): void {
    for (const cleanup of this.lockCleanups) {
      try {
        cleanup();
      } catch {
        // Ignore cleanup callback errors during lock/sign-out.
      }
    }
  }

  private setSnapshot(next: VaultSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

let cachedVaultSession: VaultSessionManager | null = null;

/** Returns the singleton client-side E2EE vault session manager. */
export function getVaultSession(): VaultSessionManager {
  if (cachedVaultSession === null) {
    cachedVaultSession = new VaultSessionManager();
  }
  return cachedVaultSession;
}
