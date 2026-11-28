/**
 * @fileoverview Client-side HTTP helpers for Kith's `/api/auth/google/*`
 * session, token-minting, and disconnect endpoints plus Drive error mapping.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import { StorageUnavailableError } from '@/lib/data/local-journal-idb';
import { clearAllNoteDrafts } from '@/lib/drafts';
import {
  DriveInsufficientScopeError,
  DriveQuotaExceededError,
} from '@/lib/drive/drive-http';
import {
  JournalCorruptedError,
  SchemaVersionTooNewError,
} from '@/lib/drive/journal-types';
import type { AccountConflictInfo, SyncStateSnapshot } from '@/lib/drive/journal-types';

const AUTH_REQUEST_TIMEOUT_MS = 15_000;

/** Parsed response from `GET /api/auth/google/session`. */
export interface DriveSessionResponse {
  configured: boolean;
  connected: boolean;
  email: string | null;
  sub: string | null;
}

/** Parsed token payload from `POST /api/auth/google/token`. */
export interface DriveAccessTokenResult {
  kind: 'ok';
  accessToken: string;
  expiresAt: number;
  email: string;
}

/** Auth-rejection outcome from `POST /api/auth/google/token`. */
export interface DriveAccessTokenAuthError {
  kind: 'reauth-required' | 'not-connected';
}

/** Fetches the server's Google OAuth configuration and connection status. */
export async function fetchDriveSessionStatus(
  fetchImpl: typeof fetch,
): Promise<DriveSessionResponse | null> {
  const response = await fetchImpl('/api/auth/google/session', {
    cache: 'no-store',
    signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    return null;
  }
  const data = (await response.json()) as {
    configured?: boolean;
    connected?: boolean;
    email?: string | null;
    sub?: string | null;
  };
  const configured = data.configured === true;
  const connected = configured && data.connected === true;
  return {
    configured,
    connected,
    email: typeof data.email === 'string' ? data.email : null,
    sub: typeof data.sub === 'string' ? data.sub : null,
  };
}

/** Requests a short-lived Google Drive access token over same-origin `POST`. */
export async function requestDriveAccessToken(
  fetchImpl: typeof fetch,
  forceRefresh: boolean,
  fallbackEmail: string,
  signal?: AbortSignal,
): Promise<DriveAccessTokenResult | DriveAccessTokenAuthError> {
  const response = await fetchImpl('/api/auth/google/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ forceRefresh }),
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
  });
  const data = (await response.json().catch(() => null)) as
    | { accessToken?: string; expiresAt?: number; email?: string; error?: string }
    | null;
  if (response.status === 401) {
    return {
      kind: data?.error === 'reauth_required' ? 'reauth-required' : 'not-connected',
    };
  }
  if (!response.ok || typeof data?.accessToken !== 'string' || typeof data.expiresAt !== 'number') {
    throw new Error('Could not obtain Google Drive access token.');
  }
  return {
    kind: 'ok',
    accessToken: data.accessToken,
    expiresAt: data.expiresAt,
    email: data.email ?? fallbackEmail,
  };
}

/** Best-effort posts disconnect to clear the server's HTTP-only Google session cookie. */
export async function postDriveDisconnect(fetchImpl: typeof fetch): Promise<void> {
  try {
    await fetchImpl('/api/auth/google/disconnect', {
      method: 'POST',
      signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
    });
  } catch {
    // Clear local connected state even if network disconnect fails.
  }
}

/** Maps a sync error into a `SyncStateSnapshot` patch and whether transient retry applies. */
export function classifySyncError(
  error: unknown,
  isOffline: boolean,
): { patch: Partial<SyncStateSnapshot>; shouldScheduleRetry: boolean } {
  if (error instanceof DriveInsufficientScopeError) {
    return {
      patch: { connected: false, status: 'reauth-required', errorMessage: error.message },
      shouldScheduleRetry: false,
    };
  }
  if (error instanceof JournalCorruptedError) {
    return {
      patch: { status: 'corrupted', errorMessage: error.message },
      shouldScheduleRetry: false,
    };
  }
  if (error instanceof SchemaVersionTooNewError || error instanceof DriveQuotaExceededError) {
    return {
      patch: { status: 'error', errorMessage: error.message },
      shouldScheduleRetry: false,
    };
  }
  if (error instanceof StorageUnavailableError) {
    return {
      patch: { status: 'error', storageWarning: error.message, errorMessage: error.message },
      shouldScheduleRetry: false,
    };
  }
  const message =
    error instanceof Error && error.message.trim().length > 0
      ? error.message
      : 'Could not sync with Google Drive.';
  return {
    patch: { status: isOffline ? 'offline' : 'error', errorMessage: message },
    shouldScheduleRetry: !isOffline,
  };
}

/** Checks whether connecting `(newSub, newEmail)` would silently merge existing local data. */
export async function detectLocalAccountConflict(
  db: LocalJournalDb,
  previousSub: string | null,
  previousEmail: string | null,
  newSub: string,
  newEmail: string,
): Promise<AccountConflictInfo | null> {
  if (previousSub === newSub) {
    return null;
  }
  const localSnapshot = await db.readSnapshot();
  if (localSnapshot.friends.length === 0 && localSnapshot.notes.length === 0) {
    return null;
  }
  return {
    newEmail,
    newSub,
    previousEmail,
    localFriendCount: localSnapshot.friends.length,
    localNoteCount: localSnapshot.notes.length,
  };
}

/** Applies the user's merge or replace-local choice after an account switch or first connect. */
export async function applyAccountConflictStrategy(
  db: LocalJournalDb,
  conflict: AccountConflictInfo,
  strategy: 'merge' | 'replace-local',
): Promise<void> {
  if (strategy === 'replace-local') {
    await db.clearAllJournalData();
    clearAllNoteDrafts();
  } else {
    await db.resetAvatarDriveLinks();
  }
  await db.updateSyncMeta({
    folderId: null,
    avatarsFolderId: null,
    journalFileId: null,
    lastSyncedAt: null,
    lastSyncedLocalAt: null,
    lastAccountSub: conflict.newSub,
    lastAccountEmail: conflict.newEmail,
    lastKnownConfigured: true,
    lastKnownConnected: true,
    missingAvatarDriveIds: [],
  });
}

/** Clears local sync metadata (and optionally all journal data + drafts) on Drive disconnect. */
export async function applyLocalDisconnectCleanup(
  db: LocalJournalDb,
  wipeLocal: boolean,
): Promise<void> {
  if (wipeLocal) {
    await db.clearAllJournalData();
    clearAllNoteDrafts();
  } else {
    await db.updateSyncMeta({
      folderId: null,
      avatarsFolderId: null,
      journalFileId: null,
      lastKnownConnected: false,
    });
  }
}
