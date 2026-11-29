/**
 * @fileoverview Session, token acquisition, corrupted-journal quarantine, and
 * cross-tab event helpers extracted from `DriveSyncManager`.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import { clearAllNoteDrafts } from '@/lib/drafts';
import { bindWindowNetworkListeners } from '@/lib/drive/cross-tab';
import type { CrossTabEvent } from '@/lib/drive/cross-tab';
import { findDriveJournalFiles } from '@/lib/drive/drive-api';
import {
  detectLocalAccountConflict,
  fetchDriveSessionStatus,
  requestDriveAccessToken,
} from '@/lib/drive/drive-auth-client';
import { DriveUnauthorizedError } from '@/lib/drive/drive-http';
import { quarantineCorruptedJournal } from '@/lib/drive/drive-media-api';
import type { DriveSyncStatus, SyncStateSnapshot } from '@/lib/drive/journal-types';

/** Cached short-lived Google Drive OAuth access token. */
export interface CachedDriveToken {
  accessToken: string;
  expiresAt: number;
  email: string;
}

/** Resolves the initial Drive sync status when session check succeeds. */
export function resolveSessionStatus(connected: boolean, offline: boolean): DriveSyncStatus {
  if (!connected) {
    return 'local';
  }
  return offline ? 'offline' : 'synced';
}

/** Refreshes server session state and returns the next `SyncStateSnapshot` patch. */
export async function refreshDriveSessionPatch(
  db: LocalJournalDb,
  fetchImpl: typeof fetch,
  offline: boolean,
): Promise<{ patch: Partial<SyncStateSnapshot>; shouldSync: boolean } | null> {
  const data = await fetchDriveSessionStatus(fetchImpl);
  if (data === null) {
    return null;
  }
  const meta = await db.getSyncMeta().catch(() => null);
  await db
    .updateSyncMeta({ lastKnownConfigured: data.configured, lastKnownConnected: data.connected })
    .catch(() => undefined);

  if (data.connected && data.email !== null && data.sub !== null && meta !== null) {
    const conflict = await detectLocalAccountConflict(
      db,
      meta.lastAccountSub,
      meta.lastAccountEmail,
      data.sub,
      data.email,
    );
    if (conflict !== null) {
      return {
        patch: {
          configured: true,
          connected: true,
          email: data.email,
          sub: data.sub,
          status: 'account-conflict',
          errorMessage: null,
          accountConflict: conflict,
        },
        shouldSync: false,
      };
    }
    await db
      .updateSyncMeta({ lastAccountSub: data.sub, lastAccountEmail: data.email })
      .catch(() => undefined);
  }

  return {
    patch: {
      configured: data.configured,
      connected: data.connected,
      email: data.email,
      sub: data.sub,
      accountConflict: null,
      status: resolveSessionStatus(data.connected, offline),
      errorMessage: null,
    },
    shouldSync: data.connected && !offline,
  };
}

/** Requests or reuses a cached Drive access token, updating snapshot on 401/reauth. */
export async function acquireDriveToken(
  db: LocalJournalDb,
  fetchImpl: typeof fetch,
  currentToken: CachedDriveToken | null,
  fallbackEmail: string,
  forceRefresh: boolean,
  signal?: AbortSignal,
): Promise<{ token: CachedDriveToken; authFailurePatch: null } | { token: null; authFailurePatch: Partial<SyncStateSnapshot> }> {
  if (!forceRefresh && currentToken !== null && currentToken.expiresAt - Date.now() > 60_000) {
    return { token: currentToken, authFailurePatch: null };
  }
  const result = await requestDriveAccessToken(fetchImpl, forceRefresh, fallbackEmail, signal);
  if (result.kind !== 'ok') {
    if (result.kind === 'reauth-required') {
      await db.updateSyncMeta({ lastKnownConnected: false }).catch(() => undefined);
      return {
        token: null,
        authFailurePatch: {
          connected: false,
          status: 'reauth-required',
          errorMessage: 'Google Drive session expired. Please reconnect.',
        },
      };
    }
    return {
      token: null,
      authFailurePatch: {
        connected: false,
        email: null,
        sub: null,
        status: 'local',
        errorMessage: null,
      },
    };
  }
  return {
    token: { accessToken: result.accessToken, expiresAt: result.expiresAt, email: result.email },
    authFailurePatch: null,
  };
}

