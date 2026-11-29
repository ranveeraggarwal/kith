/**
 * @fileoverview Pure helpers for detecting PWA install eligibility, standalone
 * display mode, iOS Safari Add-to-Home-Screen guidance, and dismissal cooldowns.
 */

/** Local storage key tracking when the user last dismissed the install toast. */
export const INSTALL_DISMISS_STORAGE_KEY = 'kith:pwa-install-dismissed-at';

/** Cooldown window (14 days) before re-showing a dismissed install prompt. */
export const INSTALL_DISMISS_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

/** Supported modes for the in-app PWA install toast. */
export type InstallPromptMode = 'native' | 'ios-safari';

/** Outcome returned by the browser's deferred install prompt dialog. */
export type BeforeInstallPromptOutcome = 'accepted' | 'dismissed';

/** Browser choice payload resolved by `BeforeInstallPromptEvent.userChoice`. */
export interface BeforeInstallPromptChoice {
  readonly outcome: BeforeInstallPromptOutcome;
  readonly platform: string;
}

/**
 * Chromium `beforeinstallprompt` event allowing an in-app install button to
 * trigger the native browser installation dialog.
 */
export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: readonly string[];
  readonly userChoice: Promise<BeforeInstallPromptChoice>;
  prompt(): Promise<void>;
}

/** Browser platform signals used to detect iOS/iPadOS Safari environments. */
export interface PlatformSignals {
  userAgent: string;
  maxTouchPoints: number;
  isStandalone: boolean;
}

/** Minimal storage contract used for dismissal cooldown persistence. */
export interface StorageReader {
  getItem(key: string): string | null;
}

/** Minimal storage contract used to persist dismissal timestamps. */
export interface StorageWriter {
  setItem(key: string, value: string): void;
}

/**
 * Safely returns `window.localStorage` or `null` when storage access throws
 * `SecurityError` in sandboxed or private-browsing contexts.
 */
export function getSafeLocalStorage(win: Window): Storage | null {
  try {
    return win.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Runtime type guard validating that a DOM `Event` implements the
 * `BeforeInstallPromptEvent` contract.
 */
export function isBeforeInstallPromptEvent(
  event: Event,
): event is BeforeInstallPromptEvent {
  if (!('prompt' in event) || !('userChoice' in event)) {
    return false;
  }
  const candidate: { prompt?: unknown; userChoice?: unknown } = event;
  return (
    typeof candidate.prompt === 'function' &&
    typeof candidate.userChoice === 'object' &&
    candidate.userChoice !== null
  );
}

/**
 * Checks whether the current browsing context is already running as an
 * installed standalone PWA (Chromium display-mode media queries or iOS Safari
 * `navigator.standalone`).
 */
export function isStandaloneDisplayMode(win: Window): boolean {
  if (typeof win.matchMedia === 'function') {
    const standaloneModes = [
      '(display-mode: standalone)',
      '(display-mode: minimal-ui)',
      '(display-mode: fullscreen)',
    ];
    for (const query of standaloneModes) {
      if (win.matchMedia(query).matches) {
        return true;
      }
    }
  }

  const nav: Navigator & { standalone?: unknown } = win.navigator;
  return nav.standalone === true;
}

/**
 * Detects iOS and iPadOS Safari browsers (where `beforeinstallprompt` is
 * unavailable and installation happens via Share → Add to Home Screen).
 */
export function isIosSafariEnvironment(signals: PlatformSignals): boolean {
  if (signals.isStandalone) {
    return false;
  }

  const ua = signals.userAgent;
  const isIosDevice =
    /iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && signals.maxTouchPoints > 1);
  if (!isIosDevice) {
    return false;
  }

  const isSafariEngine = /Safari/i.test(ua);
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
  return isSafariEngine && !isOtherIosBrowser;
}

/**
 * Returns `true` if the user dismissed the install toast within the active
 * cooldown window. Malformed or missing storage entries are treated as not
 * dismissed.
 */
export function isInstallPromptDismissed(
  storage: StorageReader | null,
  nowMs: number = Date.now(),
): boolean {
  if (storage === null) {
    return false;
  }

  try {
    const rawValue = storage.getItem(INSTALL_DISMISS_STORAGE_KEY);
    if (rawValue === null || rawValue.trim().length === 0) {
      return false;
    }
    const dismissedAtMs = Number(rawValue);
    if (!Number.isFinite(dismissedAtMs) || dismissedAtMs <= 0) {
      return false;
    }
    const elapsedMs = nowMs - dismissedAtMs;
    return elapsedMs >= 0 && elapsedMs < INSTALL_DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

/**
 * Persists the dismissal timestamp so the install toast stays quiet during the
 * cooldown period. Fails silently when storage is unavailable.
 */
export function persistInstallPromptDismissed(
  storage: StorageWriter | null,
  nowMs: number = Date.now(),
): void {
  if (storage === null) {
    return;
  }

  try {
    storage.setItem(INSTALL_DISMISS_STORAGE_KEY, String(nowMs));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}
