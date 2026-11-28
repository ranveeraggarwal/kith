/**
 * @fileoverview Strict same-origin redirect path validator for Supabase auth
 * callbacks, preventing protocol-relative and control-character open redirects.
 */

const ASCII_CONTROL_PATTERN = /[\u0000-\u001f\u007f]/;
const ENCODED_CONTROL_PATTERN = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i;
const ENCODED_BACKSLASH_PATTERN = /%5c/i;

function matchesAuthRoute(pathname: string): boolean {
  const collapsed = pathname.replace(/\/+/g, '/').toLowerCase();
  return (
    collapsed === '/login' ||
    collapsed.startsWith('/login/') ||
    collapsed === '/auth/callback' ||
    collapsed.startsWith('/auth/callback/')
  );
}

function decodePathnameSafely(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

function isUnsafeResolvedPathname(pathname: string, baseUrl: URL): boolean {
  if (pathname.startsWith('//') || matchesAuthRoute(pathname)) {
    return true;
  }

  const decodedPathname = decodePathnameSafely(pathname);
  if (decodedPathname === null) {
    return true;
  }
  if (
    decodedPathname.startsWith('//') ||
    decodedPathname.includes('\\') ||
    ASCII_CONTROL_PATTERN.test(decodedPathname) ||
    matchesAuthRoute(decodedPathname)
  ) {
    return true;
  }

  const reResolved = new URL(decodedPathname, baseUrl);
  return (
    reResolved.origin !== baseUrl.origin ||
    reResolved.pathname.startsWith('//') ||
    matchesAuthRoute(reResolved.pathname)
  );
}

/**
 * Validates that a post-login redirect candidate resolves strictly to the same
 * origin as `origin` and does not loop back to an auth route, returning a
 * canonical relative path or `'/'` on rejection.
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
    if (
      resolved.origin !== baseUrl.origin ||
      isUnsafeResolvedPathname(resolved.pathname, baseUrl)
    ) {
      return '/';
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return '/';
  }
}

/**
 * Builds a `/login` redirect path that preserves a sanitized non-root `next`
 * destination.
 *
 * @param requestedPath Candidate relative path and query string to return to.
 * @param origin Canonical request origin used for validation.
 */
export function buildLoginPathWithNext(
  requestedPath: string | null,
  origin: string,
): string {
  const safeNext = resolveSafeNextPath(requestedPath, origin);
  if (safeNext === '/') {
    return '/login';
  }
  return `/login?next=${encodeURIComponent(safeNext)}`;
}

/**
 * Removes only the `error` query parameter from a URL while preserving `next`
 * and any other query parameters or hash fragments.
 *
 * Returns `null` when the URL has no `error` parameter or cannot be parsed.
 *
 * @param href Full browser URL string (for example `window.location.href`).
 */
export function stripAuthErrorParam(href: string): string | null {
  try {
    const url = new URL(href);
    if (!url.searchParams.has('error')) {
      return null;
    }
    url.searchParams.delete('error');
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

