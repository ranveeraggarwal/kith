/**
 * @fileoverview Kith offline-first Service Worker caching app shell routes,
 * static Next.js assets, and fallback friend-detail shell for offline use.
 */

const CACHE_NAME = 'kith-pwa-v2';
const STATIC_CACHE_NAME = 'kith-static-v2';
const KEPT_CACHE_NAMES = [CACHE_NAME, STATIC_CACHE_NAME];
const OFFLINE_FRIEND_SHELL = '/friends/__kith_offline__';
const APP_SHELL_ROUTES = ['/', OFFLINE_FRIEND_SHELL, '/privacy', '/terms'];
/** Hashed `/_next/static/*` entries kept before the oldest are evicted. */
const MAX_HASHED_STATIC_ENTRIES = 250;
/** Minimum delay between background refreshes of the friend-detail shell. */
const FRIEND_SHELL_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

let lastFriendShellRefreshMs = 0;

/** Content-hashed build assets are immutable, so a cached copy is always valid. */
function isHashedBuildAsset(pathname) {
  return pathname.startsWith('/_next/static/');
}

/** Stable-URL assets (manifest, icons) can change between deploys. */
function isStableUrlAsset(pathname) {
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

async function cacheShellRoute(cache, route) {
  const response = await fetch(new Request(route, { cache: 'reload' }));
  if (response.ok) {
    await cache.put(route, response);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(APP_SHELL_ROUTES.map((route) => cacheShellRoute(cache, route)));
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
          keys
            .filter((key) => !KEPT_CACHE_NAMES.includes(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/**
 * Re-fetches the placeholder friend shell so offline friend pages load the
 * current build. Only the placeholder route is ever stored under this key:
 * a real `/friends/<id>` page embeds its own route params, and the client
 * would render that friend for every offline friend URL.
 */
async function refreshFriendShellThrottled() {
  const now = Date.now();
  if (now - lastFriendShellRefreshMs < FRIEND_SHELL_REFRESH_INTERVAL_MS) {
    return;
  }
  lastFriendShellRefreshMs = now;
  try {
    await cacheShellRoute(await caches.open(CACHE_NAME), OFFLINE_FRIEND_SHELL);
  } catch {
    // Offline or transient failure: keep the previously cached shell.
  }
}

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

async function handleNavigationOrRsc(event, url) {
  const { request } = event;
  const isRsc = request.headers.get('RSC') === '1';
  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok && !isRsc) {
      if (APP_SHELL_ROUTES.includes(url.pathname)) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(url.pathname, networkResponse.clone());
      }
      if (url.pathname.startsWith('/friends/') && url.pathname !== OFFLINE_FRIEND_SHELL) {
        event.waitUntil(refreshFriendShellThrottled());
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

async function evictOldestEntries(cache, maxEntries) {
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i += 1) {
    await cache.delete(keys[i]);
  }
}

async function handleHashedBuildAsset(request) {
  const cache = await caches.open(STATIC_CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const networkResponse = await fetch(request);
  if (networkResponse.ok) {
    await cache.put(request, networkResponse.clone());
    await evictOldestEntries(cache, MAX_HASHED_STATIC_ENTRIES);
  }
  return networkResponse;
}

/** Stale-while-revalidate so deploys that change icons or the manifest reach installs. */
async function handleStableUrlAsset(event) {
  const { request } = event;
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const revalidate = fetch(request).then(async (networkResponse) => {
    if (networkResponse.ok) {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  });
  if (cached) {
    event.waitUntil(revalidate.catch(() => undefined));
    return cached;
  }
  return revalidate;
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

  if (isHashedBuildAsset(url.pathname)) {
    event.respondWith(handleHashedBuildAsset(request));
    return;
  }
  if (isStableUrlAsset(url.pathname)) {
    event.respondWith(handleStableUrlAsset(event));
    return;
  }

  if (request.mode === 'navigate' || request.headers.get('RSC') === '1') {
    event.respondWith(handleNavigationOrRsc(event, url));
  }
});
