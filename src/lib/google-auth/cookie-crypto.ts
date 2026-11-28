/**
 * @fileoverview Native Web Crypto helpers for AES-256-GCM HTTP-only session
 * cookie sealing/unsealing and OAuth 2.0 PKCE (S256) challenge generation.
 */

const AES_GCM_IV_BYTES = 12;
const PKCE_VERIFIER_BYTES = 32;
const OAUTH_STATE_BYTES = 24;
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

async function deriveCookieKey(secret: string, purpose: string): Promise<CryptoKey> {
  const material = TEXT_ENCODER.encode(`${purpose}:${secret}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toArrayBuffer(material));
  return globalThis.crypto.subtle.importKey(
    'raw',
    digest,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Encrypts a JSON payload into a tamper-evident `iv.ciphertext` cookie string. */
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
      additionalData: toArrayBuffer(TEXT_ENCODER.encode(purpose)),
    },
    key,
    toArrayBuffer(plaintext),
  );
  return `${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

/** Decrypts and parses a sealed cookie string, returning `null` if tampered or invalid. */
export async function unsealJsonCookie(
  secret: string,
  purpose: string,
  sealed: string | null | undefined,
): Promise<unknown | null> {
  if (typeof sealed !== 'string' || sealed.length === 0) {
    return null;
  }
  const parts = sealed.split('.');
  if (parts.length !== 2) {
    return null;
  }
  try {
    const iv = base64UrlToBytes(parts[0]);
    if (iv.length !== AES_GCM_IV_BYTES) {
      return null;
    }
    const ciphertext = base64UrlToBytes(parts[1]);
    const key = await deriveCookieKey(secret, purpose);
    const plaintext = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(TEXT_ENCODER.encode(purpose)),
      },
      key,
      toArrayBuffer(ciphertext),
    );
    return JSON.parse(TEXT_DECODER.decode(plaintext)) as unknown;
  } catch {
    return null;
  }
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
