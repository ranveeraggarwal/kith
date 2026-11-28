/**
 * @fileoverview Cross-tab coordination primitives using Web Locks
 * (`navigator.locks`) to serialize Google Drive sync cycles across tabs and
 * `BroadcastChannel` to synchronize local mutations and disconnects instantly.
 */

const DRIVE_SYNC_LOCK_NAME = 'kith-drive-sync-lock';
const BROADCAST_CHANNEL_NAME = 'kith-sync-events';

/** Cross-tab synchronization message broadcast between open Kith tabs. */
export type CrossTabEvent =
  | { type: 'journal-changed' }
  | { type: 'drive-disconnected' }
  | { type: 'sync-completed'; lastSyncedAt: string };

/** Runs `task` inside a browser-wide exclusive Web Lock when `navigator.locks` exists. */
export async function withDriveSyncLock<T>(task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks !== undefined) {
    return navigator.locks.request(DRIVE_SYNC_LOCK_NAME, () => task());
  }
  return task();
}

/** Lightweight wrapper around `BroadcastChannel` with graceful no-op fallback. */
export class KithSyncBroadcaster {
  private readonly channel: BroadcastChannel | null;

  constructor(onEvent: (event: CrossTabEvent) => void) {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      this.channel.onmessage = (message: MessageEvent<unknown>) => {
        const data = message.data;
        if (typeof data === 'object' && data !== null && 'type' in data) {
          const typed = data as CrossTabEvent;
          if (
            typed.type === 'journal-changed' ||
            typed.type === 'drive-disconnected' ||
            typed.type === 'sync-completed'
          ) {
            onEvent(typed);
          }
        }
      };
    } else {
      this.channel = null;
    }
  }

  /** Broadcasts an event to all other open Kith tabs. */
  post(event: CrossTabEvent): void {
    try {
      this.channel?.postMessage(event);
    } catch {
      // Ignore closed channel errors during tab teardown.
    }
  }

  /** Closes the underlying `BroadcastChannel` (useful for tests/cleanup). */
  close(): void {
    try {
      this.channel?.close();
    } catch {
      // Ignore close errors.
    }
  }
}

/** Attaches online, offline, and throttled window focus callbacks in browser runtimes. */
export function bindWindowNetworkListeners(callbacks: {
  onOnline: () => void;
  onOffline: () => void;
  onFocus: () => void;
}): void {
  if (typeof window === 'undefined') {
    return;
  }
  window.addEventListener('online', callbacks.onOnline);
  window.addEventListener('offline', callbacks.onOffline);
  window.addEventListener('focus', callbacks.onFocus);
}
