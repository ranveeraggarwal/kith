/**
 * @fileoverview Vault key-wrapping primitives for Kith E2EE: PBKDF2-SHA256
 * KEK derivation, initial vault creation, passphrase/recovery-key unlocking,
 * and DEK re-wrapping for passphrase or recovery-key rotation.
 */

import {
  base64ToBytes,
  bytesToBase64,
  encodeCrockfordRecoveryKey,
  normalizeRecoveryKey,
  toArrayBuffer,
  wipeBytes,
} from '@/lib/crypto/encoding';
import {
  decryptBytesFromEnvelope,
  encryptBytesToEnvelope,
  isEncryptedEnvelope,
  randomBytes,
  requireSubtleCrypto,
} from '@/lib/crypto/payload-crypto';

/** Supported KDF algorithm stored in `public.user_vaults`. */
export const VAULT_KDF_ALGORITHM = 'PBKDF2-SHA256';
/** Default OWASP-aligned PBKDF2 iteration count for passphrase wrapping. */
export const VAULT_KDF_ITERATIONS = 600_000;
/** Minimum accepted vault passphrase length. */
export const MIN_VAULT_PASSPHRASE_LENGTH = 10;
/** Maximum accepted vault passphrase length. */
export const MAX_VAULT_PASSPHRASE_LENGTH = 256;
/** Current DEK version written on newly created vaults and encrypted rows. */
export const CURRENT_KEY_VERSION = 1;

const AES_KEY_BITS = 256;
const DEK_BYTE_LENGTH = 32;
const SALT_BYTE_LENGTH = 16;
const RECOVERY_RANDOM_BYTES = 20;
const TEXT_ENCODER = new TextEncoder();

/** Domain representation of a row in `public.user_vaults`. */
export interface VaultRecord {
  userId: string;
  kdfAlgorithm: string;
  kdfIterations: number;
  passphraseSalt: string;
  wrappedDekPassphrase: string;
  recoverySalt: string;
  wrappedDekRecovery: string;
  keyVersion: number;
  updatedAt?: string;
}

/** Result returned when initializing a brand-new user vault. */
export interface CreatedVaultResult {
  vault: VaultRecord;
  dek: CryptoKey;
  recoveryKey: string;
}

/** Result returned when unwrapping an existing vault DEK. */
export interface UnlockedVaultResult {
  dek: CryptoKey;
  rawDekBytes: Uint8Array;
}

function buildWrapAad(
  userId: string,
  purpose: 'passphrase' | 'recovery',
  keyVersion: number,
): string {
  return `kith:vault-wrap:v1:${userId}:${purpose}:${keyVersion}`;
}

/** Validates a user-chosen vault passphrase without trimming internal spaces. */
export function validateVaultPassphrase(passphrase: string): string {
  if (passphrase.length < MIN_VAULT_PASSPHRASE_LENGTH) {
    throw new Error(
      `Passphrase must be at least ${MIN_VAULT_PASSPHRASE_LENGTH} characters long.`,
    );
  }
  if (passphrase.length > MAX_VAULT_PASSPHRASE_LENGTH) {
    throw new Error(
      `Passphrase must be ${MAX_VAULT_PASSPHRASE_LENGTH} characters or fewer.`,
    );
  }
  return passphrase;
}

/** Generates a 160-bit random Crockford Base32 recovery key (`XXXX-XXXX-...`). */
export function generateRecoveryKey(): string {
  return encodeCrockfordRecoveryKey(randomBytes(RECOVERY_RANDOM_BYTES));
}

