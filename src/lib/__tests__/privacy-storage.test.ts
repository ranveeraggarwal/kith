/**
 * @fileoverview Unit tests for privacy mode sessionStorage persistence helpers.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  createPrivacyModeStore,
  getSafeSessionStorage,
  persistPrivacyMode,
  PRIVACY_MODE_STORAGE_KEY,
  readPrivacyMode,
} from '@/lib/privacy-storage';
import type { StorageReader, StorageWriter } from '@/lib/pwa-install';

function createMemoryStorage(
  initial: Record<string, string> = {},
): StorageReader & StorageWriter {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

describe('privacy-storage helpers', () => {
  it('defaults to false when storage is null, empty, non-true, or throws', () => {
    expect(readPrivacyMode(null)).toBe(false);
    expect(readPrivacyMode(createMemoryStorage())).toBe(false);
    expect(
      readPrivacyMode(
        createMemoryStorage({ [PRIVACY_MODE_STORAGE_KEY]: 'false' }),
      ),
    ).toBe(false);
    expect(
      readPrivacyMode(
        createMemoryStorage({ [PRIVACY_MODE_STORAGE_KEY]: '1' }),
      ),
    ).toBe(false);
    expect(
      readPrivacyMode({
        getItem: () => {
          throw new Error('SecurityError');
        },
      }),
    ).toBe(false);
  });

  it('persists and reads enabled and disabled states safely', () => {
    const storage = createMemoryStorage();

    expect(persistPrivacyMode(true, storage)).toBe(true);
    expect(storage.getItem(PRIVACY_MODE_STORAGE_KEY)).toBe('true');
    expect(readPrivacyMode(storage)).toBe(true);

    expect(persistPrivacyMode(false, storage)).toBe(true);
    expect(storage.getItem(PRIVACY_MODE_STORAGE_KEY)).toBe('false');
    expect(readPrivacyMode(storage)).toBe(false);
  });

  it('returns false without throwing on null storage or storage write errors', () => {
    expect(persistPrivacyMode(true, null)).toBe(false);
    expect(
      persistPrivacyMode(true, {
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      }),
    ).toBe(false);
  });

  it('returns null from getSafeSessionStorage when accessing sessionStorage throws', () => {
    const throwingWindow = {} as Window;
    Object.defineProperty(throwingWindow, 'sessionStorage', {
      get: () => {
        throw new Error('SecurityError');
      },
    });
    expect(getSafeSessionStorage(throwingWindow)).toBeNull();
  });

  it('keeps toggling functional in memory when getItem returns null and setItem throws QuotaExceededError', () => {
    const quotaThrowingStorage: StorageReader & StorageWriter = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const store = createPrivacyModeStore(() => quotaThrowingStorage);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    expect(store.getSnapshot()).toBe(false);

    store.setPrivacyMode(true);
    expect(store.getSnapshot()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    store.togglePrivacyMode();
    expect(store.getSnapshot()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    store.togglePrivacyMode();
    expect(store.getSnapshot()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
    store.setPrivacyMode(false);
    expect(store.getSnapshot()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('hydrates initial state from sessionStorage before any explicit toggle', () => {
    const storage = createMemoryStorage({ [PRIVACY_MODE_STORAGE_KEY]: 'true' });
    const store = createPrivacyModeStore(() => storage);

    expect(store.getSnapshot()).toBe(true);

    store.togglePrivacyMode();
    expect(store.getSnapshot()).toBe(false);
    expect(storage.getItem(PRIVACY_MODE_STORAGE_KEY)).toBe('false');
  });
});
