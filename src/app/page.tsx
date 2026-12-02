/**
 * @fileoverview Local-first Home Screen displaying Kith's friend directory
 * with instant search, persisted sort preferences, friend creation modal,
 * and automatic refresh when Google Drive sync pulls remote updates.
 */

'use client';

import { Plus } from 'lucide-react';
import type { ReactElement } from 'react';
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { AppHeader } from '@/components/app-header';
import { DirectoryStateCard } from '@/components/directory-state-card';
import {
  DirectoryToolbar,
  persistSortMode,
  readStoredSortMode,
} from '@/components/directory-toolbar';
import { DriveCallbackBanner } from '@/components/drive-callback-banner';
import { FriendFormModal } from '@/components/friend-form-modal';
import { FriendListRow } from '@/components/friend-list-row';
import { usePrivacyMode } from '@/components/privacy-context';
import { WelcomeModal } from '@/components/welcome-modal';
import {
  getDriveSyncManager,
  getLocalJournalRepository,
  getRepository,
} from '@/lib/data/get-repository';
import type { SyncStateSnapshot } from '@/lib/drive/journal-types';
import { computeFriendsWithStats, filterFriends, sortFriends } from '@/lib/friends-logic';
import { runTrackedMutation } from '@/lib/mutation-seq';
import { PRIVACY_READONLY_HINT } from '@/lib/privacy-scramble';
import { getSafeLocalStorage } from '@/lib/pwa-install';
import type { Friend, Note, SortMode, UpsertFriendInput } from '@/lib/types';
import {
  isWelcomeDismissed,
  persistWelcomeDismissed,
  shouldShowWelcomeModal,
} from '@/lib/welcome-modal';

import styles from './home.module.css';

const subscribeNoop = (): (() => void) => () => {};
const getServerSortMode = (): SortMode => 'recent';
const getServerWelcomeDismissed = (): boolean => true;
const readStoredWelcomeDismissed = (): boolean =>
  isWelcomeDismissed(getSafeLocalStorage(window));

