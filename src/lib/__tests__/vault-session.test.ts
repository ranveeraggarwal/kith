/**
 * @fileoverview Unit tests for VaultSessionManager covering initial setup,
 * multi-device 23505 race recovery, passphrase/recovery unlock, rotation,
 * lock cleanup callbacks, and sign-out resets.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createMockSupabaseHarness,
  SUPABASE_TEST_USER_ID,
} from '@/lib/__tests__/supabase-repo-test-helpers';
import type { MockSupabaseHarness } from '@/lib/__tests__/supabase-repo-test-helpers';
import { createInitialVault } from '@/lib/crypto/vault-crypto';
import type { VaultRow } from '@/lib/crypto/vault-db-client';
import { VaultLockedError, VaultSessionManager } from '@/lib/crypto/vault-session';

const FAST_ITERATIONS = 10_000;
let activeHarness: MockSupabaseHarness;

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => activeHarness.client,
}));

beforeEach(() => {
  activeHarness = createMockSupabaseHarness();
});

function toVaultRow(vault: Awaited<ReturnType<typeof createInitialVault>>['vault']): VaultRow {
  return {
    user_id: vault.userId,
    kdf_algorithm: vault.kdfAlgorithm,
    kdf_iterations: vault.kdfIterations,
    passphrase_salt: vault.passphraseSalt,
    wrapped_dek_passphrase: vault.wrappedDekPassphrase,
    recovery_salt: vault.recoverySalt,
    wrapped_dek_recovery: vault.wrappedDekRecovery,
    key_version: vault.keyVersion,
  };
}

describe('VaultSessionManager lifecycle', () => {
  it('detects needs-setup when no vault exists and transitions to unlocked on completion', async () => {
    const session = new VaultSessionManager();

    activeHarness.queueOutcome({ data: null, error: null });
    expect(await session.initializeForUser(SUPABASE_TEST_USER_ID)).toBe('needs-setup');
    expect(session.getSnapshot().status).toBe('needs-setup');
    expect(() => session.requireActiveDek(SUPABASE_TEST_USER_ID)).toThrow(VaultLockedError);

    activeHarness.queueOutcome({ data: null, error: null });
    const { recoveryKey } = await session.setupVault(
      SUPABASE_TEST_USER_ID,
      'my tactile journal key',
      false,
    );
    expect(recoveryKey).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-/);
    expect(activeHarness.calls[1].table).toBe('user_vaults');
    expect(activeHarness.calls[1].action).toBe('insert');

    expect(session.getSnapshot().status).toBe('needs-setup');
    session.completeSetupUnlock(SUPABASE_TEST_USER_ID);
    expect(session.getSnapshot().status).toBe('unlocked');
    expect(session.requireActiveDek(SUPABASE_TEST_USER_ID).dek.extractable).toBe(false);
  });

  it('handles simultaneous two-device vault setup conflict (23505) gracefully', async () => {
    const session = new VaultSessionManager();
    const existing = await createInitialVault(
      SUPABASE_TEST_USER_ID,
      'first device passphrase',
      FAST_ITERATIONS,
    );

    activeHarness.queueOutcome({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    });
    activeHarness.queueOutcome({ data: toVaultRow(existing.vault), error: null });

    await expect(
      session.setupVault(SUPABASE_TEST_USER_ID, 'second device passphrase', false),
    ).rejects.toThrow('already set up on another device');
    expect(session.getSnapshot().status).toBe('locked');
  });

  it('unlocks with passphrase, recovers with recovery key, rotates credentials, and runs lock cleanups', async () => {
    const session = new VaultSessionManager();
    const cleanupSpy = vi.fn();
    session.registerLockCleanup(cleanupSpy);

    const existing = await createInitialVault(
      SUPABASE_TEST_USER_ID,
      'original journal phrase',
      FAST_ITERATIONS,
    );
    activeHarness.queueOutcome({ data: toVaultRow(existing.vault), error: null });
    expect(await session.initializeForUser(SUPABASE_TEST_USER_ID)).toBe('locked');

    await session.unlockWithPassphrase(SUPABASE_TEST_USER_ID, 'original journal phrase', false);
    expect(session.getSnapshot().status).toBe('unlocked');

    activeHarness.queueOutcome({ data: null, error: null });
    await session.changePassphrase(
      SUPABASE_TEST_USER_ID,
      'original journal phrase',
      'rotated journal phrase',
    );
    expect(activeHarness.calls[activeHarness.calls.length - 1].action).toBe('update');

    activeHarness.queueOutcome({ data: null, error: null });
    const { recoveryKey: freshRecoveryKey } = await session.regenerateRecoveryKey(
      SUPABASE_TEST_USER_ID,
      'rotated journal phrase',
    );
    expect(freshRecoveryKey).not.toBe(existing.recoveryKey);

    await session.lockVault(SUPABASE_TEST_USER_ID);
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().status).toBe('locked');
    expect(() => session.requireActiveDek(SUPABASE_TEST_USER_ID)).toThrow(VaultLockedError);

    activeHarness.queueOutcome({ data: null, error: null });
    await session.recoverWithRecoveryKey(
      SUPABASE_TEST_USER_ID,
      freshRecoveryKey,
      'recovered journal phrase',
      false,
    );
    expect(session.getSnapshot().status).toBe('unlocked');

    await session.resetOnSignOut();
    expect(cleanupSpy).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().status).toBe('idle');
  });
});
