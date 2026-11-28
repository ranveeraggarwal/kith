/**
 * @fileoverview AAD builders and AES-256-GCM JSON and binary payload encryption
 * helpers used by Kith repositories and encrypted local drafts.
 */

import { base64ToBytes, bytesToBase64, toArrayBuffer } from '@/lib/crypto/encoding';

const AES_GCM_IV_BYTES = 12;
const ENVELOPE_VERSION = 1;
const BINARY_MAGIC = new Uint8Array([0x4b, 0x54, 0x48, 0x31]); // 'KTH1'
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

/** Serialized AES-256-GCM ciphertext envelope persisted in Postgres or storage. */
export interface EncryptedEnvelope {
  v: number;
  iv: string;
  ct: string;
}

/** Returns SubtleCrypto or throws a clear Error if unavailable. */
export function requireSubtleCrypto(): SubtleCrypto {
  if (typeof globalThis.crypto === 'undefined' || typeof globalThis.crypto.subtle === 'undefined') {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  return globalThis.crypto.subtle;
}

/** Allocates cryptographically strong random bytes. */
export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/** Runtime type guard validating a parsed AES-256-GCM envelope. */
export function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return (
    'v' in value && value.v === ENVELOPE_VERSION &&
    'iv' in value && typeof value.iv === 'string' && value.iv.length > 0 &&
    'ct' in value && typeof value.ct === 'string' && value.ct.length > 0
  );
}

/** Builds GCM Additional Authenticated Data binding a friend row to its owner and ID. */
export function buildFriendAad(userId: string, friendId: string): string {
  return `kith:friend:v1:${userId}:${friendId}`;
}

/** Builds GCM Additional Authenticated Data binding a note row to owner, friend, and ID. */
export function buildNoteAad(userId: string, friendId: string, noteId: string): string {
  return `kith:note:v1:${userId}:${friendId}:${noteId}`;
}

/** Builds GCM Additional Authenticated Data binding an avatar blob to owner and path. */
export function buildAvatarAad(userId: string, objectPath: string): string {
  return `kith:avatar:v1:${userId}:${objectPath}`;
}

/** Builds GCM Additional Authenticated Data binding a local draft to owner, friend, and scope. */
export function buildDraftAad(userId: string, friendId: string, scope: string): string {
  return `kith:draft:v1:${userId}:${friendId}:${scope}`;
}

/** Encrypts raw bytes into a versioned AES-256-GCM envelope with AAD. */
export async function encryptBytesToEnvelope(
  key: CryptoKey,
  plaintextBytes: Uint8Array,
  aad: string,
): Promise<EncryptedEnvelope> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const ciphertext = await requireSubtleCrypto().encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(TEXT_ENCODER.encode(aad)),
    },
    key,
    toArrayBuffer(plaintextBytes),
  );
  return {
    v: ENVELOPE_VERSION,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

/** Decrypts raw bytes from a versioned AES-256-GCM envelope using the expected AAD. */
export async function decryptBytesFromEnvelope(
  key: CryptoKey,
  envelope: EncryptedEnvelope,
  aad: string,
): Promise<Uint8Array> {
  const iv = base64ToBytes(envelope.iv);
  if (iv.length !== AES_GCM_IV_BYTES) {
    throw new Error('Invalid ciphertext IV length.');
  }
  const ciphertext = base64ToBytes(envelope.ct);
  const plaintext = await requireSubtleCrypto().decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(TEXT_ENCODER.encode(aad)),
    },
    key,
    toArrayBuffer(ciphertext),
  );
  return new Uint8Array(plaintext);
}

/** Encrypts a JSON-serializable object into a compact AES-256-GCM envelope string. */
export async function encryptJsonPayload<T>(
  dek: CryptoKey,
  value: T,
  aad: string,
): Promise<string> {
  const plaintextBytes = TEXT_ENCODER.encode(JSON.stringify(value));
  const envelope = await encryptBytesToEnvelope(dek, plaintextBytes, aad);
  return JSON.stringify(envelope);
}

/** Decrypts and JSON-parses an AES-256-GCM envelope string using the provided AAD. */
export async function decryptJsonPayload(
  dek: CryptoKey,
  serializedEnvelope: string,
  aad: string,
): Promise<unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serializedEnvelope);
  } catch {
    throw new Error('Encrypted payload is malformed.');
  }
  if (!isEncryptedEnvelope(parsed)) {
    throw new Error('Encrypted payload has an unsupported format.');
  }
  const plaintextBytes = await decryptBytesFromEnvelope(dek, parsed, aad);
  return JSON.parse(TEXT_DECODER.decode(plaintextBytes)) as unknown;
}

/** Encrypts binary bytes (such as an avatar image) into `KTH1 || iv || ciphertext`. */
export async function encryptBinaryPayload(
  dek: CryptoKey,
  plaintextBytes: Uint8Array,
  aad: string,
): Promise<Uint8Array> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const ciphertextBuffer = await requireSubtleCrypto().encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(TEXT_ENCODER.encode(aad)),
    },
    dek,
    toArrayBuffer(plaintextBytes),
  );
  const ciphertext = new Uint8Array(ciphertextBuffer);
  const output = new Uint8Array(BINARY_MAGIC.length + iv.length + ciphertext.length);
  output.set(BINARY_MAGIC, 0);
  output.set(iv, BINARY_MAGIC.length);
  output.set(ciphertext, BINARY_MAGIC.length + iv.length);
  return output;
}

/** Decrypts a binary `KTH1 || iv || ciphertext` payload using the provided AAD. */
export async function decryptBinaryPayload(
  dek: CryptoKey,
  encryptedBytes: Uint8Array,
  aad: string,
): Promise<Uint8Array> {
  const headerLength = BINARY_MAGIC.length + AES_GCM_IV_BYTES;
  if (encryptedBytes.length <= headerLength) {
    throw new Error('Encrypted binary payload is truncated.');
  }
  for (let index = 0; index < BINARY_MAGIC.length; index += 1) {
    if (encryptedBytes[index] !== BINARY_MAGIC[index]) {
      throw new Error('Encrypted binary payload header is invalid.');
    }
  }
  const iv = encryptedBytes.subarray(BINARY_MAGIC.length, headerLength);
  const ciphertext = encryptedBytes.subarray(headerLength);
  const plaintextBuffer = await requireSubtleCrypto().decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(TEXT_ENCODER.encode(aad)),
    },
    dek,
    toArrayBuffer(ciphertext),
  );
  return new Uint8Array(plaintextBuffer);
}
