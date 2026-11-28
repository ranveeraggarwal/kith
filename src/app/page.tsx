/**
 * @fileoverview Local-first Home Screen displaying Kith's friend directory
 * with instant search, persisted sort preferences, friend creation modal,
 * and automatic refresh when Google Drive sync pulls remote updates.
 */

'use client';

import { Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import type { ReactElement } from 'react';
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { AppHeader } from '@/components/app-header';
import { DirectoryStateCard } from '@/components/directory-state-card';
import {
  DirectoryToolbar,
  persistSortMode,
  readStoredSortMode,
} from '@/components/directory-toolbar';
import { FriendFormModal } from '@/components/friend-form-modal';
import { FriendListRow } from '@/components/friend-list-row';
import {
  getDriveSyncManager,
  getLocalJournalRepository,
  getRepository,
} from '@/lib/data/get-repository';
import { computeFriendsWithStats, filterFriends, sortFriends } from '@/lib/friends-logic';
import type { Friend, Note, SortMode, UpsertFriendInput } from '@/lib/types';

import styles from './home.module.css';

const subscribeNoop = (): (() => void) => () => {};
const getServerSortMode = (): SortMode => 'recent';

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

function describeDriveCallbackError(code: string): string {
  if (code === 'cancelled') {
    return 'Google Drive connection was cancelled. Your journal stays saved locally.';
  }
  if (code === 'not_configured') {
    return 'Google Drive sync is not configured on this deployment. Your journal stays saved locally.';
  }
  if (code === 'scope_missing') {
    return 'Google Drive app data permission was not checked. Please reconnect and allow Kith to store its own app data in Drive.';
  }
  if (code === 'missing_refresh_token') {
    return 'Google did not return an offline refresh token. Remove Kith from Google Account permissions and reconnect.';
  }
  if (code === 'invalid_state') {
    return 'The Google Sign-In session expired before completing. Please try connecting again.';
  }
  return 'Could not connect Google Drive. Please try again.';
}

function DriveCallbackBanner(): ReactElement | null {
  const searchParams = useSearchParams();
  const driveErrorParam = searchParams.get('drive_error');
  const driveStatusParam = searchParams.get('drive');
  // Latch the initial error in state so Next.js 16's patched history.replaceState does not clear it.
  const [latchedError] = useState<string | null>(() => driveErrorParam);
  const [dismissed, setDismissed] = useState<boolean>(false);

  useEffect(() => {
    if (driveErrorParam === null && driveStatusParam === null) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    params.delete('drive_error');
    params.delete('drive');
    const nextSearch = params.toString();
    const nextUrl =
      nextSearch.length > 0 ? `${window.location.pathname}?${nextSearch}` : window.location.pathname;
    window.history.replaceState({}, '', nextUrl);
  }, [driveErrorParam, driveStatusParam]);

  if (latchedError === null || dismissed) {
    return null;
  }
  return (
    <div className={styles.errorBanner} role="alert">
      <span>{describeDriveCallbackError(latchedError)}</span>
      <button type="button" className="btn btn-ghost" onClick={() => setDismissed(true)}>
        Dismiss
      </button>
    </div>
  );
}

/** Renders Kith's local-first Home Screen friend directory. */
export default function HomePage(): ReactElement {
  const repo = getRepository();
  const localRepo = getLocalJournalRepository();
  const syncManager = getDriveSyncManager();

  const [friends, setFriends] = useState<Friend[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const storedSortMode = useSyncExternalStore(subscribeNoop, readStoredSortMode, getServerSortMode);
  const [selectedSortMode, setSelectedSortMode] = useState<SortMode | null>(null);
  const sortMode: SortMode = selectedSortMode ?? storedSortMode;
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
        if (!active || mutationSeqRef.current !== startedAtSeq) {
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

  const displayedFriends = useMemo(() => {
    const filtered = filterFriends(friendsWithStats, notes, searchQuery);
    return sortFriends(filtered, sortMode);
  }, [friendsWithStats, notes, searchQuery, sortMode]);

  function handleRetryLoad(): void {
    setIsLoading(true);
    setLoadAttempt((previous) => previous + 1);
  }

  function handleSelectSort(mode: SortMode): void {
    setSelectedSortMode(mode);
    persistSortMode(mode);
  }

  async function handleCreateFriend(input: UpsertFriendInput): Promise<void> {
    mutationSeqRef.current += 1;
    const createdFriend = await repo.createFriend(input);
    setFriends((previous) => [createdFriend, ...previous]);
  }

  if (loadError !== null) {
    return (
      <>
        <AppHeader />
        <main className="journal-shell">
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
          <div className="loading-shell" role="status" aria-live="polite">
            Opening your journal…
          </div>
        </main>
      </>
    );
  }

  const trimmedQuery = searchQuery.trim();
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
              onClick={() => setIsAddModalOpen(true)}
            >
              <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
              <span>Add Friend</span>
            </button>
          </div>

          <DirectoryToolbar
            searchQuery={searchQuery}
            sortMode={sortMode}
            isShortcutDisabled={isAddModalOpen}
            onSearchChange={setSearchQuery}
            onSelectSort={handleSelectSort}
          />

          <Suspense fallback={null}>
            <DriveCallbackBanner />
          </Suspense>

          {friends.length === 0 ? (
            <DirectoryStateCard variant="empty" onAddFriend={() => setIsAddModalOpen(true)} />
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
                  <FriendListRow friend={friend} searchQuery={trimmedQuery} />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </main>

      <FriendFormModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSubmit={handleCreateFriend}
        onUploadAvatar={(blob, mimeType) => repo.uploadAvatar(blob, mimeType)}
        onDiscardAvatar={(url) => localRepo.discardStagedAvatarUrl(url)}
      />
    </>
  );
}
