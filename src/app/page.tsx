/**
 * @fileoverview Authenticated Home Screen displaying Kith's friend directory
 * with instant search, persisted sort preferences, and friend creation modal.
 */

'use client';

import { BookOpen, Plus, Search, SearchX, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactElement, useEffect, useMemo, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { FriendFormModal } from '@/components/friend-form-modal';
import { FriendListRow } from '@/components/friend-list-row';
import { getRepository } from '@/lib/data/get-repository';
import {
  computeFriendsWithStats,
  filterFriends,
  sortFriends,
} from '@/lib/friends-logic';
import type {
  Friend,
  Note,
  SessionUser,
  SortMode,
  UpsertFriendInput,
} from '@/lib/types';

import styles from './home.module.css';

const SORT_MODE_STORAGE_KEY = 'kith:sort-mode';

interface SortOption {
  id: string;
  mode: SortMode;
  label: string;
}

const SORT_OPTIONS: readonly SortOption[] = [
  { id: 'sort-recent-button', mode: 'recent', label: 'Most Recent' },
  { id: 'sort-oldest-button', mode: 'oldest', label: 'Longest Ago' },
  { id: 'sort-notes-button', mode: 'notes', label: 'Most Notes' },
];

/** Type guard validating a persisted localStorage sort preference. */
function isSortMode(value: unknown): value is SortMode {
  return value === 'recent' || value === 'oldest' || value === 'notes';
}

/** Reads the user's persisted sort preference from localStorage safely. */
function readStoredSortMode(): SortMode {
  try {
    const raw: unknown = window.localStorage.getItem(SORT_MODE_STORAGE_KEY);
    if (isSortMode(raw)) {
      return raw;
    }
  } catch {
    // Ignore storage read failures in restricted browser contexts.
  }
  return 'recent';
}

/** Persists the active directory sort mode in localStorage. */
function persistSortMode(mode: SortMode): void {
  try {
    window.localStorage.setItem(SORT_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or privacy-mode write failures.
  }
}

/** Extracts a readable error message from an unknown thrown value. */
function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

/**
 * Renders Kith's authenticated Home Screen friend directory.
 */
export default function HomePage(): ReactElement {
  const router = useRouter();
  const repo = getRepository();

  const [user, setUser] = useState<SessionUser | null>(null);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setSortMode(readStoredSortMode());

    async function loadDirectory(): Promise<void> {
      try {
        const currentUser = await repo.getCurrentUser();
        if (!active) {
          return;
        }
        if (currentUser === null) {
          router.replace('/login');
          return;
        }

        setUser(currentUser);
        const [loadedFriends, loadedNotes] = await Promise.all([
          repo.listFriends(),
          repo.listAllNotes(),
        ]);
        if (!active) {
          return;
        }

        setFriends(loadedFriends);
        setNotes(loadedNotes);
        setIsLoading(false);
      } catch (error: unknown) {
        if (!active) {
          return;
        }
        setErrorMessage(getErrorMessage(error, 'Could not load your friends.'));
        setIsLoading(false);
      }
    }

    void loadDirectory();
    return () => {
      active = false;
    };
  }, [repo, router]);

  const friendsWithStats = useMemo(
    () => computeFriendsWithStats(friends, notes),
    [friends, notes],
  );

  const displayedFriends = useMemo(() => {
    const filtered = filterFriends(friendsWithStats, notes, searchQuery);
    return sortFriends(filtered, sortMode);
  }, [friendsWithStats, notes, searchQuery, sortMode]);

  function handleSelectSort(mode: SortMode): void {
    setSortMode(mode);
    persistSortMode(mode);
  }

  async function handleSignOut(): Promise<void> {
    setIsSigningOut(true);
    setErrorMessage(null);
    try {
      await repo.signOut();
      router.replace('/login');
    } catch (error: unknown) {
      setErrorMessage(getErrorMessage(error, 'Could not sign out. Please retry.'));
      setIsSigningOut(false);
    }
  }

  async function handleCreateFriend(input: UpsertFriendInput): Promise<void> {
    const createdFriend = await repo.createFriend(input);
    setFriends((previous) => [createdFriend, ...previous]);
  }

  if (isLoading || user === null) {
    return (
      <main className="journal-shell">
        <div className="loading-shell" role="status" aria-live="polite">
          Opening your journal…
        </div>
      </main>
    );
  }

  const trimmedQuery = searchQuery.trim();
  const countLabel = friends.length === 1 ? '1 friend' : `${friends.length} friends`;

  return (
    <>
      <AppHeader user={user} onSignOut={handleSignOut} isSigningOut={isSigningOut} />

      <main className="journal-shell">
        <section className={styles.directorySection} aria-labelledby="home-heading">
          <div className={styles.headingRow}>
            <div className={styles.titleGroup}>
              <h1 id="home-heading" className={`serif-heading ${styles.pageTitle}`}>
                Friends
              </h1>
              <span className={styles.friendCount}>{countLabel}</span>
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

          <div className={styles.controls}>
            <div className={styles.searchWrap}>
              <label htmlFor="friend-search-input" className="sr-only">
                Search friends and notes
              </label>
              <span className={styles.searchIcon} aria-hidden="true">
                <Search size={18} strokeWidth={1.85} />
              </span>
              <input
                id="friend-search-input"
                type="search"
                className={styles.searchInput}
                placeholder="Search friends, tags, context, or notes…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                autoComplete="off"
              />
              {searchQuery.length > 0 ? (
                <button
                  type="button"
                  className={styles.clearSearchBtn}
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div className={styles.sortBar} role="group" aria-label="Sort friends">
              {SORT_OPTIONS.map((option) => {
                const isActive = sortMode === option.mode;
                const btnClass = isActive
                  ? `${styles.sortButton} ${styles.sortButtonActive}`
                  : styles.sortButton;

                return (
                  <button
                    key={option.mode}
                    id={option.id}
                    type="button"
                    className={btnClass}
                    aria-pressed={isActive}
                    onClick={() => handleSelectSort(option.mode)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {errorMessage !== null ? (
            <div className={styles.errorBanner} role="alert">
              <span>{errorMessage}</span>
            </div>
          ) : null}

          {friends.length === 0 ? (
            <div className={styles.emptyCard}>
              <div className={styles.emptyIcon} aria-hidden="true">
                <BookOpen size={22} strokeWidth={1.75} />
              </div>
              <h2 className={`serif-heading ${styles.emptyHeading}`}>
                Your journal is ready
              </h2>
              <p className={styles.emptyBody}>
                Add your first friend to remember the stories, favorites, and
                catch-ups that matter most.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setIsAddModalOpen(true)}
              >
                <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
                <span>Add your first friend</span>
              </button>
            </div>
          ) : null}

          {friends.length > 0 && displayedFriends.length === 0 ? (
            <div className={styles.emptyCard} role="status" aria-live="polite">
              <div className={styles.emptyIcon} aria-hidden="true">
                <SearchX size={22} strokeWidth={1.75} />
              </div>
              <h2 className={`serif-heading ${styles.emptyHeading}`}>
                No matches for “{trimmedQuery}”
              </h2>
              <p className={styles.emptyBody}>
                Try searching by first name, context tag, pinned details, or a
                word from a past note.
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setSearchQuery('')}
              >
                Clear Search
              </button>
            </div>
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
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSubmit={handleCreateFriend}
        onUploadAvatar={(blob, mimeType) => repo.uploadAvatar(blob, mimeType)}
      />
    </>
  );
}
