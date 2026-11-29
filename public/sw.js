/**
 * @fileoverview Kith offline-first Service Worker caching app shell routes,
 * static Next.js assets, and fallback friend-detail shell for offline use.
 */

const CACHE_NAME = 'kith-pwa-v1';
const OFFLINE_FRIEND_SHELL = '/friends/__kith_offline__';
const APP_SHELL_ROUTES = ['/', OFFLINE_FRIEND_SHELL, '/privacy', '/terms'];

function isCacheableStaticAsset(pathname) {
  if (pathname.startsWith('/_next/static/')) {
    return true;
  }
  if (pathname.startsWith('/icons/')) {
    return true;
  }
  return (
    pathname === '/manifest.webmanifest' ||
    pathname === '/icon.svg' ||
    pathname === '/apple-icon.png' ||
    pathname === '/favicon.ico'
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        APP_SHELL_ROUTES.map(async (route) => {
          const response = await fetch(new Request(route, { cache: 'reload' }));
          if (response.ok) {
            await cache.put(route, response);
          }
        }),
      );
      await self.skipWaiting();
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function matchAppShellFallback(pathname) {
  const cache = await caches.open(CACHE_NAME);
  if (pathname.startsWith('/friends/')) {
    const friendShell = await cache.match(OFFLINE_FRIEND_SHELL);
    if (friendShell) {
      return friendShell;
    }
  }
  const exact = await cache.match(pathname);
  if (exact) {
    return exact;
  }
  const root = await cache.match('/');
  if (root) {
    return root;
  }
  return new Response('Offline', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function handleNavigationOrRsc(request, url) {
  const isRsc = request.headers.get('RSC') === '1';
  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok && !isRsc) {
      const cacheKey = url.pathname.startsWith('/friends/')
        ? OFFLINE_FRIEND_SHELL
        : url.pathname;
      if (APP_SHELL_ROUTES.includes(cacheKey)) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(cacheKey, networkResponse.clone());
      }
    }
    return networkResponse;
  } catch {
    const fallback = await matchAppShellFallback(url.pathname);
    if (isRsc && fallback.ok) {
      const headers = new Headers(fallback.headers);
      headers.set('Content-Type', 'text/html; charset=utf-8');
      return new Response(fallback.body, {
        status: 200,
        statusText: 'OK',
        headers,
      });
    }
    return fallback;
  }
}

async function handleStaticAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const networkResponse = await fetch(request);
  if (networkResponse.ok) {
    await cache.put(request, networkResponse.clone());
  }
  return networkResponse;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  if (isCacheableStaticAsset(url.pathname)) {
    event.respondWith(handleStaticAsset(request));
    return;
  }

  if (request.mode === 'navigate' || request.headers.get('RSC') === '1') {
    event.respondWith(handleNavigationOrRsc(request, url));
  }
});
