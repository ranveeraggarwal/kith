/**
 * @fileoverview Unit tests for hardened Google OAuth configuration, HKDF
 * AES-256-GCM cookie sealing/rotation, server-enforced expiry, `__Host-`
 * cookies, granular scope enforcement, and same-origin `POST /token`.
 */

import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET as callbackGet } from '@/app/api/auth/google/callback/route';
import { POST as disconnectPost } from '@/app/api/auth/google/disconnect/route';
import { GET as sessionGet } from '@/app/api/auth/google/session/route';
import { GET as startGet } from '@/app/api/auth/google/start/route';
import { POST as tokenPost } from '@/app/api/auth/google/token/route';
import {
  getGoogleOAuthConfig,
  GOOGLE_DRIVE_APPDATA_SCOPE,
  GOOGLE_DRIVE_SCOPES,
} from '@/lib/google-auth/config';
import {
  computePkceChallenge,
  generatePkceVerifier,
  timingSafeStringEqual,
} from '@/lib/google-auth/cookie-crypto';
import { getSessionCookieName, getStateCookieName } from '@/lib/google-auth/request-security';
import {
  GOOGLE_SESSION_MAX_AGE_SECONDS,
  hasRequiredDriveScope,
  sealGoogleSession,
  sealOAuthState,
  unsealGoogleSession,
  unsealOAuthState,
} from '@/lib/google-auth/session';

const TEST_SECRET = 'a-very-strong-random-test-session-secret-value-012345';
const PREV_SECRET = 'previous-strong-random-test-session-secret-value-9876';
const HTTPS_SESSION_COOKIE = getSessionCookieName(true);
const HTTPS_STATE_COOKIE = getStateCookieName(true);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function stubGoogleEnv(): void {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test-google-client-id');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-google-client-secret');
  vi.stubEnv('KITH_SESSION_SECRET', TEST_SECRET);
}

describe('Google OAuth config and hardened cookie sealing', () => {
  it('validates credentials, optional previous secret, and canonical app origin', () => {
    expect(getGoogleOAuthConfig({})).toBeNull();
    expect(
      getGoogleOAuthConfig({
        GOOGLE_CLIENT_ID: 'id',
        GOOGLE_CLIENT_SECRET: 'sec',
        KITH_SESSION_SECRET: 'too-short',
      }),
    ).toBeNull();
    expect(
      getGoogleOAuthConfig({
        GOOGLE_CLIENT_ID: 'id',
        GOOGLE_CLIENT_SECRET: 'sec',
        KITH_SESSION_SECRET: TEST_SECRET,
        KITH_SESSION_SECRET_PREVIOUS: PREV_SECRET,
        KITH_APP_ORIGIN: 'https://kith.app/ignored-path',
      }),
    ).toEqual({
      clientId: 'id',
      clientSecret: 'sec',
      sessionSecret: TEST_SECRET,
      previousSessionSecret: PREV_SECRET,
      appOrigin: 'https://kith.app',
    });
  });

  it('seals/unseals with HKDF, supports key rotation, enforces sessionExpiresAt, and rejects tampering', async () => {
    const now = Date.now();
    const sealed = await sealGoogleSession(PREV_SECRET, {
      email: 'friend@example.com',
      sub: 'sub-123',
      refreshToken: 'refresh-tok',
      accessToken: 'access-tok',
      accessTokenExpiresAt: now + 3_600_000,
      createdAt: now,
      sessionExpiresAt: now + GOOGLE_SESSION_MAX_AGE_SECONDS * 1000,
    });

    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain('refresh-tok');

    // Unseals cleanly via previousSessionSecret during rotation
    const rotated = await unsealGoogleSession(TEST_SECRET, sealed, PREV_SECRET, now + 1000);
    expect(rotated?.email).toBe('friend@example.com');

    // Rejects server-expired session even if cookie was replayed
    expect(
      await unsealGoogleSession(
        PREV_SECRET,
        sealed,
        null,
        now + GOOGLE_SESSION_MAX_AGE_SECONDS * 1000 + 1,
      ),
    ).toBeNull();

    // Rejects tampering, cross-purpose replay, and expired OAuth state
    expect(await unsealGoogleSession(PREV_SECRET, `${sealed}X`)).toBeNull();
    expect(await unsealOAuthState(PREV_SECRET, sealed)).toBeNull();
    const expiredState = await sealOAuthState(TEST_SECRET, {
      state: 'st1',
      codeVerifier: 'ver1',
      nextPath: '/',
      redirectUri: 'https://kith.app/api/auth/google/callback',
      createdAt: now - 15 * 60 * 1000,
    });
    expect(await unsealOAuthState(TEST_SECRET, expiredState)).toBeNull();
  });

  it('generates PKCE S256, checks drive.appdata scope, and compares strings in constant time', async () => {
    const verifier = generatePkceVerifier();
    const challenge = await computePkceChallenge(verifier);
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge.length).toBe(43);
    expect(hasRequiredDriveScope(GOOGLE_DRIVE_SCOPES)).toBe(true);
    expect(hasRequiredDriveScope('openid email')).toBe(false);
    expect(timingSafeStringEqual('abc123', 'abc123')).toBe(true);
    expect(timingSafeStringEqual('abc123', 'abc124')).toBe(false);
  });
});

