/**
 * @fileoverview React hook synchronizing an authenticated user's E2EE vault
 * lifecycle (auto-unlocked in Local Preview Mode; checking/setup/locked/unlocked
 * in live Supabase mode).
 */

'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

import { getVaultSession } from '@/lib/crypto/vault-session';
import type { VaultSnapshot } from '@/lib/crypto/vault-session';
import type { SessionUser } from '@/lib/types';

/** Effective vault gate status consumed by authenticated screens. */
export type VaultGateState = 'checking' | 'needs-setup' | 'locked' | 'unlocked' | 'error';

/** Return contract for `useVaultGate`. */
export interface UseVaultGateResult {
  gateState: VaultGateState;
  vaultError: string | null;
  retryVaultCheck: () => void;
  lockVault: () => Promise<void>;
}

const SERVER_SNAPSHOT: VaultSnapshot = { status: 'idle', userId: null, keyVersion: null };

function subscribeVault(callback: () => void): () => void {
  return getVaultSession().subscribe(callback);
}

function getClientVaultSnapshot(): VaultSnapshot {
  return getVaultSession().getSnapshot();
}

function getServerVaultSnapshot(): VaultSnapshot {
  return SERVER_SNAPSHOT;
}

/**
 * Coordinates E2EE vault initialization and live status updates for `user`.
 * Local Preview Mode sessions bypass vault locking automatically.
 */
export function useVaultGate(user: SessionUser | null): UseVaultGateResult {
  const snapshot = useSyncExternalStore(
    subscribeVault,
    getClientVaultSnapshot,
    getServerVaultSnapshot,
  );
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState<number>(0);

  const userId = user?.id ?? null;
  const isPreviewMode = user?.isPreviewMode ?? true;

  useEffect(() => {
    if (userId === null || isPreviewMode) {
      return undefined;
    }
    let active = true;
    const targetUserId = userId;
    async function initVault(): Promise<void> {
      setVaultError(null);
      try {
        await getVaultSession().initializeForUser(targetUserId);
      } catch (error: unknown) {
        if (active) {
          setVaultError(
            error instanceof Error && error.message.trim().length > 0
              ? error.message
              : 'Could not check your encryption vault.',
          );
        }
      }
    }
    void initVault();
    return () => {
      active = false;
    };
  }, [userId, isPreviewMode, retryCounter]);

  async function lockVault(): Promise<void> {
    if (userId === null || isPreviewMode) {
      return;
    }
    await getVaultSession().lockVault(userId);
  }

  let gateState: VaultGateState;
  if (user === null) {
    gateState = 'checking';
  } else if (user.isPreviewMode) {
    gateState = 'unlocked';
  } else if (vaultError !== null) {
    gateState = 'error';
  } else if (snapshot.userId !== user.id || snapshot.status === 'idle') {
    gateState = 'checking';
  } else {
    gateState = snapshot.status;
  }

  return {
    gateState,
    vaultError,
    retryVaultCheck: () => setRetryCounter((count) => count + 1),
    lockVault,
  };
}
