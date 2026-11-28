/**
 * @fileoverview Cross-tab BroadcastChannel bridge for propagating Kith E2EE
 * vault lock and sign-out events across all open browser tabs.
 */

const VAULT_BROADCAST_CHANNEL = 'kith:vault-events';

/** Event payload broadcast between tabs when a vault locks or signs out. */
export type VaultBroadcastMessage =
  | { type: 'locked'; userId: string | null }
  | { type: 'signed-out' };

/** Narrow handle for posting cross-tab vault lock/sign-out events. */
export interface VaultEventBroadcaster {
  post(message: VaultBroadcastMessage): void;
}

function isVaultBroadcastMessage(value: unknown): value is VaultBroadcastMessage {
  if (typeof value !== 'object' || value === null || !('type' in value)) {
    return false;
  }
  if (value.type === 'signed-out') {
    return true;
  }
  if (value.type === 'locked' && 'userId' in value) {
    return value.userId === null || typeof value.userId === 'string';
  }
  return false;
}

/**
 * Opens a `BroadcastChannel` for cross-tab vault events if supported by the
 * current runtime, returning `null` in SSR or restricted browser contexts.
 */
export function createVaultEventBroadcaster(
  onMessage: (message: VaultBroadcastMessage) => void,
): VaultEventBroadcaster | null {
  if (typeof BroadcastChannel === 'undefined') {
    return null;
  }
  try {
    const channel = new BroadcastChannel(VAULT_BROADCAST_CHANNEL);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (isVaultBroadcastMessage(event.data)) {
        onMessage(event.data);
      }
    };
    return {
      post(message: VaultBroadcastMessage): void {
        try {
          channel.postMessage(message);
        } catch {
          // Ignore BroadcastChannel postMessage failures in restricted contexts.
        }
      },
    };
  } catch {
    return null;
  }
}
