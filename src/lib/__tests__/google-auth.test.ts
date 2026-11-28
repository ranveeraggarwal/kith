/**
 * @fileoverview Unit tests for Google OAuth configuration, AES-256-GCM HTTP-only
 * session/state cookie sealing, PKCE S256 generation, and OAuth route handlers.
 */

import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET as callbackGet } from '@/app/api/auth/google/callback/route';
import { POST as disconnectPost } from '@/app/api/auth/google/disconnect/route';
import { GET as sessionGet } from '@/app/api/auth/google/session/route';
import { GET as startGet } from '@/app/api/auth/google/start/route';
import { GET as tokenGet } from '@/app/api/auth/google/token/route';
import { getGoogleOAuthConfig, GOOGLE_DRIVE_SCOPES } from '@/lib/google-auth/config';
import { computePkceChallenge, generatePkceVerifier } from '@/lib/google-auth/cookie-crypto';
import {
  GOOGLE_OAUTH_STATE_COOKIE_NAME,
  GOOGLE_SESSION_COOKIE_NAME,
  sealGoogleSession,
  sealOAuthState,
  unsealGoogleSession,
  unsealOAuthState,
} from '@/lib/google-auth/session';

const TEST_SECRET = 'a-very-strong-random-test-session-secret-value-012345';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function stubGoogleEnv(): void {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test-google-client-id');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-google-client-secret');
  vi.stubEnv('KITH_SESSION_SECRET', TEST_SECRET);
}

describe('Google OAuth config and cookie sealing', () => {
  it('requires all three env vars and a >= 32-char session secret', () => {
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
      }),
    ).toEqual({
      clientId: 'id',
      clientSecret: 'sec',
      sessionSecret: TEST_SECRET,
    });
  });

  it('seals and unseals session/state cookies, rejects tampering, cross-purpose replay, and expiry', async () => {
    const sealedSession = await sealGoogleSession(TEST_SECRET, {
      email: 'friend@example.com',
      sub: 'sub-123',
      refreshToken: 'refresh-tok',
      accessToken: 'access-tok',
      accessTokenExpiresAt: Date.now() + 3_600_000,
    });

    expect(sealedSession).not.toContain('refresh-tok');
    const unsealed = await unsealGoogleSession(TEST_SECRET, sealedSession);
    expect(unsealed?.email).toBe('friend@example.com');
    expect(unsealed?.refreshToken).toBe('refresh-tok');

    // Tampered cookie or wrong secret fails cleanly
    expect(await unsealGoogleSession(TEST_SECRET, `${sealedSession}X`)).toBeNull();
    expect(await unsealGoogleSession(`${TEST_SECRET}-other`, sealedSession)).toBeNull();
    // Cross-purpose replay rejected by AAD
    expect(await unsealOAuthState(TEST_SECRET, sealedSession)).toBeNull();

    // Expired OAuth state (> 10 minutes) rejected
    const expiredState = await sealOAuthState(TEST_SECRET, {
      state: 'st1',
      codeVerifier: 'ver1',
      nextPath: '/',
      createdAt: Date.now() - 15 * 60 * 1000,
    });
    expect(await unsealOAuthState(TEST_SECRET, expiredState)).toBeNull();
  });

  it('generates RFC 7636 PKCE verifier and S256 challenge', async () => {
    const verifier = generatePkceVerifier();
    const challenge = await computePkceChallenge(verifier);
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge.length).toBe(43);
    expect(challenge).not.toBe(verifier);
  });
});

