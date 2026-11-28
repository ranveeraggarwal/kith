/**
 * @fileoverview Legacy `/login` route redirecting cleanly to Kith's
 * instant local-first home directory.
 */

import { redirect } from 'next/navigation';

/** Redirects legacy `/login` bookmarks directly to `/`. */
export default function LegacyLoginPage(): never {
  redirect('/');
}
