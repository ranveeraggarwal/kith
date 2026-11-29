/**
 * @fileoverview Unit tests for first-time user welcome modal visibility and
 * localStorage dismissal persistence helpers.
 */

import { describe, expect, it } from 'vitest';

import type { StorageReader, StorageWriter } from '@/lib/pwa-install';
import {
  isWelcomeDismissed,
  persistWelcomeDismissed,
  shouldShowWelcomeModal,
  WELCOME_DISMISSED_STORAGE_KEY,
} from '@/lib/welcome-modal';

function createMemoryStorage(initial: Record<string, string> = {}): StorageReader & StorageWriter {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

describe('welcome-modal helpers', () => {
  it('treats missing, null, or throwing storage as not dismissed', () => {
    expect(isWelcomeDismissed(null)).toBe(false);
    expect(isWelcomeDismissed(createMemoryStorage())).toBe(false);
    expect(isWelcomeDismissed(createMemoryStorage({ [WELCOME_DISMISSED_STORAGE_KEY]: 'false' }))).toBe(
      false,
    );
    expect(
      isWelcomeDismissed({
        getItem: () => {
          throw new Error('SecurityError');
        },
      }),
    ).toBe(false);
  });

  it('reads and persists dismissal state safely', () => {
    const storage = createMemoryStorage();
    persistWelcomeDismissed(storage);
    expect(isWelcomeDismissed(storage)).toBe(true);

    expect(() => persistWelcomeDismissed(null)).not.toThrow();
    expect(() =>
      persistWelcomeDismissed({
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      }),
    ).not.toThrow();
  });

  it('shows the welcome modal only for fresh local users with an empty journal', () => {
    const base = {
      isLoading: false,
      loadError: null,
      friendCount: 0,
      noteCount: 0,
      isDriveConnected: false,
      hasAccountConflict: false,
      isDismissed: false,
    };

    expect(shouldShowWelcomeModal(base)).toBe(true);
    expect(shouldShowWelcomeModal({ ...base, isLoading: true })).toBe(false);
    expect(shouldShowWelcomeModal({ ...base, loadError: 'Failed' })).toBe(false);
    expect(shouldShowWelcomeModal({ ...base, friendCount: 1 })).toBe(false);
    expect(shouldShowWelcomeModal({ ...base, noteCount: 1 })).toBe(false);
    expect(shouldShowWelcomeModal({ ...base, isDriveConnected: true })).toBe(false);
    expect(shouldShowWelcomeModal({ ...base, hasAccountConflict: true })).toBe(false);
    expect(shouldShowWelcomeModal({ ...base, isDismissed: true })).toBe(false);
  });
});
