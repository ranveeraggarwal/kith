/**
 * @fileoverview Pure sessionStorage persistence helpers for Kith's display-only
 * privacy mode toggle, with safe fallbacks for restricted browser contexts.
 */

import type { StorageReader, StorageWriter } from '@/lib/pwa-install';

/** Session storage key storing whether display-layer privacy mode is active. */
export const PRIVACY_MODE_STORAGE_KEY = 'kith:privacy-mode';

/**
 * Safely returns `window.sessionStorage` or `null` when storage access throws
 * `SecurityError` in sandboxed or private-browsing contexts.
 */
export function getSafeSessionStorage(win: Window): Storage | null {
  try {
    return win.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Reads the persisted privacy mode flag from session storage.
 *
 * @param storage Session storage reader, or `null` when unavailable.
 */
export function readPrivacyMode(storage: StorageReader | null): boolean {
  if (storage === null) {
    return false;
  }
  try {
    return storage.getItem(PRIVACY_MODE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * Persists the privacy mode flag to session storage, ignoring quota or
 * security errors so toggling always remains functional in memory.
 *
 * @param enabled Whether display-layer privacy mode is active.
 * @param storage Session storage writer, or `null` when unavailable.
 * @returns `true` if the value was written to storage, otherwise `false`.
 */
export function persistPrivacyMode(
  enabled: boolean,
  storage: StorageWriter | null,
): boolean {
  if (storage === null) {
    return false;
  }
  try {
    storage.setItem(PRIVACY_MODE_STORAGE_KEY, enabled ? 'true' : 'false');
    return true;
  } catch {
    // Ignore storage write errors in restricted browsing contexts.
    return false;
  }
}

/** External store backing Kith's display-layer privacy mode state. */
export interface PrivacyModeStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => boolean;
  setPrivacyMode: (enabled: boolean) => void;
  togglePrivacyMode: () => void;
}

/**
 * Creates an external store for privacy mode backed by session storage with
 * an automatic in-memory fallback when storage is unavailable or writes fail.
 *
 * @param getStorage Callback returning session storage, or `null` if unavailable.
 */
export function createPrivacyModeStore(
  getStorage: () => (StorageReader & StorageWriter) | null,
): PrivacyModeStore {
  const listeners = new Set<() => void>();
  let memoryFallback: boolean | null = null;

  function getSnapshot(): boolean {
    if (memoryFallback !== null) {
      return memoryFallback;
    }
    return readPrivacyMode(getStorage());
  }

  function setPrivacyMode(enabled: boolean): void {
    memoryFallback = enabled;
    persistPrivacyMode(enabled, getStorage());
    for (const listener of listeners) {
      listener();
    }
  }

  function togglePrivacyMode(): void {
    setPrivacyMode(!getSnapshot());
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    subscribe,
    getSnapshot,
    setPrivacyMode,
    togglePrivacyMode,
  };
}
