/**
 * @fileoverview Safe internal post-OAuth redirect path validation preventing
 * open-redirect attacks via protocol-relative URLs, dot-segment normalization
 * (`/.//evil.com`), external origins, backslash smuggling, or control chars.
 */

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const ENCODED_CONTROL_OR_SLASH_PATTERN = /%(?:0[0-9a-f]|1[0-9a-f]|2f|5c|7f)/i;
const DEFAULT_SAFE_PATH = '/';
const FALLBACK_ORIGIN = 'https://kith.local';

function resolveBaseOrigin(origin?: string): string {
  if (typeof origin === 'string' && origin.trim().length > 0) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      return FALLBACK_ORIGIN;
    }
  }
  return FALLBACK_ORIGIN;
}

function containsUnsafeDecodedSegment(rawValue: string): boolean {
  let current = rawValue;
  for (let pass = 0; pass < 3; pass += 1) {
    if (
      CONTROL_CHAR_PATTERN.test(current) ||
      current.includes('\\') ||
      current.startsWith('//')
    ) {
      return true;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return true;
    }
    if (decoded === current) {
      break;
    }
    current = decoded;
  }
  return (
    CONTROL_CHAR_PATTERN.test(current) ||
    current.includes('\\') ||
    current.startsWith('//')
  );
}

/**
 * Validates and normalizes an untrusted redirect target into a safe relative
 * path on the same origin, falling back to `/` on any invalid or external value.
 */
export function resolveSafeNextPath(
  candidate: string | null | undefined,
  origin?: string,
): string {
  if (typeof candidate !== 'string') {
    return DEFAULT_SAFE_PATH;
  }
  const trimmed = candidate.trim();
  if (
    trimmed.length === 0 ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\') ||
    trimmed.includes('\\') ||
    CONTROL_CHAR_PATTERN.test(trimmed)
  ) {
    return DEFAULT_SAFE_PATH;
  }

  const pathPortion = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (
    ENCODED_CONTROL_OR_SLASH_PATTERN.test(pathPortion) ||
    containsUnsafeDecodedSegment(pathPortion)
  ) {
    return DEFAULT_SAFE_PATH;
  }

  const baseOrigin = resolveBaseOrigin(origin);
  try {
    const resolved = new URL(trimmed, baseOrigin);
    if (
      resolved.origin !== baseOrigin ||
      !resolved.pathname.startsWith('/') ||
      resolved.pathname.startsWith('//')
    ) {
      return DEFAULT_SAFE_PATH;
    }
    if (
      resolved.pathname === '/api' ||
      resolved.pathname.startsWith('/api/') ||
      resolved.pathname === '/login' ||
      resolved.pathname.startsWith('/login/')
    ) {
      return DEFAULT_SAFE_PATH;
    }
    const normalized = `${resolved.pathname}${resolved.search}`;
    const roundTrip = new URL(normalized, baseOrigin);
    if (roundTrip.origin !== baseOrigin || roundTrip.pathname.startsWith('//')) {
      return DEFAULT_SAFE_PATH;
    }
    return normalized;
  } catch {
    return DEFAULT_SAFE_PATH;
  }
}

/** Builds the `/api/auth/google/start` URL preserving a validated `next` path. */
export function buildGoogleConnectPath(
  requestedPath: string | null | undefined,
  origin?: string,
): string {
  const safeNext = resolveSafeNextPath(requestedPath, origin);
  if (safeNext === DEFAULT_SAFE_PATH) {
    return '/api/auth/google/start';
  }
  return `/api/auth/google/start?next=${encodeURIComponent(safeNext)}`;
}
