/**
 * @fileoverview Resolves the friend id for `/friends/[id]` when the service
 * worker serves its cached placeholder shell for an offline friend URL.
 */

/**
 * Placeholder friend id whose pre-rendered page the service worker caches
 * (`/friends/__kith_offline__`) and serves for every offline friend URL.
 * Must match `OFFLINE_FRIEND_SHELL` in `public/sw.js`.
 */
export const OFFLINE_FRIEND_SHELL_ID = '__kith_offline__';

const FRIEND_PATH_PREFIX = '/friends/';

/**
 * Returns the friend id the user actually navigated to.
 *
 * The offline shell's HTML embeds `OFFLINE_FRIEND_SHELL_ID` as its route
 * param, so `useParams()` reports the placeholder; the real id is then read
 * from the browser pathname.
 *
 * @param paramId Route param reported by `useParams()`.
 * @param pathname Current browser pathname (from `usePathname()`).
 * @returns The friend id to load, or an empty string when none is present.
 */
export function resolveFriendRouteId(paramId: string, pathname: string | null): string {
  if (paramId !== OFFLINE_FRIEND_SHELL_ID) {
    return paramId;
  }
  if (pathname === null || !pathname.startsWith(FRIEND_PATH_PREFIX)) {
    return '';
  }
  const rawSegment = pathname.slice(FRIEND_PATH_PREFIX.length).split('/')[0] ?? '';
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    return '';
  }
  return decoded === OFFLINE_FRIEND_SHELL_ID ? '' : decoded;
}
