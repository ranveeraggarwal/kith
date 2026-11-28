/**
 * @fileoverview Unit tests for Kith E2EE encoding, PBKDF2-SHA256 key wrapping,
 * recovery key rotation, and AAD-authenticated AES-256-GCM payloads.
 */

import { describe, expect, it } from 'vitest';

import {
  base64ToBytes,
  bytesToBase64,
  normalizeRecoveryKey,
  wipeBytes,
} from '@/lib/crypto/encoding';
import {
  buildAvatarAad,
  buildFriendAad,
  buildNoteAad,
  decryptBinaryPayload,
  decryptJsonPayload,
  encryptBinaryPayload,
  encryptJsonPayload,
} from '@/lib/crypto/payload-crypto';
import {
  createInitialVault,
  generateRecoveryKey,
  MIN_VAULT_PASSPHRASE_LENGTH,
  rewrapVaultPassphrase,
  rewrapVaultRecoveryKey,
  unlockVaultWithPassphrase,
  unlockVaultWithRecoveryKey,
  validateVaultPassphrase,
} from '@/lib/crypto/vault-crypto';

const FAST_TEST_ITERATIONS = 10_000;
const TEST_USER_ID = '11111111-1111-4111-8111-111111111111';

describe('crypto encoding and recovery key normalization', () => {
  it('round-trips arbitrary byte arrays through Base64 and rejects malformed strings', () => {
    const sample = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
    const encoded = bytesToBase64(sample);
    expect(base64ToBytes(encoded)).toEqual(sample);
    expect(() => base64ToBytes('')).toThrow('Invalid base64');
    expect(() => base64ToBytes('not!base64!')).toThrow('Invalid base64');
  });

  it('generates 32-char grouped Crockford Base32 recovery keys and normalizes ambiguous input', () => {
    const key = generateRecoveryKey();
    expect(key).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){7}$/);

    const messy = key.toLowerCase().replaceAll('-', ' ').replaceAll('1', 'l').replaceAll('0', 'o');
    expect(normalizeRecoveryKey(messy)).toBe(key);

    expect(() => normalizeRecoveryKey('SHORT')).toThrow('32 characters');
    expect(() => normalizeRecoveryKey('U'.repeat(32))).toThrow('invalid characters');
  });

  it('zeroes mutable byte buffers with wipeBytes', () => {
    const secret = new Uint8Array([9, 8, 7, 6]);
    wipeBytes(secret);
    expect(secret).toEqual(new Uint8Array([0, 0, 0, 0]));
  });
});