describe('Google OAuth API routes', () => {
  it('GET /session reports configured=false when env vars are absent', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
    vi.stubEnv('KITH_SESSION_SECRET', '');

    const res = await sessionGet(new NextRequest('https://kith.app/api/auth/google/session'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ configured: false, connected: false, email: null });
  });

  it('GET /start redirects to Google consent with drive.file scope, PKCE, and state cookie', async () => {
    stubGoogleEnv();
    const res = await startGet(
      new NextRequest('https://kith.app/api/auth/google/start?next=%2Ffriends%2Fabc'),
    );
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.origin).toBe('https://accounts.google.com');
    expect(location.searchParams.get('scope')).toBe(GOOGLE_DRIVE_SCOPES);
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('access_type')).toBe('offline');
    const stateCookie = res.cookies.get(GOOGLE_OAUTH_STATE_COOKIE_NAME);
    expect(stateCookie?.value.length).toBeGreaterThan(20);
  });

  it('GET /callback rejects mismatched CSRF state and completes valid PKCE exchange', async () => {
    stubGoogleEnv();
    const validState = await sealOAuthState(TEST_SECRET, {
      state: 'expected-state',
      codeVerifier: 'pkce-verifier-123',
      nextPath: '/friends/f1',
      createdAt: Date.now(),
    });

    const badReq = new NextRequest(
      'https://kith.app/api/auth/google/callback?code=abc&state=wrong-state',
      { headers: { cookie: `${GOOGLE_OAUTH_STATE_COOKIE_NAME}=${validState}` } },
    );
    const badRes = await callbackGet(badReq);
    expect(badRes.headers.get('location')).toContain('drive_error=invalid_state');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'fresh-access',
            refresh_token: 'fresh-refresh',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ email: 'maya@example.com', sub: 'google-sub-1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const goodReq = new NextRequest(
      'https://kith.app/api/auth/google/callback?code=auth-code&state=expected-state',
      { headers: { cookie: `${GOOGLE_OAUTH_STATE_COOKIE_NAME}=${validState}` } },
    );
    const goodRes = await callbackGet(goodReq);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(goodRes.headers.get('location')).toBe('https://kith.app/friends/f1?drive=connected');
    const sessionCookie = goodRes.cookies.get(GOOGLE_SESSION_COOKIE_NAME)?.value;
    const unsealed = await unsealGoogleSession(TEST_SECRET, sessionCookie);
    expect(unsealed?.email).toBe('maya@example.com');
    expect(unsealed?.refreshToken).toBe('fresh-refresh');
  });

  it('GET /token refreshes expired tokens and clears cookie on invalid_grant', async () => {
    stubGoogleEnv();
    const expiredSession = await sealGoogleSession(TEST_SECRET, {
      email: 'maya@example.com',
      sub: 'sub-1',
      refreshToken: 'ref-1',
      accessToken: 'old-access',
      accessTokenExpiresAt: Date.now() - 5000,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'new-access', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const refreshedRes = await tokenGet(
      new NextRequest('https://kith.app/api/auth/google/token', {
        headers: { cookie: `${GOOGLE_SESSION_COOKIE_NAME}=${expiredSession}` },
      }),
    );
    expect(refreshedRes.status).toBe(200);
    expect((await refreshedRes.json()).accessToken).toBe('new-access');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'invalid_grant' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const revokedRes = await tokenGet(
      new NextRequest('https://kith.app/api/auth/google/token', {
        headers: { cookie: `${GOOGLE_SESSION_COOKIE_NAME}=${expiredSession}` },
      }),
    );
    expect(revokedRes.status).toBe(401);
    expect((await revokedRes.json()).error).toBe('reauth_required');
    expect(revokedRes.cookies.get(GOOGLE_SESSION_COOKIE_NAME)?.value).toBe('');
  });

  it('POST /disconnect enforces same-origin CSRF check and clears session cookie', async () => {
    stubGoogleEnv();
    const crossOriginRes = await disconnectPost(
      new NextRequest('https://kith.app/api/auth/google/disconnect', {
        method: 'POST',
        headers: { origin: 'https://evil.com' },
      }),
    );
    expect(crossOriginRes.status).toBe(403);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 200 }));
    const session = await sealGoogleSession(TEST_SECRET, {
      email: 'maya@example.com',
      sub: 'sub-1',
      refreshToken: 'ref-1',
      accessToken: 'acc-1',
      accessTokenExpiresAt: Date.now() + 3600_000,
    });
    const okRes = await disconnectPost(
      new NextRequest('https://kith.app/api/auth/google/disconnect', {
        method: 'POST',
        headers: {
          origin: 'https://kith.app',
          cookie: `${GOOGLE_SESSION_COOKIE_NAME}=${session}`,
        },
      }),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.cookies.get(GOOGLE_SESSION_COOKIE_NAME)?.value).toBe('');
  });
});
