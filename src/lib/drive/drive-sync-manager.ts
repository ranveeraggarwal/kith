/**
 * @fileoverview Background and on-demand Google Drive (`drive.appdata`) sync
 * coordinator with cross-tab Web Locks + BroadcastChannel, offline startup
 * recovery, account-switch confirmation, real 401 token refresh, and abortable
 * disconnect with optional full local wipe.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import { StorageUnavailableError } from '@/lib/data/local-journal-idb';
import {
  KithSyncBroadcaster,
  withDriveSyncLock,
} from '@/lib/drive/cross-tab';
import type { CrossTabEvent } from '@/lib/drive/cross-tab';
import {
  applyAccountConflictStrategy,
  applyLocalDisconnectCleanup,
  classifySyncError,
  postDriveDisconnect,
} from '@/lib/drive/drive-auth-client';
import { runDriveSyncCycle } from '@/lib/drive/drive-sync-cycle';
import {
  acquireDriveToken,
  applyCrossTabEvent,
  bindDriveSyncNetworkListeners,
  isNavigatorOffline,
  quarantineAllJournalFiles,
  refreshDriveSessionPatch,
  withRefreshedDriveToken,
} from '@/lib/drive/drive-sync-session';
import type { CachedDriveToken } from '@/lib/drive/drive-sync-session';
import type { SyncStateSnapshot } from '@/lib/drive/journal-types';

const SYNC_DEBOUNCE_MS = 1500;
const FOCUS_SYNC_COOLDOWN_MS = 15_000;
const RETRY_SYNC_DELAY_MS = 15_000;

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

/** Manages Google Drive connection state, cross-tab locks, and conflict-free journal sync. */
export class DriveSyncManager {
  private readonly db: LocalJournalDb;
  private readonly fetchImpl: typeof fetch;
  private snapshot: SyncStateSnapshot = { ...INITIAL_SYNC_STATE };
  private token: CachedDriveToken | null = null;
  private listenersAttached = false;
  private sessionChecked = false;
  private isSyncing = false;
  private resyncRequested = false;
  private connectionEpoch = 0;
  private activeAbortController: AbortController | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private broadcaster: KithSyncBroadcaster | null = null;
  private readonly listeners = new Set<SyncListener>();
  private readonly remoteListeners = new Set<RemoteChangeListener>();

  constructor(db: LocalJournalDb, fetchImpl: typeof fetch = (...args) => fetch(...args)) {
    this.db = db;
    this.fetchImpl = fetchImpl;
  }

  /** Subscribes to `SyncStateSnapshot` state changes and returns an unsubscribe callback. */
  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Subscribes to remote or cross-tab journal updates and returns an unsubscribe callback. */
  onRemoteDataUpdated(listener: RemoteChangeListener): () => void {
    this.remoteListeners.add(listener);
    return () => {
      this.remoteListeners.delete(listener);
    };
  }

  /** Returns the current immutable `SyncStateSnapshot`. */
  getSnapshot(): SyncStateSnapshot {
    return this.snapshot;
  }

  /** Initializes local sync metadata, network listeners, and online session status. */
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
    if (!this.sessionChecked && !isNavigatorOffline()) {
      await this.refreshSessionStatus();
    }
  }

  private async refreshSessionStatus(): Promise<void> {
    try {
      const result = await refreshDriveSessionPatch(this.db, this.fetchImpl, isNavigatorOffline());
      if (result === null) {
        return;
      }
      this.sessionChecked = true;
      this.updateSnapshot(result.patch);
      if (result.shouldSync) {
        await this.syncNow();
      }
    } catch {
      if (isNavigatorOffline()) {
        this.updateSnapshot({ status: this.snapshot.connected ? 'offline' : 'local' });
      }
    }
  }

  /** Resolves an account conflict by merging local data or replacing it from Drive. */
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

  /** Schedules a debounced Drive sync after a local mutation. */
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

  /** Notifies UI listeners and other tabs after a local JSON backup import. */
  notifyLocalImport(activeAvatarKeys: string[]): void {
    this.notifyRemoteListeners(new Set(activeAvatarKeys));
    this.scheduleSync();
  }

  /** Runs an immediate bidirectional Drive sync cycle inside the cross-tab Web Lock. */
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
        await withRefreshedDriveToken(
          (forceRefresh) => this.acquireAccessToken(forceRefresh, controller.signal),
          (token) => this.executeAndNotify(token, epoch, controller.signal),
        );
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

  /**
   * Merges readable remote `journal.json` files, quarantines corrupted ones,
   * and re-uploads local state.
   */
  async recoverCorruptedJournal(): Promise<void> {
    if (!this.snapshot.connected) {
      return;
    }
    const epoch = this.connectionEpoch;
    const mergedActiveKeys = await withDriveSyncLock(async () => {
      if (epoch !== this.connectionEpoch) {
        return null;
      }
      const meta = await this.db.getSyncMeta();
      const merged = await withRefreshedDriveToken(
        (forceRefresh) => this.acquireAccessToken(forceRefresh),
        (token) => quarantineAllJournalFiles(this.db, token, meta.journalFileId, this.fetchImpl),
      );
      await this.db.updateSyncMeta({ journalFileId: null, dirty: true });
      return merged;
    });
    if (epoch !== this.connectionEpoch) {
      return;
    }
    if (mergedActiveKeys !== null) {
      this.notifyRemoteListeners(mergedActiveKeys);
    }
    this.updateSnapshot({ status: 'synced', errorMessage: null });
    await this.syncNow();
  }

  /** Disconnects Google Drive, revokes the session cookie, and optionally wipes local data. */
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
    this.broadcaster?.post({ type: 'drive-disconnected', wipedLocal: wipeLocal });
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
    }
    this.broadcaster?.post({
      type: 'sync-completed',
      lastSyncedAt: result.syncedAt,
      stillDirty: result.stillDirty,
      remoteDataArrived: result.remoteDataArrived,
      activeAvatarKeys: Array.from(result.activeAvatarKeys),
    });
    if (result.stillDirty) {
      this.resyncRequested = true;
    }
  }

  private async acquireAccessToken(forceRefresh: boolean, signal?: AbortSignal): Promise<string> {
    const outcome = await acquireDriveToken(
      this.db,
      this.fetchImpl,
      this.token,
      this.snapshot.email ?? '',
      forceRefresh,
      signal,
    );
    if (outcome.token === null) {
      this.token = null;
      this.updateSnapshot(outcome.authFailurePatch);
      throw new Error('Google Drive authorization required.');
    }
    this.token = outcome.token;
    return outcome.token.accessToken;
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
    const activeKeys = applyCrossTabEvent(
      event,
      () => {
        this.connectionEpoch += 1;
        this.activeAbortController?.abort();
        this.token = null;
      },
      (patch) => this.updateSnapshot(patch),
    );
    this.notifyRemoteListeners(activeKeys);
  }

  private attachWindowAndTabListeners(): void {
    this.broadcaster = new KithSyncBroadcaster((event) => this.handleCrossTabEvent(event));
    bindDriveSyncNetworkListeners({
      isSessionChecked: () => this.sessionChecked,
      isConnected: () => this.snapshot.connected,
      refreshSession: () => {
        void this.refreshSessionStatus();
      },
      syncNow: () => {
        void this.syncNow();
      },
      markOffline: () => this.updateSnapshot({ status: 'offline' }),
      focusCooldownMs: FOCUS_SYNC_COOLDOWN_MS,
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
