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
  | { type: 'drive-disconnected'; wipedLocal: boolean }
  | {
      type: 'sync-completed';
      lastSyncedAt: string;
      stillDirty: boolean;
      remoteDataArrived: boolean;
      activeAvatarKeys: string[];
    };

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isCrossTabEvent(value: unknown): value is CrossTabEvent {
  if (typeof value !== 'object' || value === null || !('type' in value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (obj.type === 'journal-changed') {
    return true;
  }
  if (obj.type === 'drive-disconnected') {
    return typeof obj.wipedLocal === 'boolean';
  }
  if (obj.type === 'sync-completed') {
    return (
      typeof obj.lastSyncedAt === 'string' &&
      typeof obj.stillDirty === 'boolean' &&
      typeof obj.remoteDataArrived === 'boolean' &&
      isStringArray(obj.activeAvatarKeys)
    );
  }
  return false;
}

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
        if (isCrossTabEvent(message.data)) {
          onEvent(message.data);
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