describe('vault envelope encryption lifecycle', () => {
  it('enforces passphrase length bounds', () => {
    expect(() => validateVaultPassphrase('short')).toThrow(
      `at least ${MIN_VAULT_PASSPHRASE_LENGTH} characters`,
    );
    expect(() => validateVaultPassphrase('a'.repeat(257))).toThrow('256 characters');
    expect(validateVaultPassphrase('warm paper journal')).toBe('warm paper journal');
  });

  it('unwraps identical DEK from both passphrase and recovery key and rejects wrong secrets', async () => {
    const created = await createInitialVault(TEST_USER_ID, 'correct horse battery', FAST_TEST_ITERATIONS);
    expect(created.dek.extractable).toBe(false);

    const aad = buildFriendAad(TEST_USER_ID, 'friend-1');
    const ciphertext = await encryptJsonPayload(
      created.dek,
      { firstName: 'Maya', pinnedContext: 'Loves matcha' },
      aad,
    );
    expect(ciphertext).not.toContain('Maya');
    expect(ciphertext).not.toContain('matcha');

    const viaPassphrase = await unlockVaultWithPassphrase(created.vault, 'correct horse battery');
    expect(viaPassphrase.dek.extractable).toBe(false);
    expect(await decryptJsonPayload(viaPassphrase.dek, ciphertext, aad)).toEqual({
      firstName: 'Maya',
      pinnedContext: 'Loves matcha',
    });
    wipeBytes(viaPassphrase.rawDekBytes);

    const viaRecovery = await unlockVaultWithRecoveryKey(
      created.vault,
      created.recoveryKey.toLowerCase().replaceAll('-', ''),
    );
    expect(await decryptJsonPayload(viaRecovery.dek, ciphertext, aad)).toEqual({
      firstName: 'Maya',
      pinnedContext: 'Loves matcha',
    });
    wipeBytes(viaRecovery.rawDekBytes);

    await expect(
      unlockVaultWithPassphrase(created.vault, 'wrong passphrase here'),
    ).rejects.toThrow('Incorrect vault passphrase');
    await expect(
      unlockVaultWithRecoveryKey(created.vault, generateRecoveryKey()),
    ).rejects.toThrow('Invalid recovery key');
  });

  it('rotates passphrase and recovery key without re-encrypting existing data', async () => {
    const created = await createInitialVault(TEST_USER_ID, 'initial secret phrase', FAST_TEST_ITERATIONS);
    const aad = buildNoteAad(TEST_USER_ID, 'friend-1', 'note-1');
    const noteCiphertext = await encryptJsonPayload(
      created.dek,
      { contentHtml: '<p>Private memory</p>', noteDate: '2026-11-28', isMeetup: true },
      aad,
    );

    const unlocked1 = await unlockVaultWithPassphrase(created.vault, 'initial secret phrase');
    const rotatedPassVault = await rewrapVaultPassphrase(
      created.vault,
      unlocked1.rawDekBytes,
      'brand new secret phrase',
      FAST_TEST_ITERATIONS,
    );
    wipeBytes(unlocked1.rawDekBytes);

    await expect(
      unlockVaultWithPassphrase(rotatedPassVault, 'initial secret phrase'),
    ).rejects.toThrow('Incorrect vault passphrase');

    const unlocked2 = await unlockVaultWithPassphrase(rotatedPassVault, 'brand new secret phrase');
    expect(await decryptJsonPayload(unlocked2.dek, noteCiphertext, aad)).toEqual({
      contentHtml: '<p>Private memory</p>',
      noteDate: '2026-11-28',
      isMeetup: true,
    });

    const { vault: rotatedRecoveryVault, recoveryKey: newRecoveryKey } =
      await rewrapVaultRecoveryKey(rotatedPassVault, unlocked2.rawDekBytes, FAST_TEST_ITERATIONS);
    wipeBytes(unlocked2.rawDekBytes);

    await expect(
      unlockVaultWithRecoveryKey(rotatedRecoveryVault, created.recoveryKey),
    ).rejects.toThrow('Invalid recovery key');

    const unlocked3 = await unlockVaultWithRecoveryKey(rotatedRecoveryVault, newRecoveryKey);
    expect(await decryptJsonPayload(unlocked3.dek, noteCiphertext, aad)).toEqual({
      contentHtml: '<p>Private memory</p>',
      noteDate: '2026-11-28',
      isMeetup: true,
    });
    wipeBytes(unlocked3.rawDekBytes);
  });
});

describe('AES-256-GCM payload authentication and tamper rejection', () => {
  it('uses fresh random IVs per write and rejects swapped AAD or tampered JSON ciphertext', async () => {
    const { dek } = await createInitialVault(TEST_USER_ID, 'another strong phrase', FAST_TEST_ITERATIONS);
    const aad = buildFriendAad(TEST_USER_ID, 'friend-1');

    const first = await encryptJsonPayload(dek, { firstName: 'Sam' }, aad);
    const second = await encryptJsonPayload(dek, { firstName: 'Sam' }, aad);
    expect(first).not.toBe(second);

    await expect(
      decryptJsonPayload(dek, first, buildFriendAad(TEST_USER_ID, 'friend-2')),
    ).rejects.toThrow();
    await expect(
      decryptJsonPayload(dek, first, buildFriendAad('other-user', 'friend-1')),
    ).rejects.toThrow();

    const parsed = JSON.parse(first) as { v: number; iv: string; ct: string };
    const ctBytes = base64ToBytes(parsed.ct);
    ctBytes[0] ^= 0xff;
    const tampered = JSON.stringify({ ...parsed, ct: bytesToBase64(ctBytes) });
    await expect(decryptJsonPayload(dek, tampered, aad)).rejects.toThrow();
  });

  it('encrypts and decrypts binary avatar payloads with magic header and AAD verification', async () => {
    const { dek } = await createInitialVault(TEST_USER_ID, 'binary test passphrase', FAST_TEST_ITERATIONS);
    const imageBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x20, 0x30, 0x40]);
    const aad = buildAvatarAad(TEST_USER_ID, `${TEST_USER_ID}/avatar-1.enc`);

    const encrypted = await encryptBinaryPayload(dek, imageBytes, aad);
    expect(encrypted).not.toEqual(imageBytes);
    expect(await decryptBinaryPayload(dek, encrypted, aad)).toEqual(imageBytes);

    await expect(
      decryptBinaryPayload(dek, encrypted, buildAvatarAad(TEST_USER_ID, `${TEST_USER_ID}/other.enc`)),
    ).rejects.toThrow();
    await expect(
      decryptBinaryPayload(dek, new Uint8Array([0, 1, 2]), aad),
    ).rejects.toThrow('truncated');

    const badMagic = new Uint8Array(encrypted);
    badMagic[0] = 0x00;
    await expect(decryptBinaryPayload(dek, badMagic, aad)).rejects.toThrow('header is invalid');
  });
});
