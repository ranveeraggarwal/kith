/**
 * @fileoverview Supabase `public.user_vaults` PostgREST table adapter with
 * targeted column updates and `updated_at` optimistic concurrency checks.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import type { VaultRecord } from '@/lib/crypto/vault-crypto';

const VAULT_COLUMNS =
  'user_id, kdf_algorithm, kdf_iterations, passphrase_salt, wrapped_dek_passphrase, recovery_salt, wrapped_dek_recovery, key_version, updated_at';

const VAULT_CONFLICT_MESSAGE =
  'Your vault security settings were updated on another device. Please try again.';

/** Raw Postgres row shape for `public.user_vaults`. */
export interface VaultRow {
  user_id: string;
  kdf_algorithm: string;
  kdf_iterations: number;
  passphrase_salt: string;
  wrapped_dek_passphrase: string;
  recovery_salt: string;
  wrapped_dek_recovery: string;
  key_version: number;
  updated_at?: string;
}

function mapVaultRow(row: VaultRow): VaultRecord {
  return {
    userId: row.user_id,
    kdfAlgorithm: row.kdf_algorithm,
    kdfIterations: row.kdf_iterations,
    passphraseSalt: row.passphrase_salt,
    wrappedDekPassphrase: row.wrapped_dek_passphrase,
    recoverySalt: row.recovery_salt,
    wrappedDekRecovery: row.wrapped_dek_recovery,
    keyVersion: row.key_version,
    updatedAt: row.updated_at,
  };
}

function toVaultInsertRow(vault: VaultRecord): Omit<VaultRow, 'updated_at'> {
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

/** Fetches the user's `user_vaults` row, returning `null` if none exists yet. */
export async function fetchUserVaultRecord(
  client: SupabaseClient,
  userId: string,
): Promise<VaultRecord | null> {
  const { data, error } = await client
    .from('user_vaults')
    .select(VAULT_COLUMNS)
    .eq('user_id', userId)
    .maybeSingle()
    .overrideTypes<VaultRow, { merge: false }>();
  if (error !== null) {
    throw new Error(error.message);
  }
  return data !== null ? mapVaultRow(data) : null;
}

/** Inserts a new `user_vaults` row, returning `'conflict'` on unique violation (`23505`). */
export async function insertUserVaultRecord(
  client: SupabaseClient,
  vault: VaultRecord,
): Promise<{ status: 'ok'; record: VaultRecord } | { status: 'conflict' }> {
  const { data, error } = await client
    .from('user_vaults')
    .insert(toVaultInsertRow(vault))
    .select(VAULT_COLUMNS)
    .maybeSingle()
    .overrideTypes<VaultRow, { merge: false }>();
  if (error !== null) {
    if (error.code === '23505') {
      return { status: 'conflict' };
    }
    throw new Error(error.message);
  }
  return { status: 'ok', record: data !== null ? mapVaultRow(data) : vault };
}

async function applyGuardedVaultPatch(
  client: SupabaseClient,
  userId: string,
  expectedUpdatedAt: string | undefined,
  patch: Record<string, string | number>,
): Promise<VaultRecord> {
  let query = client.from('user_vaults').update(patch).eq('user_id', userId);
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt.length > 0) {
    query = query.eq('updated_at', expectedUpdatedAt);
  }
  const { data, error } = await query
    .select(VAULT_COLUMNS)
    .maybeSingle()
    .overrideTypes<VaultRow, { merge: false }>();
  if (error !== null) {
    throw new Error(error.message);
  }
  if (data === null) {
    throw new Error(VAULT_CONFLICT_MESSAGE);
  }
  return mapVaultRow(data);
}

/**
 * Updates only the passphrase-wrapping columns of `user_vaults`, guarded by
 * `expectedUpdatedAt` so concurrent recovery-key changes are never clobbered.
 */
export async function updateVaultPassphraseColumns(
  client: SupabaseClient,
  vault: VaultRecord,
  expectedUpdatedAt: string | undefined,
): Promise<VaultRecord> {
  return applyGuardedVaultPatch(client, vault.userId, expectedUpdatedAt, {
    kdf_algorithm: vault.kdfAlgorithm,
    kdf_iterations: vault.kdfIterations,
    passphrase_salt: vault.passphraseSalt,
    wrapped_dek_passphrase: vault.wrappedDekPassphrase,
  });
}

/**
 * Updates only the recovery-key-wrapping columns of `user_vaults`, guarded by
 * `expectedUpdatedAt` so concurrent passphrase changes are never clobbered.
 */
export async function updateVaultRecoveryColumns(
  client: SupabaseClient,
  vault: VaultRecord,
  expectedUpdatedAt: string | undefined,
): Promise<VaultRecord> {
  return applyGuardedVaultPatch(client, vault.userId, expectedUpdatedAt, {
    recovery_salt: vault.recoverySalt,
    wrapped_dek_recovery: vault.wrappedDekRecovery,
  });
}
