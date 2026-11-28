/**
 * @fileoverview Unit tests for Next.js proxy behavior in src/proxy.ts covering
 * nonce CSP propagation, Vercel production 503 guards, deep-link `next`
 * redirects, and Supabase SSR cookie refresh preservation.
 */

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CookieToSet } from '@/lib/supabase/config';

interface MockSupabaseCookieAdapter {
  cookies: {
    getAll: () => Array<{ name: string; value: string }>;
    setAll: (cookies: CookieToSet[]) => void;
  };
}

interface MockGetUserResult {
  data: { user: { id: string } | null };
}

const mockGetUser = vi.fn<() => Promise<MockGetUserResult>>();
let pendingRefreshCookieBatches: CookieToSet[][] = [];

vi.mock('@supabase/ssr', () => ({
  createServerClient: (
    _url: string,
    _key: string,
    options: MockSupabaseCookieAdapter,
  ) => ({
    auth: {
      getUser: async (): Promise<MockGetUserResult> => {
        for (const batch of pendingRefreshCookieBatches) {
          options.cookies.setAll(batch);
        }
        return mockGetUser();
      },
    },
  }),
}));

import { config, proxy } from '@/proxy';

const SUPABASE_URL = 'https://kith-test.supabase.co';
const SUPABASE_KEY = 'test-anon-key';
const APP_ORIGIN = 'https://kith.example.com';

function stubPreviewEnv(): void {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
  vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '');
  vi.stubEnv('VERCEL_ENV', '');
  vi.stubEnv('NODE_ENV', 'production');
}

function stubSupabaseEnv(): void {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', SUPABASE_KEY);
  vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '');
  vi.stubEnv('VERCEL_ENV', '');
  vi.stubEnv('NODE_ENV', 'production');
}

function extractNonceFromCsp(csp: string | null): string | null {
  if (csp === null) {
    return null;
  }
  const match = csp.match(/'nonce-([^']+)'/);
  return match !== null ? match[1] : null;
}

