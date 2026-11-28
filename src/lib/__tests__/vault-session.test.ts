/**
 * @fileoverview Unit tests for VaultSessionManager covering initial setup,
 * multi-device 23505 race recovery, fresh re-fetches, targeted partial updates,
 * updated_at optimistic concurrency guards, draft preservation on lock, and
 * cross-tab BroadcastChannel lock propagation.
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

function toVaultRow(
  vault: Awaited<ReturnType<typeof createInitialVault>>['vault'],
  updatedAt: string = '2026-11-28T10:00:00.000Z',
): VaultRow {
  return {
    user_id: vault.userId,
    kdf_algorithm: vault.kdfAlgorithm,
    kdf_iterations: vault.kdfIterations,
    passphrase_salt: vault.passphraseSalt,
    wrapped_dek_passphrase: vault.wrappedDekPassphrase,
    recovery_salt: vault.recoverySalt,
    wrapped_dek_recovery: vault.wrappedDekRecovery,
    key_version: vault.keyVersion,
    updated_at: updatedAt,
  };
}

describe('VaultSessionManager lifecycle and concurrency', () => {
  it('detects needs-setup when no vault exists and transitions to unlocked on completion', async () => {
    const session = new VaultSessionManager(undefined, false);

    activeHarness.queueOutcome({ data: null, error: null });
    expect(await session.initializeForUser(SUPABASE_TEST_USER_ID)).toBe('needs-setup');
    expect(session.getSnapshot().status).toBe('needs-setup');
    expect(() => session.requireActiveDek(SUPABASE_TEST_USER_ID)).toThrow(VaultLockedError);

    activeHarness.queueOutcome({ data: { key_version: 1, updated_at: '2026-11-28T10:00:00.000Z' }, error: null });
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
    const session = new VaultSessionManager(undefined, false);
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

  it('re-fetches before verification, sends targeted column patches, and rejects stale concurrent updates', async () => {
    const session = new VaultSessionManager(undefined, false);
    const cleanupSpy = vi.fn();
    session.registerLockCleanup(cleanupSpy);

    const existing = await createInitialVault(
      SUPABASE_TEST_USER_ID,
      'original journal phrase',
      FAST_ITERATIONS,
    );
    const v1Row = toVaultRow(existing.vault, '2026-11-28T10:00:00.000Z');

    // 1. initializeForUser fetches v1Row -> locked
    activeHarness.queueOutcome({ data: v1Row, error: null });
    expect(await session.initializeForUser(SUPABASE_TEST_USER_ID)).toBe('locked');

    // 2. unlockWithPassphrase re-fetches fresh row before verifying
    activeHarness.queueOutcome({ data: v1Row, error: null });
    await session.unlockWithPassphrase(SUPABASE_TEST_USER_ID, 'original journal phrase', false);
    expect(session.getSnapshot().status).toBe('unlocked');

    // 3. changePassphrase re-fetches v1Row and patches ONLY passphrase columns
    activeHarness.queueOutcome({ data: v1Row, error: null });
    const v2RowPlaceholder: VaultRow = { ...v1Row, updated_at: '2026-11-28T10:01:00.000Z' };
    activeHarness.queueOutcome({ data: v2RowPlaceholder, error: null });
    await session.changePassphrase(
      SUPABASE_TEST_USER_ID,
      'original journal phrase',
      'rotated journal phrase',
    );
    const passPatch = activeHarness.calls[activeHarness.calls.length - 1].payload ?? {};
    expect(Object.keys(passPatch).sort()).toEqual([
      'kdf_algorithm',
      'kdf_iterations',
      'passphrase_salt',
      'wrapped_dek_passphrase',
    ]);
    expect('wrapped_dek_recovery' in passPatch).toBe(false);

    // Build real v2Row reflecting the rotated passphrase patch
    const v2Row: VaultRow = {
      ...v1Row,
      kdf_algorithm: String(passPatch.kdf_algorithm),
      kdf_iterations: Number(passPatch.kdf_iterations),
      passphrase_salt: String(passPatch.passphrase_salt),
      wrapped_dek_passphrase: String(passPatch.wrapped_dek_passphrase),
      updated_at: '2026-11-28T10:01:00.000Z',
    };

    // 4. regenerateRecoveryKey re-fetches v2Row (accepts rotated passphrase) and patches ONLY recovery columns
    activeHarness.queueOutcome({ data: v2Row, error: null });
    activeHarness.queueOutcome({ data: { ...v2Row, updated_at: '2026-11-28T10:02:00.000Z' }, error: null });
    const { recoveryKey: freshRecoveryKey } = await session.regenerateRecoveryKey(
      SUPABASE_TEST_USER_ID,
      'rotated journal phrase',
    );
    expect(freshRecoveryKey).not.toBe(existing.recoveryKey);
    const recoveryPatch = activeHarness.calls[activeHarness.calls.length - 1].payload ?? {};
    expect(Object.keys(recoveryPatch).sort()).toEqual([
      'recovery_salt',
      'wrapped_dek_recovery',
    ]);
    expect('wrapped_dek_passphrase' in recoveryPatch).toBe(false);

    // 5. Optimistic concurrency conflict: update returns null (0 rows matched updated_at) -> rejects cleanly
    activeHarness.queueOutcome({ data: v2Row, error: null });
    activeHarness.queueOutcome({ data: null, error: null });
    await expect(
      session.changePassphrase(
        SUPABASE_TEST_USER_ID,
        'rotated journal phrase',
        'another new passphrase',
      ),
    ).rejects.toThrow('updated on another device');

    // 6. Lock vault runs cleanup and clears in-memory DEK
    await session.lockVault(SUPABASE_TEST_USER_ID);
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().status).toBe('locked');
    expect(() => session.requireActiveDek(SUPABASE_TEST_USER_ID)).toThrow(VaultLockedError);

    // 7. Recover using fresh recovery key
    const v3Row: VaultRow = {
      ...v2Row,
      recovery_salt: String(recoveryPatch.recovery_salt),
      wrapped_dek_recovery: String(recoveryPatch.wrapped_dek_recovery),
      updated_at: '2026-11-28T10:02:00.000Z',
    };
    activeHarness.queueOutcome({ data: v3Row, error: null });
    activeHarness.queueOutcome({ data: { ...v3Row, updated_at: '2026-11-28T10:03:00.000Z' }, error: null });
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

  it('propagates vault lock across tabs via BroadcastChannel', async () => {
    const dek = (await createInitialVault(SUPABASE_TEST_USER_ID, 'cross tab passphrase', FAST_ITERATIONS)).dek;
    const tabA = new VaultSessionManager(undefined, true);
    const tabB = new VaultSessionManager(undefined, true);
    const cleanupB = vi.fn();
    tabB.registerLockCleanup(cleanupB);

    tabA.setUnlockedForTesting(SUPABASE_TEST_USER_ID, dek);
    tabB.setUnlockedForTesting(SUPABASE_TEST_USER_ID, dek);

    await tabA.lockVault(SUPABASE_TEST_USER_ID);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(tabA.getSnapshot().status).toBe('locked');
    if (typeof BroadcastChannel !== 'undefined') {
      expect(tabB.getSnapshot().status).toBe('locked');
      expect(cleanupB).toHaveBeenCalledTimes(1);
    }
  });
});
