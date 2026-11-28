/**
 * @fileoverview Opaque-box E2E tests covering authentication flows, HTTP
 * security headers, per-request CSP nonces, deep-link `next` preservation,
 * open-redirect hardening, and auth callback error cleanup.
 */

import { expect } from '@playwright/test';

import { signInDemoUser } from './helpers';
import { test } from './runtime-sentinel';

function extractNonceFromCsp(cspHeader: string | undefined): string | null {
  if (cspHeader === undefined) {
    return null;
  }
  const match = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(cspHeader);
  return match !== null ? match[1] : null;
}

test.describe('Authentication and security invariants', () => {
  test('validates login input, completes simulated Magic Link flow, and signs out cleanly', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1, name: 'Kith' })).toBeVisible();

    await page.locator('#login-submit-button').click();
    const loginError = page.locator('#login-error');
    await expect(loginError).toBeVisible();
    await expect(loginError).toHaveAttribute('role', 'alert');
    await expect(loginError).toContainText('valid email address');
    await expect(page).toHaveURL(/\/login$/);

    await page.locator('#login-email-input').fill('not-an-email');
    await page.locator('#login-submit-button').click();
    await expect(loginError).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);

    await page.locator('#login-email-input').fill('alex@example.com');
    await expect(loginError).toBeHidden();
    await page.locator('#login-submit-button').click();
    await expect(page.locator('#demo-magic-link-button')).toBeVisible();

    await page.getByRole('button', { name: 'Use a different email' }).click();
    await expect(page.locator('#login-email-input')).toBeVisible();

    await signInDemoUser(page, 'casey@example.com');
    await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeVisible();

    await page.locator('#sign-out-button').click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator('#login-email-input')).toBeVisible();
  });

  test('serves strict security headers and distinct per-request CSP nonces', async ({ page }) => {
    const firstResponse = await page.request.get('/login');
    const secondResponse = await page.request.get('/login');
    expect(firstResponse.status()).toBe(200);
    expect(secondResponse.status()).toBe(200);

    const firstHeaders = firstResponse.headers();
    const secondHeaders = secondResponse.headers();

    expect(firstHeaders['x-frame-options']).toBe('DENY');
    expect(firstHeaders['x-content-type-options']).toBe('nosniff');
    expect(firstHeaders['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(firstHeaders['permissions-policy']).toBe(
      'camera=(), microphone=(), geolocation=()',
    );

    const firstCsp = firstHeaders['content-security-policy'];
    const secondCsp = secondHeaders['content-security-policy'];
    expect(firstCsp).toContain("default-src 'self'");
    expect(firstCsp).toContain("'strict-dynamic'");
    expect(firstCsp).toContain("object-src 'none'");
    expect(firstCsp).toContain("frame-ancestors 'none'");
    expect(firstCsp).toContain("base-uri 'self'");
    expect(firstCsp).toContain("form-action 'self'");

    const firstNonce = extractNonceFromCsp(firstCsp);
    const secondNonce = extractNonceFromCsp(secondCsp);
    expect(firstNonce).not.toBeNull();
    expect(secondNonce).not.toBeNull();
    expect(firstNonce).not.toBe(secondNonce);

    const pageResponse = await page.goto('/login');
    expect(pageResponse).not.toBeNull();
    const pageNonce = extractNonceFromCsp(
      pageResponse?.headers()['content-security-policy'],
    );
    expect(pageNonce).not.toBeNull();

    const scriptNonceCheck = await page.evaluate(() => {
      const scripts = Array.from(document.querySelectorAll('script'));
      const nonces = scripts
        .map((script) => script.nonce || script.getAttribute('nonce') || '')
        .filter((value) => value.length > 0);
      const themeScript = scripts.find(
        (script) => (script.textContent ?? '').includes('kith:theme'),
      );
      let themeScriptNonce = '';
      if (themeScript !== undefined) {
        themeScriptNonce = themeScript.nonce || themeScript.getAttribute('nonce') || '';
      }
      return {
        nonces,
        themeScriptFound: themeScript !== undefined,
        themeScriptNonce,
      };
    });
    expect(scriptNonceCheck.nonces.length).toBeGreaterThan(0);
    expect(scriptNonceCheck.themeScriptFound).toBe(true);
    if (pageNonce !== null) {
      expect(scriptNonceCheck.nonces).toContain(pageNonce);
      expect(scriptNonceCheck.themeScriptNonce).toBe(pageNonce);
    }
  });

  test('preserves deep-link next path across unauthenticated redirect and login', async ({
    page,
  }) => {
    await page.goto('/friends/demo-friend-maya');
    await expect(page).toHaveURL(/\/login\?next=%2Ffriends%2Fdemo-friend-maya$/);

    await signInDemoUser(page, 'maya-reader@example.com', /\/friends\/demo-friend-maya$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Maya');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Design studio');
  });

  test('blocks open-redirect and self-referential login next parameters', async ({ page }) => {
    const unsafeNextValues = ['//evil.com', 'https://evil.com/phish', '/login'];
    for (const unsafeNext of unsafeNextValues) {
      await page.goto(`/login?next=${encodeURIComponent(unsafeNext)}`);
      await signInDemoUser(page, 'safe@example.com', /\/$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeVisible();
      await page.locator('#sign-out-button').click();
      await expect(page).toHaveURL(/\/login$/);
    }
  });

  test('clears auth_callback_failed error on input while preserving deep-link next', async ({
    page,
  }) => {
    await page.goto('/login?error=auth_callback_failed&next=%2Ffriends%2Fdemo-friend-maya');

    const loginError = page.locator('#login-error');
    await expect(loginError).toBeVisible();
    await expect(loginError).toContainText('sign-in link has expired');

    await page.locator('#login-email-input').fill('deep@example.com');
    await expect(loginError).toBeHidden();
    await expect(page).toHaveURL(/\/login\?next=%2Ffriends%2Fdemo-friend-maya$/);

    await page.locator('#login-submit-button').click();
    await expect(page.locator('#demo-magic-link-button')).toBeVisible();
    await page.locator('#demo-magic-link-button').click();
    await expect(page).toHaveURL(/\/friends\/demo-friend-maya$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Maya');
  });
});
