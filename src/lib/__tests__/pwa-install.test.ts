/**
 * @fileoverview Unit tests for PWA install eligibility helpers, dismissal
 * cooldown persistence, and web app manifest icon completeness.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import manifest from '@/app/manifest';
import {
  INSTALL_DISMISS_COOLDOWN_MS,
  INSTALL_DISMISS_STORAGE_KEY,
  isBeforeInstallPromptEvent,
  isInstallPromptDismissed,
  isIosSafariEnvironment,
  persistInstallPromptDismissed,
} from '@/lib/pwa-install';

function createMemoryStorage(
  initial: Record<string, string> = {},
): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  entries: Map<string, string>;
} {
  const entries = new Map<string, string>(Object.entries(initial));
  return {
    entries,
    getItem(key: string): string | null {
      return entries.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      entries.set(key, value);
    },
  };
}

describe('src/lib/pwa-install.ts', () => {
  it('validates BeforeInstallPromptEvent runtime shape without unsafe casts', () => {
    const plainEvent = new Event('beforeinstallprompt');
    expect(isBeforeInstallPromptEvent(plainEvent)).toBe(false);

    const promptEvent = Object.assign(new Event('beforeinstallprompt'), {
      platforms: ['web'],
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    });
    expect(isBeforeInstallPromptEvent(promptEvent)).toBe(true);
  });

  it('detects iOS and iPadOS Safari while excluding standalone mode and other browsers', () => {
    const iphoneSafariUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
    const ipadDesktopSafariUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
    const iosChromeUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1';
    const androidChromeUa =
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

    expect(
      isIosSafariEnvironment({
        userAgent: iphoneSafariUa,
        maxTouchPoints: 5,
        isStandalone: false,
      }),
    ).toBe(true);

    expect(
      isIosSafariEnvironment({
        userAgent: ipadDesktopSafariUa,
        maxTouchPoints: 5,
        isStandalone: false,
      }),
    ).toBe(true);

    expect(
      isIosSafariEnvironment({
        userAgent: ipadDesktopSafariUa,
        maxTouchPoints: 0,
        isStandalone: false,
      }),
    ).toBe(false);

    expect(
      isIosSafariEnvironment({
        userAgent: iphoneSafariUa,
        maxTouchPoints: 5,
        isStandalone: true,
      }),
    ).toBe(false);

    expect(
      isIosSafariEnvironment({
        userAgent: iosChromeUa,
        maxTouchPoints: 5,
        isStandalone: false,
      }),
    ).toBe(false);

    expect(
      isIosSafariEnvironment({
        userAgent: androidChromeUa,
        maxTouchPoints: 5,
        isStandalone: false,
      }),
    ).toBe(false);
  });

  it('tracks dismissal cooldown cleanly and tolerates corrupt or throwing storage', () => {
    const now = 1_764_355_200_000;
    const storage = createMemoryStorage();

    expect(isInstallPromptDismissed(storage, now)).toBe(false);

    persistInstallPromptDismissed(storage, now);
    expect(storage.entries.get(INSTALL_DISMISS_STORAGE_KEY)).toBe(String(now));
    expect(isInstallPromptDismissed(storage, now + 1000)).toBe(true);
    expect(
      isInstallPromptDismissed(storage, now + INSTALL_DISMISS_COOLDOWN_MS - 1),
    ).toBe(true);
    expect(
      isInstallPromptDismissed(storage, now + INSTALL_DISMISS_COOLDOWN_MS),
    ).toBe(false);

    const corruptStorage = createMemoryStorage({
      [INSTALL_DISMISS_STORAGE_KEY]: 'not-a-timestamp',
    });
    expect(isInstallPromptDismissed(corruptStorage, now)).toBe(false);

    const throwingStorage = {
      getItem(): string | null {
        throw new Error('Blocked');
      },
      setItem(): void {
        throw new Error('Quota exceeded');
      },
    };
    expect(isInstallPromptDismissed(throwingStorage, now)).toBe(false);
    expect(() => persistInstallPromptDismissed(throwingStorage, now)).not.toThrow();
  });
});

describe('src/app/manifest.ts', () => {
  it('declares 192x192 and 512x512 any and maskable PNG icons that exist in public/', () => {
    const webManifest = manifest();
    const icons = webManifest.icons ?? [];

    expect(webManifest.id).toBe('/');
    expect(webManifest.scope).toBe('/');
    expect(webManifest.display).toBe('standalone');

    const expectedIcons = [
      { src: '/icons/icon-192.png', sizes: '192x192', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', purpose: 'any' },
      { src: '/icons/icon-maskable-192.png', sizes: '192x192', purpose: 'maskable' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', purpose: 'maskable' },
    ];

    for (const expected of expectedIcons) {
      expect(icons).toContainEqual({
        ...expected,
        type: 'image/png',
      });
      const filePath = join(process.cwd(), 'public', expected.src);
      expect(existsSync(filePath)).toBe(true);
    }
  });
});