describe('Google OAuth hardened API routes', () => {
  it('GET /session reports configured=false and sub=null when env vars are absent', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
    vi.stubEnv('KITH_SESSION_SECRET', '');

    const res = await sessionGet(new NextRequest('https://kith.app/api/auth/google/session'));
    expect(res.status).toBe(200);
    expect(res.headers.get('vary')).toBe('Cookie');
    expect(await res.json()).toEqual({
      configured: false,
      connected: false,
      email: null,
      sub: null,
    });
  });

  it('GET /start sets __Host- state cookie, omits include_granted_scopes, and uses PKCE', async () => {
    stubGoogleEnv();
    const res = await startGet(
      new NextRequest('https://kith.app/api/auth/google/start?next=%2Ffriends%2Fabc'),
    );
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.searchParams.get('scope')).toBe(GOOGLE_DRIVE_SCOPES);
    expect(location.searchParams.get('include_granted_scopes')).toBeNull();
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(res.cookies.get(HTTPS_STATE_COOKIE)?.value.length).toBeGreaterThan(20);
  });

  it('GET /callback rejects unchecked drive.appdata scope, protects state cookie from unauth errors, and completes valid PKCE exchange', async () => {
    stubGoogleEnv();
    const validState = await sealOAuthState(TEST_SECRET, {
      state: 'expected-state',
      codeVerifier: 'pkce-verifier-123',
      nextPath: '/friends/f1',
      redirectUri: 'https://kith.app/api/auth/google/callback',
      createdAt: Date.now(),
    });

    // Unauthenticated ?error= without valid state must NOT wipe the user's state cookie
    const unauthErrRes = await callbackGet(
      new NextRequest('https://kith.app/api/auth/google/callback?error=access_denied', {
        headers: { cookie: `${HTTPS_STATE_COOKIE}=${validState}` },
      }),
    );
    expect(unauthErrRes.headers.get('location')).toContain('drive_error=invalid_state');
    expect(unauthErrRes.cookies.get(HTTPS_STATE_COOKIE)).toBeUndefined();

    // Missing drive.appdata scope fails closed with scope_missing
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: 'acc-no-scope', refresh_token: 'ref-no-scope', scope: 'openid email' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response('', { status: 200 }));
    const scopeMissingRes = await callbackGet(
      new NextRequest('https://kith.app/api/auth/google/callback?code=c1&state=expected-state', {
        headers: { cookie: `${HTTPS_STATE_COOKIE}=${validState}` },
      }),
    );
    expect(scopeMissingRes.headers.get('location')).toContain('drive_error=scope_missing');
    expect(scopeMissingRes.cookies.get(HTTPS_SESSION_COOKIE)).toBeUndefined();

    // Valid grant with drive.appdata scope succeeds and sets __Host- session cookie
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'fresh-access',
            refresh_token: 'fresh-refresh',
            expires_in: 3600,
            scope: `openid email ${GOOGLE_DRIVE_APPDATA_SCOPE}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ email: 'maya@example.com', sub: 'google-sub-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    const goodRes = await callbackGet(
      new NextRequest('https://kith.app/api/auth/google/callback?code=c2&state=expected-state', {
        headers: { cookie: `${HTTPS_STATE_COOKIE}=${validState}` },
      }),
    );
    expect(goodRes.headers.get('location')).toBe('https://kith.app/friends/f1?drive=connected');
    const unsealed = await unsealGoogleSession(
      TEST_SECRET,
      goodRes.cookies.get(HTTPS_SESSION_COOKIE)?.value,
    );
    expect(unsealed?.email).toBe('maya@example.com');
    expect(unsealed?.sub).toBe('google-sub-1');
  });

  it('POST /token enforces same-origin CSRF, honors forceRefresh, and clears cookie only on invalid_grant', async () => {
    stubGoogleEnv();
    const now = Date.now();
    const freshSession = await sealGoogleSession(TEST_SECRET, {
      email: 'maya@example.com',
      sub: 'sub-1',
      refreshToken: 'ref-1',
      accessToken: 'cached-access',
      accessTokenExpiresAt: now + 3_000_000,
      createdAt: now - 60_000,
      sessionExpiresAt: now + GOOGLE_SESSION_MAX_AGE_SECONDS * 1000,
      lastRefreshedAt: now - 60_000,
    });

    // Cross-origin blocked
    const crossOrigin = await tokenPost(
      new NextRequest('https://kith.app/api/auth/google/token', {
        method: 'POST',
        headers: { origin: 'https://evil.com', cookie: `${HTTPS_SESSION_COOKIE}=${freshSession}` },
      }),
    );
    expect(crossOrigin.status).toBe(403);

    // forceRefresh: true forces upstream Google refresh even when cached token hasn't expired
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'forced-new-access', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const forcedRes = await tokenPost(
      new NextRequest('https://kith.app/api/auth/google/token', {
        method: 'POST',
        headers: {
          origin: 'https://kith.app',
          'sec-fetch-site': 'same-origin',
          'sec-fetch-dest': 'empty',
          'content-type': 'application/json',
          cookie: `${HTTPS_SESSION_COOKIE}=${freshSession}`,
        },
        body: JSON.stringify({ forceRefresh: true }),
      }),
    );
    expect(forcedRes.status).toBe(200);
    expect((await forcedRes.json()).accessToken).toBe('forced-new-access');

    // Non-invalid_grant 400 (e.g., invalid_client) must NOT wipe the user's session cookie
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'invalid_client' }), { status: 400 }),
    );
    const transientErr = await tokenPost(
      new NextRequest('https://kith.app/api/auth/google/token', {
        method: 'POST',
        headers: {
          origin: 'https://kith.app',
          'content-type': 'application/json',
          cookie: `${HTTPS_SESSION_COOKIE}=${freshSession}`,
        },
        body: JSON.stringify({ forceRefresh: true }),
      }),
    );
    expect(transientErr.status).toBe(502);
    expect(transientErr.cookies.get(HTTPS_SESSION_COOKIE)).toBeUndefined();

    // invalid_grant DOES clear the session cookie and returns reauth_required
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
    );
    const revokedRes = await tokenPost(
      new NextRequest('https://kith.app/api/auth/google/token', {
        method: 'POST',
        headers: {
          origin: 'https://kith.app',
          'content-type': 'application/json',
          cookie: `${HTTPS_SESSION_COOKIE}=${freshSession}`,
        },
        body: JSON.stringify({ forceRefresh: true }),
      }),
    );
    expect(revokedRes.status).toBe(401);
    expect((await revokedRes.json()).error).toBe('reauth_required');
    expect(revokedRes.cookies.get(HTTPS_SESSION_COOKIE)?.value).toBe('');
  });

  it('POST /disconnect enforces same-origin Fetch Metadata and clears __Host- cookie', async () => {
    stubGoogleEnv();
    const now = Date.now();
    const session = await sealGoogleSession(TEST_SECRET, {
      email: 'maya@example.com',
      sub: 'sub-1',
      refreshToken: 'ref-1',
      accessToken: 'acc-1',
      accessTokenExpiresAt: now + 3_600_000,
      createdAt: now,
      sessionExpiresAt: now + GOOGLE_SESSION_MAX_AGE_SECONDS * 1000,
    });

    const badFetchSite = await disconnectPost(
      new NextRequest('https://kith.app/api/auth/google/disconnect', {
        method: 'POST',
        headers: { origin: 'https://kith.app', 'sec-fetch-site': 'cross-site' },
      }),
    );
    expect(badFetchSite.status).toBe(403);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 200 }));
    const okRes = await disconnectPost(
      new NextRequest('https://kith.app/api/auth/google/disconnect', {
        method: 'POST',
        headers: {
          origin: 'https://kith.app',
          'sec-fetch-site': 'same-origin',
          'sec-fetch-dest': 'empty',
          cookie: `${HTTPS_SESSION_COOKIE}=${session}`,
        },
      }),
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ ok: true, revoked: true });
    expect(okRes.cookies.get(HTTPS_SESSION_COOKIE)?.value).toBe('');
  });
});