const SERVER_SYNC_SNAPSHOT: SyncStateSnapshot = {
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

function subscribeSync(listener: () => void): () => void {
  return getDriveSyncManager().subscribe(listener);
}

function getClientSyncSnapshot(): SyncStateSnapshot {
  return getDriveSyncManager().getSnapshot();
}

function getServerSyncSnapshot(): SyncStateSnapshot {
  return SERVER_SYNC_SNAPSHOT;
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

/** Renders Kith's local-first Home Screen friend directory. */
export default function HomePage(): ReactElement {
  const { isPrivacyMode } = usePrivacyMode();
  const repo = getRepository();
  const localRepo = getLocalJournalRepository();
  const syncManager = getDriveSyncManager();
  const syncSnapshot = useSyncExternalStore(
    subscribeSync,
    getClientSyncSnapshot,
    getServerSyncSnapshot,
  );

  const [friends, setFriends] = useState<Friend[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const storedSortMode = useSyncExternalStore(subscribeNoop, readStoredSortMode, getServerSortMode);
  const [selectedSortMode, setSelectedSortMode] = useState<SortMode | null>(null);
  const sortMode: SortMode = selectedSortMode ?? storedSortMode;
  const storedWelcomeDismissed = useSyncExternalStore(
    subscribeNoop,
    readStoredWelcomeDismissed,
    getServerWelcomeDismissed,
  );
  const [welcomeDismissedNow, setWelcomeDismissedNow] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadAttempt, setLoadAttempt] = useState<number>(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const mutationSeqRef = useRef<number>(0);

  useEffect(() => {
    let active = true;
    const startedAtSeq = mutationSeqRef.current;
    async function loadDirectory(): Promise<void> {
      setLoadError(null);
      try {
        const [loadedFriends, loadedNotes] = await Promise.all([
          repo.listFriends(),
          repo.listAllNotes(),
        ]);
        if (!active) {
          return;
        }
        if (mutationSeqRef.current !== startedAtSeq) {
          setLoadAttempt((previous) => previous + 1);
          return;
        }
        setFriends(loadedFriends);
        setNotes(loadedNotes);
      } catch (error: unknown) {
        if (active) {
          setLoadError(getErrorMessage(error, 'Could not load your friends.'));
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }
    void loadDirectory();
    return () => {
      active = false;
    };
  }, [repo, loadAttempt]);

  useEffect(() => {
    return syncManager.onRemoteDataUpdated(() => {
      setLoadAttempt((previous) => previous + 1);
    });
  }, [syncManager]);

  const friendsWithStats = useMemo(
    () => computeFriendsWithStats(friends, notes),
    [friends, notes],
  );

  const effectiveSearchQuery = isPrivacyMode ? '' : searchQuery;

  const displayedFriends = useMemo(() => {
    const filtered = filterFriends(friendsWithStats, notes, effectiveSearchQuery);
    return sortFriends(filtered, sortMode);
  }, [friendsWithStats, notes, effectiveSearchQuery, sortMode]);

  function handleRetryLoad(): void {
    setIsLoading(true);
    setLoadAttempt((previous) => previous + 1);
  }

  function handleSelectSort(mode: SortMode): void {
    setSelectedSortMode(mode);
    persistSortMode(mode);
  }

  function handleOpenAddModal(): void {
    if (isPrivacyMode) {
      return;
    }
    setIsAddModalOpen(true);
  }

  async function handleCreateFriend(input: UpsertFriendInput): Promise<void> {
    if (isPrivacyMode) {
      return;
    }
    await runTrackedMutation(mutationSeqRef, async () => {
      const createdFriend = await repo.createFriend(input);
      setFriends((previous) => [createdFriend, ...previous]);
    });
  }

  function handleDismissWelcome(): void {
    persistWelcomeDismissed(getSafeLocalStorage(window));
    setWelcomeDismissedNow(true);
  }

  const isWelcomeModalOpen = shouldShowWelcomeModal({
    isLoading,
    loadError,
    friendCount: friends.length,
    noteCount: notes.length,
    isDriveConnected: syncSnapshot.connected,
    hasAccountConflict: syncSnapshot.accountConflict !== null,
    isDismissed: welcomeDismissedNow || storedWelcomeDismissed,
  });

  if (loadError !== null) {
    return (
      <>
        <AppHeader />
        <main className="journal-shell">
          <h1 className="sr-only">Friends</h1>
          <section className={styles.directorySection} aria-label="Journal status">
            <DirectoryStateCard
              variant="error"
              message={loadError}
              onRetry={handleRetryLoad}
              isStandalone
            />
          </section>
        </main>
      </>
    );
  }

  if (isLoading) {
    return (
      <>
        <AppHeader />
        <main className="journal-shell">
          <h1 className="sr-only">Friends</h1>
          <div className="loading-shell" role="status" aria-live="polite">
            Opening your journal…
          </div>
        </main>
      </>
    );
  }

  const trimmedQuery = effectiveSearchQuery.trim();
  const baseCount = friends.length === 1 ? '1 friend' : `${friends.length} friends`;
  const countLabel =
    trimmedQuery.length > 0 ? `${displayedFriends.length} of ${friends.length}` : baseCount;

  return (
    <>
      <AppHeader />
      <main className="journal-shell">
        <section className={styles.directorySection} aria-labelledby="home-heading">
          <div className={styles.headingRow}>
            <div className={styles.titleGroup}>
              <h1 id="home-heading" className={`serif-heading ${styles.pageTitle}`}>
                Friends
              </h1>
              <span className={styles.friendCount} aria-live="polite">
                {countLabel}
              </span>
            </div>
            <button
              id="add-friend-button"
              type="button"
              className="btn btn-primary"
              disabled={isPrivacyMode}
              title={isPrivacyMode ? PRIVACY_READONLY_HINT : undefined}
              aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
              onClick={handleOpenAddModal}
            >
              <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
              <span>Add Friend</span>
            </button>
          </div>

          <DirectoryToolbar
            searchQuery={searchQuery}
            sortMode={sortMode}
            isShortcutDisabled={isAddModalOpen || isWelcomeModalOpen || isPrivacyMode}
            isSearchDisabled={isPrivacyMode}
            onSearchChange={setSearchQuery}
            onSelectSort={handleSelectSort}
          />

          <Suspense fallback={null}>
            <DriveCallbackBanner />
          </Suspense>

          {friends.length === 0 ? (
            <DirectoryStateCard
              variant="empty"
              isReadOnly={isPrivacyMode}
              onAddFriend={handleOpenAddModal}
            />
          ) : null}

          {friends.length > 0 && displayedFriends.length === 0 ? (
            <DirectoryStateCard
              variant="no-matches"
              searchQuery={trimmedQuery}
              onClearSearch={() => setSearchQuery('')}
            />
          ) : null}

          {displayedFriends.length > 0 ? (
            <ul className={styles.friendList} aria-label="Friends directory">
              {displayedFriends.map((friend) => (
                <li key={friend.id}>
                  <FriendListRow friend={friend} />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </main>

      <FriendFormModal
        isOpen={isAddModalOpen && !isPrivacyMode}
        onClose={() => setIsAddModalOpen(false)}
        onSubmit={handleCreateFriend}
        onUploadAvatar={(blob, mimeType) => repo.uploadAvatar(blob, mimeType)}
        onDiscardAvatar={(url) => localRepo.discardStagedAvatarUrl(url)}
      />

      <WelcomeModal isOpen={isWelcomeModalOpen} onDismiss={handleDismissWelcome} />
    </>
  );
}
