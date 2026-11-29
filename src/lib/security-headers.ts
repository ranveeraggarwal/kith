/**
 * @fileoverview HTTP security headers and per-request nonce Content-Security-Policy
 * builders shared by `next.config.ts` and `src/proxy.ts`.
 */

import { GOOGLE_API_ORIGIN } from './google-auth/config';

/** Single HTTP response header entry compatible with Next.js `headers()`. */
export interface SecurityHeader {
  key: string;
  value: string;
}

/** Input options for constructing a per-request Content-Security-Policy header. */
export interface CspOptions {
  nonce: string;
  additionalConnectOrigins?: readonly string[];
  isDev: boolean;
  /** Emits `upgrade-insecure-requests` when serving production traffic over HTTPS. */
  upgradeInsecure?: boolean;
}

const UNSAFE_URL_CHAR_PATTERN = /[\u0000-\u0020\u007f;,]/;
const SAFE_HOSTNAME_PATTERN =
  /^(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*|\[[0-9a-fA-F:]+\])$/;
const NONCE_DISALLOWED_CHAR_PATTERN = /[^A-Za-z0-9+/=_-]/g;

/**
 * Returns the static defence-in-depth HTTP headers applied to every route.
 */
export function getStaticSecurityHeaders(): SecurityHeader[] {
  return [
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=()',
    },
  ];
}

/** Strict-Transport-Security header value emitted on HTTPS responses. */
export const HSTS_HEADER_VALUE = 'max-age=63072000; includeSubDomains';

/**
 * Generates a cryptographically random 128-bit base64 nonce suitable for CSP
 * script tags in both Node.js and Edge runtimes.
 */
export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/**
 * Extracts a safe `http:` or `https:` origin from a raw URL string.
 * Returns `null` for empty, malformed, non-HTTP(S), or header-unsafe strings.
 */
export function parseSafeHttpOrigin(
  rawUrl: string | null | undefined,
): string | null {
  if (typeof rawUrl !== 'string') {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || UNSAFE_URL_CHAR_PATTERN.test(trimmed)) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (
      parsed.origin === 'null' ||
      !SAFE_HOSTNAME_PATTERN.test(parsed.hostname) ||
      UNSAFE_URL_CHAR_PATTERN.test(parsed.origin)
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Builds a strict per-request `Content-Security-Policy` header string allowing
 * direct browser connections to the Google Drive REST API (`googleapis.com`)
 * and local `blob:` / `data:` avatar previews.
 */
export function buildContentSecurityPolicy(options: CspOptions): string {
  const safeNonce = options.nonce.replace(NONCE_DISALLOWED_CHAR_PATTERN, '');

  const scriptSources = ["'self'"];
  if (safeNonce.length > 0) {
    scriptSources.push(`'nonce-${safeNonce}'`, "'strict-dynamic'");
  }
  if (options.isDev) {
    scriptSources.push("'unsafe-eval'");
  }

  const connectSources = ["'self'", GOOGLE_API_ORIGIN];
  for (const candidate of options.additionalConnectOrigins ?? []) {
    const safeOrigin = parseSafeHttpOrigin(candidate);
    if (safeOrigin !== null && !connectSources.includes(safeOrigin)) {
      connectSources.push(safeOrigin);
    }
  }
  if (options.isDev) {
    connectSources.push('ws:', 'wss:');
  }

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSources.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSources.join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "worker-src 'self'",
  ];

  if (!options.isDev && options.upgradeInsecure === true) {
    directives.push('upgrade-insecure-requests');
  }

  return directives.join('; ');
}
