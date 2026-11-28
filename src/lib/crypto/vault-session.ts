/**
 * @fileoverview Client-side E2EE vault session manager coordinating Supabase
 * `user_vaults` records, in-memory DEK caching, IndexedDB device persistence,
 * cross-tab BroadcastChannel locking, and sign-out cleanup.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import { wipeBytes } from '@/lib/crypto/encoding';
import { createVaultEventBroadcaster } from '@/lib/crypto/vault-broadcast';
import type { VaultBroadcastMessage, VaultEventBroadcaster } from '@/lib/crypto/vault-broadcast';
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
  updateVaultPassphraseColumns,
  updateVaultRecoveryColumns,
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
  private setupKeyVersion: number | null = null;
  private setupUserId: string | null = null;
  private readonly listeners = new Set<VaultListener>();
  private readonly lockCleanups = new Set<VaultLockCleanup>();
  private readonly getClient: () => SupabaseClient;
  private readonly broadcaster: VaultEventBroadcaster | null;

  constructor(
    clientFactory: () => SupabaseClient = createSupabaseBrowserClient,
    enableCrossTabSync: boolean = true,
  ) {
    this.getClient = clientFactory;
    this.broadcaster = enableCrossTabSync
      ? createVaultEventBroadcaster((message) => this.handleBroadcastMessage(message))
      : null;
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
      this.activeDek = null;
      this.setSnapshot({ status: 'needs-setup', userId, keyVersion: null });
      return 'needs-setup';
    }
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
    if (outcome.status === 'conflict') {
      await this.initializeForUser(userId);
      throw new Error(
        'A vault was already set up on another device. Please unlock with your existing passphrase.',
      );
    }
    this.activeDek = created.dek;
    this.setupUserId = userId;
    this.setupKeyVersion = outcome.record.keyVersion;
    if (rememberDevice) {
      await savePersistedDek(userId, outcome.record.keyVersion, created.dek);
    }
    return { recoveryKey: created.recoveryKey };
  }

  /** Marks a freshly set up vault as unlocked after the user confirms saving their recovery key. */
  completeSetupUnlock(userId: string): void {
    if (this.activeDek === null || this.setupUserId !== userId || this.setupKeyVersion === null) {
      throw new VaultLockedError();
    }
    this.setSnapshot({ status: 'unlocked', userId, keyVersion: this.setupKeyVersion });
  }

  /** Always fetches the latest vault row and unlocks it using the user's passphrase. */
  async unlockWithPassphrase(
    userId: string,
    passphrase: string,
    rememberDevice: boolean,
  ): Promise<void> {
    const record = await this.fetchRequiredVaultRecord(userId);
    const unlocked = await unlockVaultWithPassphrase(record, passphrase);
    wipeBytes(unlocked.rawDekBytes);
    await this.activateUnlockedDek(userId, record.keyVersion, unlocked.dek, rememberDevice);
  }

  /** Fetches the latest vault row, unwraps with Recovery Key, and updates only passphrase columns. */
  async recoverWithRecoveryKey(
    userId: string,
    recoveryKey: string,
    newPassphrase: string,
    rememberDevice: boolean,
  ): Promise<void> {
    const record = await this.fetchRequiredVaultRecord(userId);
    const unlocked = await unlockVaultWithRecoveryKey(record, recoveryKey);
    try {
      const updated = await rewrapVaultPassphrase(record, unlocked.rawDekBytes, newPassphrase);
      const saved = await updateVaultPassphraseColumns(this.getClient(), updated, record.updatedAt);
      await this.activateUnlockedDek(userId, saved.keyVersion, unlocked.dek, rememberDevice);
    } finally {
      wipeBytes(unlocked.rawDekBytes);
    }
  }

  /** Re-fetches the latest vault row, verifies current passphrase, and updates only passphrase columns. */
  async changePassphrase(
    userId: string,
    currentPassphrase: string,
    newPassphrase: string,
  ): Promise<void> {
    const record = await this.fetchRequiredVaultRecord(userId);
    const unlocked = await unlockVaultWithPassphrase(record, currentPassphrase);
    try {
      const updated = await rewrapVaultPassphrase(record, unlocked.rawDekBytes, newPassphrase);
      await updateVaultPassphraseColumns(this.getClient(), updated, record.updatedAt);
    } finally {
      wipeBytes(unlocked.rawDekBytes);
    }
  }

  /** Re-fetches the latest vault row, verifies current passphrase, and updates only recovery columns. */
  async regenerateRecoveryKey(
    userId: string,
    currentPassphrase: string,
  ): Promise<{ recoveryKey: string }> {
    const record = await this.fetchRequiredVaultRecord(userId);
    const unlocked = await unlockVaultWithPassphrase(record, currentPassphrase);
    try {
      const { vault: updated, recoveryKey } = await rewrapVaultRecoveryKey(
        record,
        unlocked.rawDekBytes,
      );
      await updateVaultRecoveryColumns(this.getClient(), updated, record.updatedAt);
      return { recoveryKey };
    } finally {
      wipeBytes(unlocked.rawDekBytes);
    }
  }

  /**
   * Locks the vault across all open tabs on this device, clearing keys and
   * decrypted avatar caches while preserving encrypted note drafts.
   */
  async lockVault(userId?: string): Promise<void> {
    const targetUserId = userId ?? this.snapshot.userId;
    this.applyLocalLock(targetUserId);
    if (targetUserId !== null) {
      await deletePersistedDek(targetUserId);
    }
    this.broadcaster?.post({ type: 'locked', userId: targetUserId });
  }

  /** Clears all in-memory keys, IndexedDB keys, encrypted drafts, and notifies other tabs. */
  async resetOnSignOut(): Promise<void> {
    this.applyLocalSignOut();
    clearAllNoteDrafts();
    await clearAllPersistedDeks();
    this.broadcaster?.post({ type: 'signed-out' });
  }

  /** Directly activates a known DEK for unit tests without touching Supabase or IndexedDB. */
  setUnlockedForTesting(userId: string, dek: CryptoKey, keyVersion: number = 1): void {
    this.activeDek = dek;
    this.setSnapshot({ status: 'unlocked', userId, keyVersion });
  }

  private handleBroadcastMessage(message: VaultBroadcastMessage): void {
    if (message.type === 'signed-out') {
      this.applyLocalSignOut();
      return;
    }
    if (message.userId === null || this.snapshot.userId === message.userId) {
      this.applyLocalLock(this.snapshot.userId);
    }
  }

  private applyLocalLock(targetUserId: string | null): void {
    this.activeDek = null;
    this.setupUserId = null;
    this.setupKeyVersion = null;
    this.runLockCleanups();
    if (targetUserId !== null) {
      this.setSnapshot({ status: 'locked', userId: targetUserId, keyVersion: this.snapshot.keyVersion });
    } else {
      this.setSnapshot({ status: 'idle', userId: null, keyVersion: null });
    }
  }

  private applyLocalSignOut(): void {
    this.activeDek = null;
    this.setupUserId = null;
    this.setupKeyVersion = null;
    this.runLockCleanups();
    this.setSnapshot({ status: 'idle', userId: null, keyVersion: null });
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

  private async fetchRequiredVaultRecord(userId: string): Promise<VaultRecord> {
    const fetched = await fetchUserVaultRecord(this.getClient(), userId);
    if (fetched === null) {
      this.setSnapshot({ status: 'needs-setup', userId, keyVersion: null });
      throw new Error('No vault found for this account. Please create a vault first.');
    }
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
