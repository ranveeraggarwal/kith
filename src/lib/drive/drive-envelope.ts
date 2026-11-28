/**
 * @fileoverview Client-side AES-256-GCM random-key-in-file envelope encoding
 * for Google Drive `appDataFolder` journal snapshots and avatar binaries,
 * ensuring no readable plaintext friend names, notes, or raw images sit in Drive.
 */

import {
  JournalCorruptedError,
  parseJournalSnapshot,
  SchemaVersionTooNewError,
} from '@/lib/drive/journal-types';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

const ENVELOPE_FORMAT = 'kith-envelope';
const ENVELOPE_VERSION = 1;
const AES_KEY_BYTES = 32;
const AES_IV_BYTES = 12;
const JOURNAL_AAD = new TextEncoder().encode('kith:journal-envelope:v1');
const AVATAR_AAD = new TextEncoder().encode('kith:avatar-envelope:v1');
const AVATAR_MAGIC = new Uint8Array([0x4b, 0x54, 0x48, 0x31]); // "KTH1"
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

/** Error thrown when an encrypted Drive avatar envelope cannot be decrypted. */
export class AvatarCorruptedError extends Error {
  constructor(message: string = 'Could not decrypt Google Drive avatar envelope.') {
    super(message);
    this.name = 'AvatarCorruptedError';
  }
}

/** JSON envelope persisted to Google Drive `appDataFolder/journal.json`. */
export interface JournalEnvelope {
  format: 'kith-envelope';
  v: 1;
  k: string;
  iv: string;
  ct: string;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(encoded: string): Uint8Array {
  if (encoded.length === 0 || encoded.length % 4 === 1 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    throw new JournalCorruptedError('Invalid base64url field in Google Drive envelope.');
  }
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (padded.length % 4)) % 4;
  let binary: string;
  try {
    binary = atob(`${padded}${'='.repeat(padLength)}`);
  } catch {
    throw new JournalCorruptedError('Invalid base64url field in Google Drive envelope.');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function importAesKey(rawKey: Uint8Array, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(rawKey),
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

/** Wraps a `JournalSnapshot` in a fresh random-key AES-256-GCM JSON envelope. */
export async function sealJournalEnvelope(snapshot: JournalSnapshot): Promise<JournalEnvelope> {
  const rawKey = randomBytes(AES_KEY_BYTES);
  const iv = randomBytes(AES_IV_BYTES);
  const key = await importAesKey(rawKey, 'encrypt');
  const plaintext = TEXT_ENCODER.encode(JSON.stringify(snapshot));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(JOURNAL_AAD),
    },
    key,
    toArrayBuffer(plaintext),
  );
  return {
    format: ENVELOPE_FORMAT,
    v: ENVELOPE_VERSION,
    k: bytesToBase64Url(rawKey),
    iv: bytesToBase64Url(iv),
    ct: bytesToBase64Url(new Uint8Array(ciphertext)),
  };
}

/**
 * Opens an AES-256-GCM `kith-envelope` JSON object (or legacy plaintext
 * `JournalSnapshot`) and validates the resulting snapshot strictly.
 */
export async function openJournalEnvelope(raw: unknown): Promise<JournalSnapshot> {
  if (typeof raw !== 'object' || raw === null) {
    throw new JournalCorruptedError('Google Drive journal file is not a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== ENVELOPE_FORMAT) {
    // Backward-compatible fallback for legacy plaintext snapshots or manual JSON backups.
    return parseJournalSnapshot(raw);
  }
  if (typeof obj.v !== 'number' || !Number.isInteger(obj.v) || obj.v < 1) {
    throw new JournalCorruptedError('Google Drive journal envelope has an invalid version.');
  }
  if (obj.v > ENVELOPE_VERSION) {
    throw new SchemaVersionTooNewError(obj.v);
  }
  if (typeof obj.k !== 'string' || typeof obj.iv !== 'string' || typeof obj.ct !== 'string') {
    throw new JournalCorruptedError('Google Drive journal envelope is missing required fields.');
  }
  const rawKey = base64UrlToBytes(obj.k);
  const iv = base64UrlToBytes(obj.iv);
  const ciphertext = base64UrlToBytes(obj.ct);
  if (rawKey.length !== AES_KEY_BYTES || iv.length !== AES_IV_BYTES) {
    throw new JournalCorruptedError('Google Drive journal envelope has invalid key or IV length.');
  }

  let decryptedJson: unknown;
  try {
    const key = await importAesKey(rawKey, 'decrypt');
    const plaintext = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(JOURNAL_AAD),
      },
      key,
      toArrayBuffer(ciphertext),
    );
    decryptedJson = JSON.parse(TEXT_DECODER.decode(plaintext)) as unknown;
  } catch {
    throw new JournalCorruptedError('Could not decrypt Google Drive journal envelope.');
  }
  return parseJournalSnapshot(decryptedJson);
}

/** Encrypts raw avatar bytes into a binary `KTH1 || key || iv || ciphertext` envelope. */
export async function sealAvatarEnvelope(rawBytes: Uint8Array): Promise<Uint8Array> {
  const rawKey = randomBytes(AES_KEY_BYTES);
  const iv = randomBytes(AES_IV_BYTES);
  const key = await importAesKey(rawKey, 'encrypt');
  const encrypted = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(AVATAR_AAD),
      },
      key,
      toArrayBuffer(rawBytes),
    ),
  );
  const packed = new Uint8Array(
    AVATAR_MAGIC.length + rawKey.length + iv.length + encrypted.length,
  );
  packed.set(AVATAR_MAGIC, 0);
  packed.set(rawKey, AVATAR_MAGIC.length);
  packed.set(iv, AVATAR_MAGIC.length + rawKey.length);
  packed.set(encrypted, AVATAR_MAGIC.length + rawKey.length + iv.length);
  return packed;
}

function hasAvatarMagic(bytes: Uint8Array): boolean {
  if (bytes.length <= AVATAR_MAGIC.length + AES_KEY_BYTES + AES_IV_BYTES) {
    return false;
  }
  for (let i = 0; i < AVATAR_MAGIC.length; i += 1) {
    if (bytes[i] !== AVATAR_MAGIC[i]) {
      return false;
    }
  }
  return true;
}

/** Decrypts a `KTH1` binary avatar envelope, or passes legacy raw image bytes through. */
export async function openAvatarEnvelope(bytes: Uint8Array): Promise<Uint8Array> {
  if (!hasAvatarMagic(bytes)) {
    return bytes;
  }
  const keyStart = AVATAR_MAGIC.length;
  const ivStart = keyStart + AES_KEY_BYTES;
  const ctStart = ivStart + AES_IV_BYTES;
  const rawKey = bytes.subarray(keyStart, ivStart);
  const iv = bytes.subarray(ivStart, ctStart);
  const ciphertext = bytes.subarray(ctStart);

  try {
    const key = await importAesKey(rawKey, 'decrypt');
    const plaintext = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(AVATAR_AAD),
      },
      key,
      toArrayBuffer(ciphertext),
    );
    return new Uint8Array(plaintext);
  } catch {
    throw new AvatarCorruptedError();
  }
}
