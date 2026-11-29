/**
 * @fileoverview Client component that registers Kith's offline-first service
 * worker (`/sw.js`) when supported by the browser.
 */

'use client';

import { useEffect } from 'react';

/** Registers `/sw.js` once on mount when the browser supports service workers. */
export function ServiceWorkerRegistrar(): null {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Ignore registration failures in restricted browsing contexts.
    });
  }, []);

  return null;
}
