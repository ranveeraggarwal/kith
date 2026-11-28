/**
 * @fileoverview Strict same-origin redirect path validator for Supabase auth
 * callbacks, preventing protocol-relative and control-character open redirects.
 */

const ASCII_CONTROL_PATTERN = /[\u0000-\u001f\u007f]/;
const ENCODED_CONTROL_PATTERN = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i;
const ENCODED_BACKSLASH_PATTERN = /%5c/i;

/**
 * Validates that a post-login redirect candidate resolves strictly to the same
 * origin as `origin`, returning a canonical relative path or `'/'` on rejection.
 *
 * @param candidate Raw `next` query parameter value.
 * @param origin Canonical request origin (for example `https://kith.app`).
 * @returns Safe relative path including optional query string and hash.
 */
export function resolveSafeNextPath(
  candidate: string | null,
  origin: string,
): string {
  if (candidate === null || candidate.length === 0) {
    return '/';
  }
  if (!candidate.startsWith('/') || candidate.startsWith('//')) {
    return '/';
  }
  if (
    candidate.includes('\\') ||
    ASCII_CONTROL_PATTERN.test(candidate) ||
    ENCODED_CONTROL_PATTERN.test(candidate) ||
    ENCODED_BACKSLASH_PATTERN.test(candidate)
  ) {
    return '/';
  }

  try {
    const baseUrl = new URL(origin);
    if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
      return '/';
    }
    const resolved = new URL(candidate, baseUrl);
    if (resolved.origin !== baseUrl.origin || resolved.pathname.startsWith('//')) {
      return '/';
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return '/';
  }
}
