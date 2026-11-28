/**
 * @fileoverview Opaque-box E2E tests covering authentication flows, preview
 * mode warning banners, HTTP security headers, per-request CSP nonces,
 * deep-link `next` query preservation, and open-redirect hardening.
 */

import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { signInDemoUser } from './helpers';
import { test } from './runtime-sentinel';

function extractNonceFromCsp(cspHeader: string | undefined): string | null {
  if (cspHeader === undefined) {
    return null;
  }
  const match = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(cspHeader);
  return match !== null ? match[1] : null;
}

function isPreviewExplicitlyAllowed(): boolean {
  const flag = process.env.NEXT_PUBLIC_KITH_ALLOW_PREVIEW;
  return flag === '1' || flag === 'true';
}

async function assertPreviewBannerState(
  page: Page,
  allowedRole: 'complementary' | 'status',
): Promise<void> {
  if (isPreviewExplicitlyAllowed()) {
    const notice = page.getByRole(allowedRole).filter({ hasText: 'Local Preview Mode' });
    await expect(notice).toBeVisible();
    await expect(page.getByText('Production Preview Warning')).toHaveCount(0);
    return;
  }

  const warning = page.getByRole('alert').filter({ hasText: 'Production Preview Warning' });
  await expect(warning).toBeVisible();
  await expect(warning.locator('button')).toHaveCount(0);
  const bgColor = await warning.evaluate((el) => window.getComputedStyle(el).backgroundColor);
  expect(bgColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(bgColor).not.toBe('transparent');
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

  test('renders the appropriate preview mode banner across /login, /, and /friends/[id]', async ({
    page,
  }) => {
    await page.goto('/login');
    await assertPreviewBannerState(page, 'complementary');

    await signInDemoUser(page, 'banner-check@example.com');
    await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeVisible();
    await assertPreviewBannerState(page, 'status');

    await page.goto('/friends/demo-friend-maya');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Maya');
    await assertPreviewBannerState(page, 'status');
  });

  test('serves strict security headers and distinct per-request CSP nonces including asset-like friend paths', async ({
    page,
  }) => {
    const firstResponse = await page.request.get('/login');
    const secondResponse = await page.request.get('/login');
    expect(firstResponse.status()).toBe(200);
    expect(secondResponse.status()).toBe(200);

    const firstHeaders = firstResponse.headers();
    expect(firstHeaders['x-frame-options']).toBe('DENY');
    expect(firstHeaders['x-content-type-options']).toBe('nosniff');
    expect(firstHeaders['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(firstHeaders['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');

    const firstCsp = firstHeaders['content-security-policy'];
    const secondCsp = secondResponse.headers()['content-security-policy'];
    expect(firstCsp).toContain("default-src 'self'");
    expect(firstCsp).toContain("'strict-dynamic'");
    expect(firstCsp).toContain("object-src 'none'");
    expect(firstCsp).toContain("frame-ancestors 'none'");
    expect(firstCsp).toContain("base-uri 'self'");
    expect(firstCsp).toContain("form-action 'self'");
    expect(firstCsp).not.toContain("'unsafe-eval'");

    const firstNonce = extractNonceFromCsp(firstCsp);
    const secondNonce = extractNonceFromCsp(secondCsp);
    expect(firstNonce).not.toBeNull();
    expect(secondNonce).not.toBeNull();
    expect(firstNonce).not.toBe(secondNonce);

    const pageResponse = await page.goto('/login');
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

  test('preserves deep-link next path and query string across unauthenticated redirect and login', async ({
    page,
  }) => {
    await page.goto('/friends/demo-friend-maya?ref=cal');
    await expect(page).toHaveURL(/\/login\?next=%2Ffriends%2Fdemo-friend-maya%3Fref%3Dcal$/);

    await signInDemoUser(page, 'maya-reader@example.com', /\/friends\/demo-friend-maya\?ref=cal$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Maya');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Design studio');
  });

  test('blocks open-redirect and self-referential login or callback next parameters', async ({
    page,
  }) => {
    const unsafeNextValues = ['//evil.com', 'https://evil.com/phish', '/login', '/auth/callback'];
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
