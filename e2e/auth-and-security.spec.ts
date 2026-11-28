/**
 * @fileoverview Opaque-box E2E tests covering instant local-first launch,
 * Google Drive session status endpoint, HTTP security headers, per-request
 * CSP nonces, legacy `/login` redirect handling, and open-redirect hardening.
 */

import { expect } from '@playwright/test';

import { test } from './runtime-sentinel';

function extractNonceFromCsp(cspHeader: string | undefined): string | null {
  if (cspHeader === undefined) {
    return null;
  }
  const match = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(cspHeader);
  return match !== null ? match[1] : null;
}

test.describe('Local-first launch, Drive status, and security invariants', () => {
  test('opens directly into the local-first Friends directory with Local badge and empty state', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeVisible();
    await expect(page.locator('#drive-status-badge')).toContainText('Local');
    await expect(page.locator('#add-friend-button')).toBeVisible();

    const sessionRes = await page.request.get('/api/auth/google/session');
    expect(sessionRes.status()).toBe(200);
    expect(await sessionRes.json()).toEqual({
      configured: false,
      connected: false,
      email: null,
      sub: null,
    });
  });

  test('serves strict security headers and distinct per-request CSP nonces including asset-like friend paths', async ({
    page,
  }) => {
    const firstResponse = await page.request.get('/');
    const secondResponse = await page.request.get('/');
    expect(firstResponse.status()).toBe(200);
    expect(secondResponse.status()).toBe(200);

    const firstHeaders = firstResponse.headers();
    expect(firstHeaders['x-frame-options']).toBe('DENY');
    expect(firstHeaders['x-content-type-options']).toBe('nosniff');
    expect(firstHeaders['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(firstHeaders['cross-origin-opener-policy']).toBe('same-origin');
    expect(firstHeaders['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');

    const firstCsp = firstHeaders['content-security-policy'];
    const secondCsp = secondResponse.headers()['content-security-policy'];
    expect(firstCsp).toContain("default-src 'self'");
    expect(firstCsp).toContain("'strict-dynamic'");
    expect(firstCsp).toContain("object-src 'none'");
    expect(firstCsp).toContain("frame-ancestors 'none'");
    expect(firstCsp).toContain("base-uri 'self'");
    expect(firstCsp).toContain("form-action 'self'");
    expect(firstCsp).toContain('https://www.googleapis.com');
    expect(firstCsp).not.toContain("'unsafe-eval'");

    const firstNonce = extractNonceFromCsp(firstCsp);
    const secondNonce = extractNonceFromCsp(secondCsp);
    expect(firstNonce).not.toBeNull();
    expect(secondNonce).not.toBeNull();
    expect(firstNonce).not.toBe(secondNonce);

    const pageResponse = await page.goto('/');
    const pageNonce = extractNonceFromCsp(pageResponse?.headers()['content-security-policy']);
    expect(pageNonce).not.toBeNull();

    const scriptNonceCheck = await page.evaluate(() => {
      const scripts = Array.from(document.querySelectorAll('script'));
      const nonces = scripts
        .map((script) => script.nonce || script.getAttribute('nonce') || '')
        .filter((value) => value.length > 0);
      const themeScript = scripts.find((script) => (script.textContent ?? '').includes('kith:theme'));
      const themeScriptNonce = themeScript !== undefined
        ? themeScript.nonce || themeScript.getAttribute('nonce') || ''
        : '';
      return { nonces, themeScriptFound: themeScript !== undefined, themeScriptNonce };
    });
    expect(scriptNonceCheck.nonces.length).toBeGreaterThan(0);
    expect(scriptNonceCheck.themeScriptFound).toBe(true);
    if (pageNonce !== null) {
      expect(scriptNonceCheck.nonces).toContain(pageNonce);
      expect(scriptNonceCheck.themeScriptNonce).toBe(pageNonce);
    }

    const assetLikeResponse = await page.request.get('/friends/anything.png');
    expect(assetLikeResponse.status()).toBe(200);
    const assetLikeNonce = extractNonceFromCsp(
      assetLikeResponse.headers()['content-security-policy'],
    );
    expect(assetLikeNonce).not.toBeNull();
    const assetLikeHtml = await assetLikeResponse.text();
    const scriptNonceMatch = /<script\b[^>]*\bnonce="([^"]+)"/.exec(assetLikeHtml);
    expect(scriptNonceMatch?.[1]).toBe(assetLikeNonce);
  });

  test('redirects legacy /login paths safely while blocking open-redirect parameters', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeVisible();

    const unsafeNextValues = [
      '//evil.com',
      '/.//evil.com',
      '/a/..//evil.com',
      'https://evil.com/phish',
      '/login',
      '/api/auth/google/start',
    ];
    for (const unsafeNext of unsafeNextValues) {
      await page.goto(`/login?next=${encodeURIComponent(unsafeNext)}`);
      await expect(page).toHaveURL(/\/$/);
    }
  });
});
