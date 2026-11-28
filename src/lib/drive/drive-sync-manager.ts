/**
 * @fileoverview Background and on-demand Google Drive (`drive.file`) sync
 * coordinator bridging `LocalJournalDb` (IndexedDB), `/api/auth/google/*`,
 * and `runDriveSyncCycle` with debounced push, offline handling, and React updates.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import { DriveUnauthorizedError } from '@/lib/drive/drive-http';
import { runDriveSyncCycle } from '@/lib/drive/drive-sync-cycle';
import type { SyncStateSnapshot } from '@/lib/drive/journal-types';

const SYNC_DEBOUNCE_MS = 1500;
const FOCUS_SYNC_COOLDOWN_MS = 15_000;

interface TokenState {
  accessToken: string;
  expiresAt: number;
  email: string;
}

type SyncListener = () => void;
type RemoteChangeListener = () => void;

const INITIAL_SYNC_STATE: SyncStateSnapshot = {
  configured: false,
  connected: false,
  email: null,
  status: 'local',
  lastSyncedAt: null,
  errorMessage: null,
  hasPendingChanges: false,
};

function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** Manages Google Drive connection state, token refresh, and conflict-free journal sync. */
export class DriveSyncManager {
  private readonly db: LocalJournalDb;
  private readonly fetchImpl: typeof fetch;
  private snapshot: SyncStateSnapshot = { ...INITIAL_SYNC_STATE };
  private token: TokenState | null = null;
  private initialized = false;
  private isSyncing = false;
  private resyncRequested = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFocusSyncMs = 0;
  private readonly listeners = new Set<SyncListener>();
  private readonly remoteListeners = new Set<RemoteChangeListener>();

  constructor(db: LocalJournalDb, fetchImpl: typeof fetch = (...args) => fetch(...args)) {
    this.db = db;
    this.fetchImpl = fetchImpl;
  }

  /** Subscribes to `SyncStateSnapshot` updates (`useSyncExternalStore` compatible). */
  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Subscribes to remote Drive updates merged into IndexedDB so views refresh. */
  onRemoteDataUpdated(listener: RemoteChangeListener): () => void {
    this.remoteListeners.add(listener);
    return () => {
      this.remoteListeners.delete(listener);
    };
  }

  /** Returns the current immutable Drive sync snapshot. */
  getSnapshot(): SyncStateSnapshot {
    return this.snapshot;
  }

  /** Checks server Google OAuth session status, binds online/focus hooks, and runs initial sync. */
  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    const meta = await this.db.getSyncMeta();
    this.updateSnapshot({
      lastSyncedAt: meta.lastSyncedAt,
      hasPendingChanges: meta.dirty,
    });
    this.attachWindowListeners();

