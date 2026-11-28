/**
 * @fileoverview Supabase `public.user_vaults` PostgREST table adapter mapping
 * between snake_case database rows and domain `VaultRecord` objects.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import type { VaultRecord } from '@/lib/crypto/vault-crypto';

const VAULT_COLUMNS =
  'user_id, kdf_algorithm, kdf_iterations, passphrase_salt, wrapped_dek_passphrase, recovery_salt, wrapped_dek_recovery, key_version';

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
  };
}

function toVaultRow(vault: VaultRecord): VaultRow {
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
): Promise<'ok' | 'conflict'> {
  const { error } = await client.from('user_vaults').insert(toVaultRow(vault));
  if (error === null) {
    return 'ok';
  }
  if (error.code === '23505') {
    return 'conflict';
  }
  throw new Error(error.message);
}

/** Updates an existing `user_vaults` row with re-wrapped DEK columns. */
export async function updateUserVaultRecord(
  client: SupabaseClient,
  vault: VaultRecord,
): Promise<void> {
  const row = toVaultRow(vault);
  const { error } = await client
    .from('user_vaults')
    .update({
      kdf_algorithm: row.kdf_algorithm,
      kdf_iterations: row.kdf_iterations,
      passphrase_salt: row.passphrase_salt,
      wrapped_dek_passphrase: row.wrapped_dek_passphrase,
      recovery_salt: row.recovery_salt,
      wrapped_dek_recovery: row.wrapped_dek_recovery,
      key_version: row.key_version,
    })
    .eq('user_id', vault.userId);
  if (error !== null) {
    throw new Error(error.message);
  }
}
