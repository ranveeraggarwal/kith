/**
 * @fileoverview Opaque-box E2E tests verifying PWA manifest icon assets,
 * installability headers, and the dismissible PWA install prompt toast.
 */

import { expect } from '@playwright/test';

import {
  assertImageDecoded,
  assertNoHorizontalOverflow,
  assertTouchTargets,
  seedLocalJournal,
} from './helpers';
import { test } from './runtime-sentinel';

interface ManifestIconEntry {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface WebManifestPayload {
  id?: string;
  name?: string;
  short_name?: string;
  start_url?: string;
  display?: string;
  icons?: ManifestIconEntry[];
}

test.describe('PWA manifest icons and install prompt toast', () => {
  test('serves fresh manifest with valid 192px and 512px PNG icons and head links', async ({
    page,
  }) => {
    const manifestResponse = await page.request.get('/manifest.webmanifest');
    expect(manifestResponse.status()).toBe(200);
    expect(manifestResponse.headers()['cache-control']).toContain('no-cache');

    const manifestPayload = (await manifestResponse.json()) as WebManifestPayload;
    expect(manifestPayload.id).toBe('/');
    expect(manifestPayload.display).toBe('standalone');

    const icons = manifestPayload.icons ?? [];
    expect(icons.length).toBeGreaterThanOrEqual(4);

    for (const icon of icons) {
      expect(icon.src.startsWith('/icons/')).toBe(true);
      expect(icon.type).toBe('image/png');
      const iconResponse = await page.request.get(icon.src);
      expect(iconResponse.status()).toBe(200);
      expect(iconResponse.headers()['content-type']).toContain('image/png');
      const bytes = await iconResponse.body();
      expect(bytes.byteLength).toBeGreaterThan(1000);
    }

    await page.goto('/');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      'href',
      /\/apple-icon\.png/,
    );
  });

  test('shows install toast on beforeinstallprompt, triggers install, and persists dismissal', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('#welcome-stay-local-button').click();
    await expect(page.locator('#pwa-install-toast')).toHaveCount(0);

    await page.evaluate(() => {
      const targetWindow = window as Window & { __kithInstallPromptCount?: number };
      targetWindow.__kithInstallPromptCount = 0;

      const event = new Event('beforeinstallprompt', { cancelable: true });
      Object.defineProperty(event, 'platforms', { value: ['web'] });
      Object.defineProperty(event, 'prompt', {
        value: async () => {
          targetWindow.__kithInstallPromptCount =
            (targetWindow.__kithInstallPromptCount ?? 0) + 1;
        },
      });
      Object.defineProperty(event, 'userChoice', {
        value: Promise.resolve({ outcome: 'accepted', platform: 'web' }),
      });
      window.dispatchEvent(event);
    });

    const toast = page.locator('#pwa-install-toast');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText('Install Kith');
    await assertImageDecoded(toast.locator('img'));
    await assertNoHorizontalOverflow(page);
    await assertTouchTargets(page, [
      '#pwa-install-button',
      '#pwa-install-dismiss-button',
    ]);

    await page.locator('#pwa-install-button').click();
    await expect(toast).toHaveCount(0);

    const promptCalls = await page.evaluate(() => {
      const targetWindow = window as Window & { __kithInstallPromptCount?: number };
      return targetWindow.__kithInstallPromptCount ?? 0;
    });
    expect(promptCalls).toBe(1);

    // Trigger again and dismiss to verify cooldown persists across reloads.
    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      Object.defineProperty(event, 'platforms', { value: ['web'] });
      Object.defineProperty(event, 'prompt', { value: async () => {} });
      Object.defineProperty(event, 'userChoice', {
        value: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
      });
      window.dispatchEvent(event);
    });
    await expect(toast).toBeVisible();
    await page.locator('#pwa-install-dismiss-button').click();
    await expect(toast).toHaveCount(0);

    await page.reload();
    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      Object.defineProperty(event, 'platforms', { value: ['web'] });
      Object.defineProperty(event, 'prompt', { value: async () => {} });
      Object.defineProperty(event, 'userChoice', {
        value: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
      });
      window.dispatchEvent(event);
    });
    await expect(toast).toHaveCount(0);
  });

  test('positions install toast clear of the add-note FAB on friend detail pages', async ({
    page,
  }) => {
    await seedLocalJournal(page);
    await page.goto('/friends/demo-friend-maya');
    await expect(page.locator('#add-note-fab')).toBeVisible();

    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      Object.defineProperty(event, 'platforms', { value: ['web'] });
      Object.defineProperty(event, 'prompt', { value: async () => {} });
      Object.defineProperty(event, 'userChoice', {
        value: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
      });
      window.dispatchEvent(event);
    });

    const toast = page.locator('#pwa-install-toast');
    await expect(toast).toBeVisible();

    const [toastBox, fabBox] = await Promise.all([
      toast.boundingBox(),
      page.locator('#add-note-fab').boundingBox(),
    ]);
    expect(toastBox).not.toBeNull();
    expect(fabBox).not.toBeNull();
    if (toastBox !== null && fabBox !== null) {
      const overlapsHorizontally =
        toastBox.x < fabBox.x + fabBox.width && toastBox.x + toastBox.width > fabBox.x;
      const overlapsVertically =
        toastBox.y < fabBox.y + fabBox.height && toastBox.y + toastBox.height > fabBox.y;
      expect(overlapsHorizontally && overlapsVertically).toBe(false);
    }
  });

  test('renders the requested friend from the offline service-worker shell', async ({
    page,
    context,
  }) => {
    await seedLocalJournal(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    // Reload once so the activated worker controls the page and caches the shell routes.
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);

    // Visit Maya online last so a stale implementation would have cached her page as the shell.
    await page.goto('/friends/demo-friend-maya');
    await expect(page.getByRole('heading', { level: 1, name: /Maya/ })).toBeVisible();

    await context.setOffline(true);
    try {
      await page.goto('/friends/demo-friend-devon');
      await expect(page.getByRole('heading', { level: 1, name: /Devon/ })).toBeVisible();
      expect(new URL(page.url()).pathname).toBe('/friends/demo-friend-devon');

      await page.goto('/friends/demo-friend-maya');
      await expect(page.getByRole('heading', { level: 1, name: /Maya/ })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });
});
