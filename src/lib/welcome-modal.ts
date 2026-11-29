/**
 * @fileoverview Pure helpers for first-time user welcome modal visibility and
 * localStorage dismissal persistence.
 */

import type { StorageReader, StorageWriter } from '@/lib/pwa-install';

/** Local storage key tracking whether the user has dismissed the welcome modal. */
export const WELCOME_DISMISSED_STORAGE_KEY = 'kith:welcome-dismissed';

/** Conditions evaluated to decide whether to show the first-time user modal. */
export interface WelcomeModalVisibilityInput {
  isLoading: boolean;
  loadError: string | null;
  friendCount: number;
  noteCount: number;
  isDriveConnected: boolean;
  hasAccountConflict: boolean;
  isDismissed: boolean;
}

/**
 * Reads whether the user has previously dismissed the first-time welcome modal.
 * Returns `false` when storage is unavailable or unreadable.
 */
export function isWelcomeDismissed(storage: StorageReader | null): boolean {
  if (storage === null) {
    return false;
  }

  try {
    return storage.getItem(WELCOME_DISMISSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * Persists that the user has dismissed the first-time welcome modal.
 * Fails silently when storage is unavailable or restricted.
 */
export function persistWelcomeDismissed(storage: StorageWriter | null): void {
  if (storage === null) {
    return;
  }

  try {
    storage.setItem(WELCOME_DISMISSED_STORAGE_KEY, 'true');
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

/**
 * Returns `true` only when the journal has finished loading with zero local
 * entries, Drive is not already connected, and the user has not dismissed the
 * welcome modal yet.
 */
export function shouldShowWelcomeModal(input: WelcomeModalVisibilityInput): boolean {
  if (input.isLoading || input.loadError !== null) {
    return false;
  }
  if (input.isDismissed || input.isDriveConnected || input.hasAccountConflict) {
    return false;
  }
  return input.friendCount === 0 && input.noteCount === 0;
}
