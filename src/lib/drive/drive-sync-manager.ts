/**
 * @fileoverview Background and on-demand Google Drive (`drive.appdata`) sync
 * coordinator with cross-tab Web Locks + BroadcastChannel, offline startup
 * recovery, account-switch confirmation, real 401 token refresh, and abortable
 * disconnect with optional full local wipe.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import { StorageUnavailableError } from '@/lib/data/local-journal-idb';
import {
  bindWindowNetworkListeners,
  KithSyncBroadcaster,
  withDriveSyncLock,
} from '@/lib/drive/cross-tab';
import type { CrossTabEvent } from '@/lib/drive/cross-tab';
import {
  applyAccountConflictStrategy,
  applyLocalDisconnectCleanup,
  classifySyncError,
  detectLocalAccountConflict,
  fetchDriveSessionStatus,
  postDriveDisconnect,
  requestDriveAccessToken,
} from '@/lib/drive/drive-auth-client';
import { DriveUnauthorizedError } from '@/lib/drive/drive-http';
import { quarantineCorruptedJournal } from '@/lib/drive/drive-media-api';
import { runDriveSyncCycle } from '@/lib/drive/drive-sync-cycle';
import type { SyncStateSnapshot } from '@/lib/drive/journal-types';

const SYNC_DEBOUNCE_MS = 1500;
const FOCUS_SYNC_COOLDOWN_MS = 15_000;
const RETRY_SYNC_DELAY_MS = 15_000;

interface TokenState {
  accessToken: string;
  expiresAt: number;
  email: string;
}

type SyncListener = () => void;
type RemoteChangeListener = (activeAvatarKeys?: ReadonlySet<string>) => void;

const INITIAL_SYNC_STATE: SyncStateSnapshot = {
  configured: false,
  connected: false,
  email: null,
  sub: null,
  status: 'local',
  lastSyncedAt: null,
  errorMessage: null,
  hasPendingChanges: false,
  accountConflict: null,
  storageWarning: null,
};

function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** Manages Google Drive connection state, cross-tab locks, and conflict-free journal sync. */
export class DriveSyncManager {
  private readonly db: LocalJournalDb;
  private readonly fetchImpl: typeof fetch;
  private snapshot: SyncStateSnapshot = { ...INITIAL_SYNC_STATE };
  private token: TokenState | null = null;
  private listenersAttached = false;
  private sessionChecked = false;
  private isSyncing = false;
  private resyncRequested = false;
  private connectionEpoch = 0;
  private activeAbortController: AbortController | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFocusSyncMs = 0;
  private broadcaster: KithSyncBroadcaster | null = null;
  private readonly listeners = new Set<SyncListener>();
  private readonly remoteListeners = new Set<RemoteChangeListener>();

