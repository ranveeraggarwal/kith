/**
 * @fileoverview Binary encoding helpers for Kith E2EE: Base64 conversion,
 * Crockford Base32 recovery key formatting, and constant-memory byte clearing.
 */

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RECOVERY_KEY_RAW_BYTES = 20;
const RECOVERY_KEY_CHAR_LENGTH = 32;
const RECOVERY_KEY_GROUP_SIZE = 4;

/** Converts a Uint8Array into a standalone ArrayBuffer copy for Web Crypto APIs. */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

/** Encodes raw bytes into a standard Base64 string in browser and Node runtimes. */
export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Decodes a Base64 string into raw bytes, throwing an Error if malformed. */
export function base64ToBytes(encoded: string): Uint8Array {
  const trimmed = encoded.trim();
  if (trimmed.length === 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(trimmed) || trimmed.length % 4 !== 0) {
    throw new Error('Invalid base64 payload.');
  }
  if (typeof Buffer !== 'undefined') {
    const decoded = Buffer.from(trimmed, 'base64');
    return new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength);
  }
  const binary = atob(trimmed);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** Encodes 20 random bytes (160 bits) into a 32-character grouped Crockford Base32 key. */
export function encodeCrockfordRecoveryKey(bytes: Uint8Array): string {
  if (bytes.length !== RECOVERY_KEY_RAW_BYTES) {
    throw new Error(`Recovery key requires exactly ${RECOVERY_KEY_RAW_BYTES} random bytes.`);
  }
  let output = '';
  let buffer = 0;
  let bitsLeft = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bitsLeft += 8;
    while (bitsLeft >= 5) {
      bitsLeft -= 5;
      output += CROCKFORD_ALPHABET[(buffer >>> bitsLeft) & 31];
    }
  }
  if (bitsLeft > 0) {
    output += CROCKFORD_ALPHABET[(buffer << (5 - bitsLeft)) & 31];
  }
  return formatGroupedRecoveryKey(output);
}

/** Formats a canonical 32-character recovery key into `XXXX-XXXX-...` groups. */
export function formatGroupedRecoveryKey(rawChars: string): string {
  const groups: string[] = [];
  for (let index = 0; index < rawChars.length; index += RECOVERY_KEY_GROUP_SIZE) {
    groups.push(rawChars.slice(index, index + RECOVERY_KEY_GROUP_SIZE));
  }
  return groups.join('-');
}

/**
 * Normalizes a user-entered recovery key (trimming spaces/dashes and mapping
 * ambiguous Crockford characters I/L -> 1 and O -> 0) and validates its format.
 */
export function normalizeRecoveryKey(input: string): string {
  const stripped = input
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');

  if (stripped.length !== RECOVERY_KEY_CHAR_LENGTH) {
    throw new Error('Recovery key must contain 32 characters (8 groups of 4).');
  }
  for (const char of stripped) {
    if (!CROCKFORD_ALPHABET.includes(char)) {
      throw new Error('Recovery key contains invalid characters.');
    }
  }
  return formatGroupedRecoveryKey(stripped);
}

/** Overwrites a mutable byte buffer with zeroes after temporary key use. */
export function wipeBytes(bytes: Uint8Array): void {
  bytes.fill(0);
}