beforeEach(() => {
  mockGetUser.mockReset();
  pendingRefreshCookieBatches = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('proxy', () => {
  it('emits per-request nonce CSP on both forwarded request headers and response in Local Preview Mode', async () => {
    stubPreviewEnv();

    const response = await proxy(new NextRequest(`${APP_ORIGIN}/friends/demo-friend-maya`));
    const responseCsp = response.headers.get('content-security-policy');
    const nonce = extractNonceFromCsp(responseCsp);

    expect(response.status).toBe(200);
    expect(nonce).not.toBeNull();
    expect(response.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(responseCsp);
    expect(responseCsp).not.toContain('upgrade-insecure-requests');
  });

  it('returns 503 with security headers on unconfigured Vercel production deploys unless explicitly allowed', async () => {
    stubPreviewEnv();
    vi.stubEnv('VERCEL_ENV', 'production');

    const blocked = await proxy(new NextRequest(`${APP_ORIGIN}/`));
    expect(blocked.status).toBe(503);
    const body = await blocked.text();
    expect(body).toContain('NEXT_PUBLIC_SUPABASE_URL');
    expect(body).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    expect(body).toContain('NEXT_PUBLIC_KITH_ALLOW_PREVIEW=1');
    expect(blocked.headers.get('content-security-policy')).toContain("'nonce-");
    expect(blocked.headers.get('x-frame-options')).toBe('DENY');
    expect(blocked.headers.get('x-content-type-options')).toBe('nosniff');
    expect(blocked.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(blocked.headers.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=()');

    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '1');
    const allowed = await proxy(new NextRequest(`${APP_ORIGIN}/`));
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('content-security-policy')).toContain("'nonce-");
  });

  it('redirects unauthenticated root requests to /login without redundant next param', async () => {
    stubSupabaseEnv();
    mockGetUser.mockResolvedValue({ data: { user: null } });

    const response = await proxy(new NextRequest(`${APP_ORIGIN}/`));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${APP_ORIGIN}/login`);
    expect(response.headers.get('content-security-policy')).toContain(SUPABASE_URL);
  });

  it('preserves deep-link path and query string in next when redirecting unauthenticated users', async () => {
    stubSupabaseEnv();
    mockGetUser.mockResolvedValue({ data: { user: null } });

    const response = await proxy(new NextRequest(`${APP_ORIGIN}/friends/abc?tab=notes`));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${APP_ORIGIN}/login?next=%2Ffriends%2Fabc%3Ftab%3Dnotes`);
    expect(response.headers.get('content-security-policy')).toContain("'nonce-");
  });

  it('redirects authenticated /login visitors to safe next paths and rejects open redirects or /login loops', async () => {
    stubSupabaseEnv();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });

    const bareLogin = await proxy(new NextRequest(`${APP_ORIGIN}/login`));
    expect(bareLogin.headers.get('location')).toBe(`${APP_ORIGIN}/`);

    const deepLink = await proxy(new NextRequest(`${APP_ORIGIN}/login?next=%2Ffriends%2Fabc%3Ftab%3Dnotes`));
    expect(deepLink.headers.get('location')).toBe(`${APP_ORIGIN}/friends/abc?tab=notes`);

    const openRedirect = await proxy(new NextRequest(`${APP_ORIGIN}/login?next=%2F%2Fevil.com`));
    expect(openRedirect.headers.get('location')).toBe(`${APP_ORIGIN}/`);

    const loginLoop = await proxy(new NextRequest(`${APP_ORIGIN}/login?next=%2Flogin`));
    expect(loginLoop.headers.get('location')).toBe(`${APP_ORIGIN}/`);
  });

  it('preserves refreshed cookies, forwarded x-nonce, and CSP header when Supabase setAll runs', async () => {
    stubSupabaseEnv();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    pendingRefreshCookieBatches = [
      [{ name: 'sb-access-token', value: 'refreshed-jwt', options: { path: '/', httpOnly: true } }],
    ];

    const response = await proxy(new NextRequest(`${APP_ORIGIN}/friends/abc`));
    const responseCsp = response.headers.get('content-security-policy');
    const nonce = extractNonceFromCsp(responseCsp);

    expect(response.status).toBe(200);
    expect(response.cookies.get('sb-access-token')?.value).toBe('refreshed-jwt');
    expect(nonce).not.toBeNull();
    expect(response.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(responseCsp);
  });

  it('carries refreshed cookies and CSP onto redirects triggered after setAll', async () => {
    stubSupabaseEnv();
    mockGetUser.mockResolvedValue({ data: { user: null } });
    pendingRefreshCookieBatches = [
      [{ name: 'sb-refresh-token', value: '', options: { path: '/', maxAge: 0 } }],
    ];

    const response = await proxy(new NextRequest(`${APP_ORIGIN}/friends/xyz`));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${APP_ORIGIN}/login?next=%2Ffriends%2Fxyz`);
    expect(response.cookies.get('sb-refresh-token')).toBeDefined();
    expect(response.headers.get('content-security-policy')).toContain("'nonce-");
  });

  it('retains all cookies, attributes, CSP, and x-nonce across multiple sequential setAll calls', async () => {
    stubSupabaseEnv();
    pendingRefreshCookieBatches = [
      [{ name: 'cookie-a', value: 'val-a', options: { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 3600 } }],
      [{ name: 'cookie-b', value: 'val-b', options: { path: '/', httpOnly: true, secure: true, sameSite: 'strict', maxAge: 7200 } }],
    ];

    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    const passThrough = await proxy(new NextRequest(`${APP_ORIGIN}/friends/abc`));
    const csp = passThrough.headers.get('content-security-policy');
    const nonce = extractNonceFromCsp(csp);
    expect(passThrough.cookies.get('cookie-a')).toMatchObject({ value: 'val-a', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 3600 });
    expect(passThrough.cookies.get('cookie-b')).toMatchObject({ value: 'val-b', httpOnly: true, secure: true, sameSite: 'strict', maxAge: 7200 });
    expect(nonce).not.toBeNull();
    expect(passThrough.headers.get('x-middleware-request-x-nonce')).toBe(nonce);

    mockGetUser.mockResolvedValue({ data: { user: null } });
    const redirect = await proxy(new NextRequest(`${APP_ORIGIN}/friends/abc`));
    expect(redirect.status).toBe(307);
    expect(redirect.cookies.get('cookie-a')).toMatchObject({ value: 'val-a', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 3600 });
    expect(redirect.cookies.get('cookie-b')).toMatchObject({ value: 'val-b', httpOnly: true, secure: true, sameSite: 'strict', maxAge: 7200 });
    expect(redirect.headers.get('content-security-policy')).toContain("'nonce-");
  });

  it('matches dynamic /friends/[id] paths ending in image extensions while excluding Next.js internals and icons', () => {
    expect(config.matcher).toHaveLength(1);
    const matcherRegex = new RegExp(`^${config.matcher[0]}$`);

    const matchedPaths = [
      '/',
      '/login',
      '/friends/demo-friend-maya',
      '/friends/anything.png',
      '/friends/anything.svg',
    ];
    for (const pathname of matchedPaths) {
      expect(matcherRegex.test(pathname), `expected matcher to include ${pathname}`).toBe(true);
    }

    const excludedPaths = [
      '/_next/static/chunk.js',
      '/_next/image',
      '/auth/callback',
      '/favicon.ico',
      '/icon.svg',
      '/apple-icon.png',
      '/manifest.webmanifest',
    ];
    for (const pathname of excludedPaths) {
      expect(matcherRegex.test(pathname), `expected matcher to exclude ${pathname}`).toBe(false);
    }
  });
});