  constructor(db: LocalJournalDb, fetchImpl: typeof fetch = (...args) => fetch(...args)) {
    this.db = db;
    this.fetchImpl = fetchImpl;
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onRemoteDataUpdated(listener: RemoteChangeListener): () => void {
    this.remoteListeners.add(listener);
    return () => {
      this.remoteListeners.delete(listener);
    };
  }

  getSnapshot(): SyncStateSnapshot {
    return this.snapshot;
  }

  async initialize(): Promise<void> {
    if (!this.listenersAttached) {
      this.listenersAttached = true;
      this.attachWindowAndTabListeners();
    }
    try {
      const meta = await this.db.getSyncMeta();
      this.updateSnapshot({
        lastSyncedAt: meta.lastSyncedAt,
        hasPendingChanges: meta.dirty,
        configured: meta.lastKnownConfigured || this.snapshot.configured,
        connected: meta.lastKnownConnected || this.snapshot.connected,
        email: meta.lastAccountEmail ?? this.snapshot.email,
        sub: meta.lastAccountSub ?? this.snapshot.sub,
        status: meta.lastKnownConnected && isNavigatorOffline() ? 'offline' : this.snapshot.status,
        storageWarning: null,
      });
    } catch (error: unknown) {
      if (error instanceof StorageUnavailableError) {
        this.updateSnapshot({ storageWarning: error.message });
      }
    }
    if (!this.sessionChecked) {
      await this.refreshSessionStatus();
    }
  }

  private async refreshSessionStatus(): Promise<void> {
    try {
      const data = await fetchDriveSessionStatus(this.fetchImpl);
      if (data === null) {
        return;
      }
      this.sessionChecked = true;
      const meta = await this.db.getSyncMeta().catch(() => null);
      await this.db
        .updateSyncMeta({ lastKnownConfigured: data.configured, lastKnownConnected: data.connected })
        .catch(() => undefined);

      if (data.connected && data.email !== null && data.sub !== null && meta !== null) {
        const conflict = await detectLocalAccountConflict(
          this.db,
          meta.lastAccountSub,
          meta.lastAccountEmail,
          data.sub,
          data.email,
        );
        if (conflict !== null) {
          this.updateSnapshot({
            configured: true,
            connected: true,
            email: data.email,
            sub: data.sub,
            status: 'account-conflict',
            errorMessage: null,
            accountConflict: conflict,
          });
          return;
        }
        await this.db
          .updateSyncMeta({ lastAccountSub: data.sub, lastAccountEmail: data.email })
          .catch(() => undefined);
      }

      this.updateSnapshot({
        configured: data.configured,
        connected: data.connected,
        email: data.email,
        sub: data.sub,
        accountConflict: null,
        status: data.connected ? (isNavigatorOffline() ? 'offline' : 'synced') : 'local',
        errorMessage: null,
      });
      if (data.connected && !isNavigatorOffline()) {
        await this.syncNow();
      }
    } catch {
      if (isNavigatorOffline()) {
        this.updateSnapshot({ status: this.snapshot.connected ? 'offline' : 'local' });
      }
    }
  }

  async resolveAccountConflict(strategy: 'merge' | 'replace-local'): Promise<void> {
    const conflict = this.snapshot.accountConflict;
    if (conflict === null) {
      return;
    }
    await applyAccountConflictStrategy(this.db, conflict, strategy);
    if (strategy === 'replace-local') {
      this.notifyRemoteListeners(new Set());
    }
    this.updateSnapshot({ accountConflict: null, status: 'synced', errorMessage: null });
    this.broadcaster?.post({ type: 'journal-changed' });
    await this.syncNow();
  }

  scheduleSync(): void {
    this.broadcaster?.post({ type: 'journal-changed' });
    this.updateSnapshot({ hasPendingChanges: true });
    if (!this.snapshot.connected || this.snapshot.accountConflict !== null) {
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

  async syncNow(): Promise<void> {
    if (!this.snapshot.connected || this.snapshot.accountConflict !== null) {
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

    this.clearRetryTimer();
    this.isSyncing = true;
    this.resyncRequested = false;
    const epoch = this.connectionEpoch;
    const controller = new AbortController();
    this.activeAbortController = controller;
    this.updateSnapshot({ status: 'syncing', errorMessage: null });

    try {
      await withDriveSyncLock(async () => {
        if (epoch !== this.connectionEpoch || controller.signal.aborted) {
          return;
        }
        try {
          const token = await this.acquireAccessToken(false, controller.signal);
          await this.executeAndNotify(token, epoch, controller.signal);
        } catch (error: unknown) {
          if (error instanceof DriveUnauthorizedError && epoch === this.connectionEpoch) {
            const fresh = await this.acquireAccessToken(true, controller.signal);
            await this.executeAndNotify(fresh, epoch, controller.signal);
          } else {
            throw error;
          }
        }
      });
    } catch (error: unknown) {
      if (epoch === this.connectionEpoch) {
        this.handleSyncError(error);
      }
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
      this.isSyncing = false;
      if (this.resyncRequested && epoch === this.connectionEpoch && this.snapshot.connected && !isNavigatorOffline()) {
        this.resyncRequested = false;
        void this.syncNow();
      }
    }
  }

  async recoverCorruptedJournal(): Promise<void> {
    if (!this.snapshot.connected) {
      return;
    }
    const meta = await this.db.getSyncMeta();
    const token = await this.acquireAccessToken(false);
    if (meta.journalFileId !== null) {
      await quarantineCorruptedJournal(token, meta.journalFileId, this.fetchImpl);
    }
    await this.db.updateSyncMeta({ journalFileId: null, dirty: true });
    this.updateSnapshot({ status: 'synced', errorMessage: null });
    await this.syncNow();
  }

  async disconnectDrive(options: { wipeLocal?: boolean } = {}): Promise<void> {
    this.connectionEpoch += 1;
    this.activeAbortController?.abort();
    this.activeAbortController = null;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.clearRetryTimer();
    this.token = null;
    await postDriveDisconnect(this.fetchImpl);

    const wipeLocal = options.wipeLocal === true;
    await withDriveSyncLock(async () => {
      await applyLocalDisconnectCleanup(this.db, wipeLocal);
    });
    if (wipeLocal) {
      this.notifyRemoteListeners(new Set());
    }
    this.updateSnapshot({
      connected: false,
      email: null,
      sub: null,
      status: 'local',
      errorMessage: null,
      accountConflict: null,
      hasPendingChanges: wipeLocal ? false : this.snapshot.hasPendingChanges,
    });
    this.broadcaster?.post({ type: 'drive-disconnected' });
  }

  private async executeAndNotify(accessToken: string, epoch: number, signal: AbortSignal): Promise<void> {
    const result = await runDriveSyncCycle(this.db, accessToken, this.fetchImpl, {
      signal,
      onJournalMerged: (activeKeys) => {
        if (epoch === this.connectionEpoch) {
          this.notifyRemoteListeners(activeKeys);
        }
      },
    });
    if (epoch !== this.connectionEpoch) {
      return;
    }
    this.updateSnapshot({
      status: 'synced',
      lastSyncedAt: result.syncedAt,
      hasPendingChanges: result.stillDirty,
      errorMessage: null,
    });
    if (result.remoteDataArrived) {
      this.notifyRemoteListeners(result.activeAvatarKeys);
      this.broadcaster?.post({ type: 'sync-completed', lastSyncedAt: result.syncedAt });
    }
    if (result.stillDirty) {
      this.resyncRequested = true;
    }
  }

  private async acquireAccessToken(forceRefresh: boolean, signal?: AbortSignal): Promise<string> {
    if (!forceRefresh && this.token !== null && this.token.expiresAt - Date.now() > 60_000) {
      return this.token.accessToken;
    }
    const result = await requestDriveAccessToken(this.fetchImpl, forceRefresh, this.snapshot.email ?? '', signal);
    if (result.kind !== 'ok') {
      this.token = null;
      if (result.kind === 'reauth-required') {
        await this.db.updateSyncMeta({ lastKnownConnected: false }).catch(() => undefined);
        this.updateSnapshot({ connected: false, status: 'reauth-required', errorMessage: 'Google Drive session expired. Please reconnect.' });
      } else {
        this.updateSnapshot({ connected: false, email: null, sub: null, status: 'local', errorMessage: null });
      }
      throw new Error('Google Drive authorization required.');
    }
    this.token = { accessToken: result.accessToken, expiresAt: result.expiresAt, email: result.email };
    return result.accessToken;
  }

  private handleSyncError(error: unknown): void {
    if (this.snapshot.status === 'reauth-required' || !this.snapshot.connected) {
      return;
    }
    const { patch, shouldScheduleRetry } = classifySyncError(error, isNavigatorOffline());
    this.updateSnapshot(patch);
    if (shouldScheduleRetry && this.snapshot.hasPendingChanges) {
      this.clearRetryTimer();
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (this.snapshot.connected && !isNavigatorOffline()) {
          void this.syncNow();
        }
      }, RETRY_SYNC_DELAY_MS);
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private handleCrossTabEvent(event: CrossTabEvent): void {
    if (event.type === 'drive-disconnected') {
      this.connectionEpoch += 1;
      this.activeAbortController?.abort();
      this.token = null;
      this.updateSnapshot({ connected: false, email: null, sub: null, status: 'local', accountConflict: null, errorMessage: null });
    } else if (event.type === 'sync-completed') {
      this.updateSnapshot({ lastSyncedAt: event.lastSyncedAt, hasPendingChanges: false });
    }
    this.notifyRemoteListeners();
  }

  private attachWindowAndTabListeners(): void {
    this.broadcaster = new KithSyncBroadcaster((event) => this.handleCrossTabEvent(event));
    bindWindowNetworkListeners({
      onOnline: () => {
        if (!this.sessionChecked) {
          void this.refreshSessionStatus();
        } else if (this.snapshot.connected) {
          void this.syncNow();
        }
      },
      onOffline: () => {
        if (this.snapshot.connected) {
          this.updateSnapshot({ status: 'offline' });
        }
      },
      onFocus: () => {
        const now = Date.now();
        if (!this.sessionChecked && !isNavigatorOffline()) {
          void this.refreshSessionStatus();
        } else if (
          this.snapshot.connected &&
          !isNavigatorOffline() &&
          now - this.lastFocusSyncMs > FOCUS_SYNC_COOLDOWN_MS
        ) {
          this.lastFocusSyncMs = now;
          void this.syncNow();
        }
      },
    });
  }

  private notifyRemoteListeners(activeAvatarKeys?: ReadonlySet<string>): void {
    for (const listener of this.remoteListeners) {
      listener(activeAvatarKeys);
    }
  }

  private updateSnapshot(patch: Partial<SyncStateSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }
}
