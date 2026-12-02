/**
 * @fileoverview Opaque-box E2E tests verifying the first-time user welcome
 * modal, its storage & Google Drive sync explanation, dismissal persistence,
 * and responsive touch targets.
 */

import { expect } from '@playwright/test';

import { assertNoHorizontalOverflow, assertTouchTargets } from './helpers';
import { test } from './runtime-sentinel';

test.describe('First-time user welcome modal', () => {
  test('explains Kith and local storage on first visit and persists dismissal', async ({
    page,
  }) => {
    await page.goto('/');

    const modal = page.locator('#welcome-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('Welcome to Kith');
    await expect(modal).toContainText('Stays on your device');

    await assertNoHorizontalOverflow(page);
    await assertTouchTargets(page, ['#welcome-stay-local-button', '#welcome-close-button']);

    await page.locator('#welcome-stay-local-button').click();
    await expect(modal).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeVisible();
    await expect(modal).toHaveCount(0);
  });

  test('offers Google Drive connection when Drive OAuth is configured', async ({
    page,
  }) => {
    await page.route('**/api/auth/google/session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          configured: true,
          connected: false,
          email: null,
          sub: null,
        }),
      });
    });

    await page.goto('/');

    const modal = page.locator('#welcome-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('hidden app-only folder');
    await expect(page.locator('#welcome-connect-drive-button')).toBeVisible();
    await expect(page.locator('#welcome-stay-local-button')).toBeVisible();

    await assertNoHorizontalOverflow(page);
    await assertTouchTargets(page, [
      '#welcome-connect-drive-button',
      '#welcome-stay-local-button',
      '#welcome-close-button',
    ]);

    await page.locator('#welcome-stay-local-button').click();
    await expect(modal).toHaveCount(0);
  });

  test('opens info modal from the top header with overview, sync, and self-hosting link', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('#welcome-stay-local-button').click();

    await assertTouchTargets(page, ['#info-button']);
    await assertNoHorizontalOverflow(page);

    await page.locator('#info-button').click();

    const infoModal = page.locator('#info-modal');
    await expect(infoModal).toBeVisible();
    await expect(infoModal).toContainText('What is this thing?');
    await expect(infoModal).toContainText('How does it work?');
    await expect(infoModal).toContainText('How does sync work?');
    await expect(infoModal).toContainText('Want to self-host it?');

    const githubLink = page.locator('#info-github-link');
    await expect(githubLink).toHaveAttribute('href', 'https://github.com/ranveeraggarwal/kith');

    await assertNoHorizontalOverflow(page);
    await assertTouchTargets(page, ['#info-close-button', '#info-done-button']);

    await page.locator('#info-done-button').click();
    await expect(infoModal).toHaveCount(0);
  });
});
