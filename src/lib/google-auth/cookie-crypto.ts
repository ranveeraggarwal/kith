/**
 * @fileoverview Native Web Crypto helpers for HKDF-SHA256 + AES-256-GCM
 * HTTP-only session cookie sealing/unsealing, secret rotation, constant-time
 * comparison, and OAuth 2.0 PKCE (S256) challenge generation.
 */

const AES_GCM_IV_BYTES = 12;
const PKCE_VERIFIER_BYTES = 32;
const OAUTH_STATE_BYTES = 24;
const TOKEN_VERSION_PREFIX = 'v1';
const HKDF_SALT = new TextEncoder().encode('kith-cookie-hkdf-salt-v1');
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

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

/** Encodes raw bytes into URL-safe Base64 without padding. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  const base64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Decodes a URL-safe Base64 string into raw bytes, throwing if malformed. */
export function base64UrlToBytes(encoded: string): Uint8Array {
  if (encoded.length === 0 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    throw new Error('Invalid base64url token.');
  }
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (padded.length % 4)) % 4;
  const decoded = Buffer.from(`${padded}${'='.repeat(padLength)}`, 'base64');
  return new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength);
}

/** Constant-time equality comparison for ASCII/UTF-8 secret tokens like OAuth `state`. */
export function timingSafeStringEqual(left: string, right: string): boolean {
  const a = TEXT_ENCODER.encode(left);
  const b = TEXT_ENCODER.encode(right);
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a[index] ^ b[index];
  }
  return diff === 0;
}

async function deriveCookieKey(secret: string, purpose: string): Promise<CryptoKey> {
  const ikm = await globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(TEXT_ENCODER.encode(secret)),
    'HKDF',
    false,
    ['deriveKey'],
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(HKDF_SALT),
      info: toArrayBuffer(TEXT_ENCODER.encode(purpose)),
    },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Encrypts a JSON payload into a tamper-evident `v1.iv.ciphertext` cookie string. */
export async function sealJsonCookie<T>(
  secret: string,
  purpose: string,
  payload: T,
): Promise<string> {
  const key = await deriveCookieKey(secret, purpose);
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const plaintext = TEXT_ENCODER.encode(JSON.stringify(payload));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(TEXT_ENCODER.encode(`${TOKEN_VERSION_PREFIX}:${purpose}`)),
    },
    key,
    toArrayBuffer(plaintext),
  );
  return `${TOKEN_VERSION_PREFIX}.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

async function decryptWithSecret(
  secret: string,
  purpose: string,
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<unknown | null> {
  try {
    const key = await deriveCookieKey(secret, purpose);
    const plaintext = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(TEXT_ENCODER.encode(`${TOKEN_VERSION_PREFIX}:${purpose}`)),
      },
      key,
      toArrayBuffer(ciphertext),
    );
    return JSON.parse(TEXT_DECODER.decode(plaintext)) as unknown;
  } catch {
    return null;
  }
}

/**
 * Decrypts and parses a sealed cookie string, supporting optional
 * `previousSecret` during key rotation and returning `null` if invalid.
 */
export async function unsealJsonCookie(
  secret: string,
  purpose: string,
  sealed: string | null | undefined,
  previousSecret: string | null = null,
): Promise<unknown | null> {
  if (typeof sealed !== 'string' || sealed.length === 0) {
    return null;
  }
  const parts = sealed.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION_PREFIX) {
    return null;
  }
  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    iv = base64UrlToBytes(parts[1]);
    if (iv.length !== AES_GCM_IV_BYTES) {
      return null;
    }
    ciphertext = base64UrlToBytes(parts[2]);
  } catch {
    return null;
  }
  const primary = await decryptWithSecret(secret, purpose, iv, ciphertext);
  if (primary !== null) {
    return primary;
  }
  if (previousSecret !== null && previousSecret !== secret) {
    return decryptWithSecret(previousSecret, purpose, iv, ciphertext);
  }
  return null;
}

/** Generates a cryptographically random RFC 7636 PKCE `code_verifier`. */
export function generatePkceVerifier(): string {
  return bytesToBase64Url(randomBytes(PKCE_VERIFIER_BYTES));
}

/** Computes the RFC 7636 `S256` PKCE `code_challenge` for `codeVerifier`. */
export async function computePkceChallenge(codeVerifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    toArrayBuffer(TEXT_ENCODER.encode(codeVerifier)),
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

/** Generates a cryptographically random OAuth `state` CSRF token. */
export function generateOAuthState(): string {
  return bytesToBase64Url(randomBytes(OAUTH_STATE_BYTES));
}