    try {
      const response = await this.fetchImpl('/api/auth/google/session', { cache: 'no-store' });
      if (!response.ok) {
        return;
      }
      const data = (await response.json()) as {
        configured?: boolean;
        connected?: boolean;
        email?: string | null;
      };
      const configured = data.configured === true;
      const connected = configured && data.connected === true;
      const email = typeof data.email === 'string' ? data.email : null;
      this.updateSnapshot({
        configured,
        connected,
        email,
        status: connected ? (isNavigatorOffline() ? 'offline' : 'synced') : 'local',
        errorMessage: null,
      });
      if (connected && !isNavigatorOffline()) {
        await this.syncNow();
      }
    } catch {
      if (isNavigatorOffline()) {
        this.updateSnapshot({ status: 'offline' });
      }
    }
  }

  /** Schedules a debounced Drive sync after a local mutation. */
  scheduleSync(): void {
    this.updateSnapshot({ hasPendingChanges: true });
    if (!this.snapshot.connected) {
      return;
    }
    if (isNavigatorOffline()) {
      this.updateSnapshot({ status: 'offline' });
      return;
    }
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, SYNC_DEBOUNCE_MS);
  }

  /** Executes an immediate bidirectional merge sync with `Kith Journal/` on Google Drive. */
  async syncNow(): Promise<void> {
    if (!this.snapshot.connected) {
      return;
    }
    if (isNavigatorOffline()) {
      this.updateSnapshot({ status: 'offline', errorMessage: null });
      return;
    }
    if (this.isSyncing) {
      this.resyncRequested = true;
      return;
    }

    this.isSyncing = true;
    this.resyncRequested = false;
    this.updateSnapshot({ status: 'syncing', errorMessage: null });

    try {
      const accessToken = await this.acquireAccessToken(false);
      await this.executeAndNotify(accessToken);
    } catch (error: unknown) {
      if (error instanceof DriveUnauthorizedError) {
        try {
          const freshToken = await this.acquireAccessToken(true);
          await this.executeAndNotify(freshToken);
        } catch (retryError: unknown) {
          this.handleSyncError(retryError);
        }
      } else {
        this.handleSyncError(error);
      }
    } finally {
      this.isSyncing = false;
      if (this.resyncRequested && this.snapshot.connected && !isNavigatorOffline()) {
        this.resyncRequested = false;
        void this.syncNow();
      }
    }
  }

  /** Disconnects Google Drive sync while keeping the user's local IndexedDB journal intact. */
  async disconnectDrive(): Promise<void> {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.token = null;
    try {
      await this.fetchImpl('/api/auth/google/disconnect', { method: 'POST' });
    } catch {
      // Clear local connected state even if network disconnect fails.
    }
    await this.db.updateSyncMeta({
      folderId: null,
      avatarsFolderId: null,
      journalFileId: null,
    });
    this.updateSnapshot({
      connected: false,
      email: null,
      status: 'local',
      errorMessage: null,
    });
  }

  private async executeAndNotify(accessToken: string): Promise<void> {
    const { syncedAt, remoteDataArrived } = await runDriveSyncCycle(
      this.db,
      accessToken,
      this.fetchImpl,
    );
    this.updateSnapshot({
      status: 'synced',
      lastSyncedAt: syncedAt,
      hasPendingChanges: false,
      errorMessage: null,
    });
    if (remoteDataArrived) {
      for (const listener of this.remoteListeners) {
        listener();
      }
    }
  }

  private async acquireAccessToken(forceRefresh: boolean): Promise<string> {
    if (!forceRefresh && this.token !== null && this.token.expiresAt - Date.now() > 60_000) {
      return this.token.accessToken;
    }
    const response = await this.fetchImpl('/api/auth/google/token', { cache: 'no-store' });
    const data = (await response.json().catch(() => null)) as
      | { accessToken?: string; expiresAt?: number; email?: string; error?: string }
      | null;
    if (response.status === 401) {
      this.token = null;
      if (data?.error === 'reauth_required') {
        this.updateSnapshot({
          connected: false,
          status: 'reauth-required',
          errorMessage: 'Google Drive session expired. Please reconnect.',
        });
      } else {
        this.updateSnapshot({ connected: false, email: null, status: 'local', errorMessage: null });
      }
      throw new Error('Google Drive authorization required.');
    }
    if (!response.ok || typeof data?.accessToken !== 'string' || typeof data.expiresAt !== 'number') {
      throw new Error('Could not obtain Google Drive access token.');
    }
    this.token = {
      accessToken: data.accessToken,
      expiresAt: data.expiresAt,
      email: data.email ?? this.snapshot.email ?? '',
    };
    return this.token.accessToken;
  }

  private handleSyncError(error: unknown): void {
    if (this.snapshot.status === 'reauth-required' || !this.snapshot.connected) {
      return;
    }
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : 'Could not sync with Google Drive.';
    this.updateSnapshot({
      status: isNavigatorOffline() ? 'offline' : 'error',
      errorMessage: message,
    });
  }

  private attachWindowListeners(): void {
    if (typeof window === 'undefined') {
      return;
    }
    window.addEventListener('online', () => {
      if (this.snapshot.connected) {
        void this.syncNow();
      }
    });
    window.addEventListener('offline', () => {
      if (this.snapshot.connected) {
        this.updateSnapshot({ status: 'offline' });
      }
    });
    window.addEventListener('focus', () => {
      const now = Date.now();
      if (
        this.snapshot.connected &&
        !isNavigatorOffline() &&
        now - this.lastFocusSyncMs > FOCUS_SYNC_COOLDOWN_MS
      ) {
        this.lastFocusSyncMs = now;
        void this.syncNow();
      }
    });
  }

  private updateSnapshot(patch: Partial<SyncStateSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }
}