/** Imports raw 32-byte DEK material as a non-extractable AES-256-GCM CryptoKey. */
export async function importNonExtractableDek(rawDekBytes: Uint8Array): Promise<CryptoKey> {
  if (rawDekBytes.length !== DEK_BYTE_LENGTH) {
    throw new Error('Invalid encryption key length.');
  }
  return requireSubtleCrypto().importKey(
    'raw',
    toArrayBuffer(rawDekBytes),
    { name: 'AES-GCM', length: AES_KEY_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Derives an ephemeral AES-256-GCM Key Encryption Key from a secret and Base64 salt. */
export async function deriveWrappingKey(
  secret: string,
  saltBase64: string,
  iterations: number,
): Promise<CryptoKey> {
  const subtle = requireSubtleCrypto();
  const saltBytes = base64ToBytes(saltBase64);
  const keyMaterial = await subtle.importKey(
    'raw',
    toArrayBuffer(TEXT_ENCODER.encode(secret)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: AES_KEY_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Creates a new user vault with a random DEK wrapped by both passphrase and recovery key. */
export async function createInitialVault(
  userId: string,
  passphrase: string,
  iterations: number = VAULT_KDF_ITERATIONS,
): Promise<CreatedVaultResult> {
  validateVaultPassphrase(passphrase);
  const rawDekBytes = randomBytes(DEK_BYTE_LENGTH);
  const recoveryKey = generateRecoveryKey();
  const passphraseSalt = bytesToBase64(randomBytes(SALT_BYTE_LENGTH));
  const recoverySalt = bytesToBase64(randomBytes(SALT_BYTE_LENGTH));

  try {
    const [passphraseKek, recoveryKek, dek] = await Promise.all([
      deriveWrappingKey(passphrase, passphraseSalt, iterations),
      deriveWrappingKey(recoveryKey, recoverySalt, iterations),
      importNonExtractableDek(rawDekBytes),
    ]);
    const [wrappedPassphrase, wrappedRecovery] = await Promise.all([
      encryptBytesToEnvelope(
        passphraseKek,
        rawDekBytes,
        buildWrapAad(userId, 'passphrase', CURRENT_KEY_VERSION),
      ),
      encryptBytesToEnvelope(
        recoveryKek,
        rawDekBytes,
        buildWrapAad(userId, 'recovery', CURRENT_KEY_VERSION),
      ),
    ]);

    return {
      vault: {
        userId,
        kdfAlgorithm: VAULT_KDF_ALGORITHM,
        kdfIterations: iterations,
        passphraseSalt,
        wrappedDekPassphrase: JSON.stringify(wrappedPassphrase),
        recoverySalt,
        wrappedDekRecovery: JSON.stringify(wrappedRecovery),
        keyVersion: CURRENT_KEY_VERSION,
      },
      dek,
      recoveryKey,
    };
  } finally {
    wipeBytes(rawDekBytes);
  }
}

async function unwrapVaultSecret(
  vault: VaultRecord,
  secret: string,
  saltBase64: string,
  wrappedJson: string,
  purpose: 'passphrase' | 'recovery',
  failureMessage: string,
): Promise<UnlockedVaultResult> {
  if (vault.kdfAlgorithm !== VAULT_KDF_ALGORITHM) {
    throw new Error(`Unsupported vault KDF algorithm: ${vault.kdfAlgorithm}.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(wrappedJson);
  } catch {
    throw new Error('Stored vault key envelope is corrupted.');
  }
  if (!isEncryptedEnvelope(parsed)) {
    throw new Error('Stored vault key envelope has an unsupported format.');
  }
  const kek = await deriveWrappingKey(secret, saltBase64, vault.kdfIterations);
  let rawDekBytes: Uint8Array;
  try {
    rawDekBytes = await decryptBytesFromEnvelope(
      kek,
      parsed,
      buildWrapAad(vault.userId, purpose, vault.keyVersion),
    );
  } catch {
    throw new Error(failureMessage);
  }
  const dek = await importNonExtractableDek(rawDekBytes);
  return { dek, rawDekBytes };
}

/** Unwraps an existing user vault using the user's Vault Passphrase. */
export async function unlockVaultWithPassphrase(
  vault: VaultRecord,
  passphrase: string,
): Promise<UnlockedVaultResult> {
  if (passphrase.length === 0) {
    throw new Error('Please enter your vault passphrase.');
  }
  return unwrapVaultSecret(
    vault,
    passphrase,
    vault.passphraseSalt,
    vault.wrappedDekPassphrase,
    'passphrase',
    'Incorrect vault passphrase. Please try again.',
  );
}

/** Unwraps an existing user vault using the user's Recovery Key. */
export async function unlockVaultWithRecoveryKey(
  vault: VaultRecord,
  recoveryKeyInput: string,
): Promise<UnlockedVaultResult> {
  const normalizedKey = normalizeRecoveryKey(recoveryKeyInput);
  return unwrapVaultSecret(
    vault,
    normalizedKey,
    vault.recoverySalt,
    vault.wrappedDekRecovery,
    'recovery',
    'Invalid recovery key. Please check the characters and try again.',
  );
}

/** Re-wraps an existing DEK under a new passphrase without re-encrypting journal rows. */
export async function rewrapVaultPassphrase(
  vault: VaultRecord,
  rawDekBytes: Uint8Array,
  newPassphrase: string,
  iterations: number = VAULT_KDF_ITERATIONS,
): Promise<VaultRecord> {
  validateVaultPassphrase(newPassphrase);
  const nextSalt = bytesToBase64(randomBytes(SALT_BYTE_LENGTH));
  const kek = await deriveWrappingKey(newPassphrase, nextSalt, iterations);
  const wrapped = await encryptBytesToEnvelope(
    kek,
    rawDekBytes,
    buildWrapAad(vault.userId, 'passphrase', vault.keyVersion),
  );
  return {
    ...vault,
    kdfAlgorithm: VAULT_KDF_ALGORITHM,
    kdfIterations: iterations,
    passphraseSalt: nextSalt,
    wrappedDekPassphrase: JSON.stringify(wrapped),
  };
}

/** Generates a fresh recovery key and re-wraps the existing DEK under it. */
export async function rewrapVaultRecoveryKey(
  vault: VaultRecord,
  rawDekBytes: Uint8Array,
  iterations: number = vault.kdfIterations,
): Promise<{ vault: VaultRecord; recoveryKey: string }> {
  const recoveryKey = generateRecoveryKey();
  const nextSalt = bytesToBase64(randomBytes(SALT_BYTE_LENGTH));
  const kek = await deriveWrappingKey(recoveryKey, nextSalt, iterations);
  const wrapped = await encryptBytesToEnvelope(
    kek,
    rawDekBytes,
    buildWrapAad(vault.userId, 'recovery', vault.keyVersion),
  );
  return {
    vault: {
      ...vault,
      recoverySalt: nextSalt,
      wrappedDekRecovery: JSON.stringify(wrapped),
    },
    recoveryKey,
  };
}