/** Discovers and quarantines all corrupted `journal.json` files in `appDataFolder`. */
export async function quarantineAllJournalFiles(
  accessToken: string,
  knownFileId: string | null,
  fetchImpl: typeof fetch,
): Promise<void> {
  const discovered = await findDriveJournalFiles(accessToken, fetchImpl);
  const targets = new Set<string>();
  if (discovered.primaryFileId !== null) {
    targets.add(discovered.primaryFileId);
  }
  for (const dupId of discovered.duplicateFileIds) {
    targets.add(dupId);
  }
  if (knownFileId !== null) {
    targets.add(knownFileId);
  }
  for (const fileId of targets) {
    await quarantineCorruptedJournal(accessToken, fileId, fetchImpl);
  }
}

/** Executes `task` with an access token, retrying once on `DriveUnauthorizedError`. */
export async function withRefreshedDriveToken<T>(
  getToken: (forceRefresh: boolean) => Promise<string>,
  task: (token: string) => Promise<T>,
): Promise<T> {
  try {
    return await task(await getToken(false));
  } catch (error: unknown) {
    if (error instanceof DriveUnauthorizedError) {
      return task(await getToken(true));
    }
    throw error;
  }
}

/** Applies a cross-tab `BroadcastChannel` event and returns active avatar keys if changed. */
export function applyCrossTabEvent(
  event: CrossTabEvent,
  onDisconnect: () => void,
  updateSnapshot: (patch: Partial<SyncStateSnapshot>) => void,
): ReadonlySet<string> | undefined {
  if (event.type === 'drive-disconnected') {
    onDisconnect();
    if (event.wipedLocal) {
      clearAllNoteDrafts();
    }
    updateSnapshot({
      connected: false,
      email: null,
      sub: null,
      status: 'local',
      accountConflict: null,
      errorMessage: null,
      ...(event.wipedLocal ? { hasPendingChanges: false } : {}),
    });
    return event.wipedLocal ? new Set() : undefined;
  }
  if (event.type === 'sync-completed') {
    updateSnapshot({
      lastSyncedAt: event.lastSyncedAt,
      hasPendingChanges: event.stillDirty,
    });
    return event.remoteDataArrived ? new Set(event.activeAvatarKeys) : undefined;
  }
  return undefined;
}

/** Reports whether the browser is currently offline. */
export function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** Binds online, offline, and focus-throttled sync callbacks for `DriveSyncManager`. */
export function bindDriveSyncNetworkListeners(hooks: {
  isSessionChecked: () => boolean;
  isConnected: () => boolean;
  refreshSession: () => void;
  syncNow: () => void;
  markOffline: () => void;
  focusCooldownMs: number;
}): void {
  let lastFocusSyncMs = 0;
  bindWindowNetworkListeners({
    onOnline: () => {
      if (!hooks.isSessionChecked()) {
        hooks.refreshSession();
      } else if (hooks.isConnected()) {
        hooks.syncNow();
      }
    },
    onOffline: () => {
      if (hooks.isConnected()) {
        hooks.markOffline();
      }
    },
    onFocus: () => {
      const now = Date.now();
      if (!hooks.isSessionChecked() && !isNavigatorOffline()) {
        hooks.refreshSession();
      } else if (
        hooks.isConnected() &&
        !isNavigatorOffline() &&
        now - lastFocusSyncMs > hooks.focusCooldownMs
      ) {
        lastFocusSyncMs = now;
        hooks.syncNow();
      }
    },
  });
}
