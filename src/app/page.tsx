/**
 * @fileoverview Authenticated Home Screen displaying Kith's friend directory
 * with client-side E2EE vault gating, instant search, persisted sort
 * preferences, and friend creation modal.
 */

'use client';

import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ReactElement } from 'react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { AppHeader } from '@/components/app-header';
import { DirectoryStateCard } from '@/components/directory-state-card';
import {
  DirectoryToolbar,
  persistSortMode,
  readStoredSortMode,
} from '@/components/directory-toolbar';
import { FriendFormModal } from '@/components/friend-form-modal';
import { FriendListRow } from '@/components/friend-list-row';
import { useVaultGate } from '@/components/vault/use-vault-gate';
import { VaultSecurityModal } from '@/components/vault/vault-security-modal';
import { VaultSetupScreen } from '@/components/vault/vault-setup-screen';
import { VaultUnlockScreen } from '@/components/vault/vault-unlock-screen';
import { getRepository, signOutAndClearLocalData } from '@/lib/data/get-repository';
import { computeFriendsWithStats, filterFriends, sortFriends } from '@/lib/friends-logic';
import { buildLoginPathWithNext } from '@/lib/supabase/redirect';
import type { Friend, Note, SessionUser, SortMode, UpsertFriendInput } from '@/lib/types';

import styles from './home.module.css';

const subscribeNoop = (): (() => void) => () => {};
const getServerSortMode = (): SortMode => 'recent';

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

/** Renders Kith's authenticated Home Screen friend directory. */
export default function HomePage(): ReactElement {
  const router = useRouter();
  const repo = getRepository();

  const [user, setUser] = useState<SessionUser | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const storedSortMode = useSyncExternalStore(subscribeNoop, readStoredSortMode, getServerSortMode);
  const [selectedSortMode, setSelectedSortMode] = useState<SortMode | null>(null);
  const sortMode: SortMode = selectedSortMode ?? storedSortMode;
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [loadAttempt, setLoadAttempt] = useState<number>(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [isSecurityModalOpen, setIsSecurityModalOpen] = useState<boolean>(false);

  const vaultGate = useVaultGate(user);

  useEffect(() => {
    let active = true;
    async function loadSession(): Promise<void> {
      setSessionError(null);
      try {
        const currentUser = await repo.getCurrentUser();
        if (!active) {
          return;
        }
        if (currentUser === null) {
          const requestedPath = `${window.location.pathname}${window.location.search}`;
          router.replace(buildLoginPathWithNext(requestedPath, window.location.origin));
          return;
        }
        setUser(currentUser);
      } catch (error: unknown) {
        if (active) {
          setSessionError(getErrorMessage(error, 'Could not verify your session.'));
        }
      }
    }
    void loadSession();
    return () => {
      active = false;
    };
  }, [repo, router, loadAttempt]);

  useEffect(() => {
    if (user === null || vaultGate.gateState !== 'unlocked') {
      return undefined;
    }
    let active = true;
    async function loadDirectory(): Promise<void> {
      setIsLoadingData(true);
      setLoadError(null);
      try {
        const [loadedFriends, loadedNotes] = await Promise.all([
          repo.listFriends(),
          repo.listAllNotes(),
        ]);
        if (!active) {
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
          setIsLoadingData(false);
        }
      }
    }
    void loadDirectory();
    return () => {
      active = false;
    };
  }, [repo, user, vaultGate.gateState, loadAttempt]);

  const friendsWithStats = useMemo(
    () => computeFriendsWithStats(friends, notes),
    [friends, notes],
  );

  const displayedFriends = useMemo(() => {
    const filtered = filterFriends(friendsWithStats, notes, searchQuery);
    return sortFriends(filtered, sortMode);
  }, [friendsWithStats, notes, searchQuery, sortMode]);

  function handleRetryLoad(): void {
    if (vaultGate.gateState === 'error') {
      vaultGate.retryVaultCheck();
    }
    setLoadAttempt((previous) => previous + 1);
  }

  function handleSelectSort(mode: SortMode): void {
    setSelectedSortMode(mode);
    persistSortMode(mode);
  }

  async function handleSignOut(): Promise<void> {
    setIsSigningOut(true);
    setActionError(null);
    try {
      await signOutAndClearLocalData();
      router.replace('/login');
    } catch (error: unknown) {
      setActionError(getErrorMessage(error, 'Could not sign out. Please retry.'));
      setIsSigningOut(false);
    }
  }

  async function handleLockVault(): Promise<void> {
    setIsAddModalOpen(false);
    setIsSecurityModalOpen(false);
    setFriends([]);
    setNotes([]);
    await vaultGate.lockVault();
  }

  async function handleCreateFriend(input: UpsertFriendInput): Promise<void> {
    const createdFriend = await repo.createFriend(input);
    setFriends((previous) => [createdFriend, ...previous]);
  }

  const effectiveError = sessionError ?? vaultGate.vaultError ?? loadError;
  if (effectiveError !== null) {
    return (
      <>
        {user !== null ? (
          <AppHeader user={user} onSignOut={handleSignOut} isSigningOut={isSigningOut} />
        ) : null}
        <main className="journal-shell">
          <section className={styles.directorySection} aria-label="Journal status">
            {actionError !== null ? (
              <div className={styles.errorBanner} role="alert">
                <span>{actionError}</span>
              </div>
            ) : null}
            <DirectoryStateCard
              variant="error"
              message={effectiveError}
              onRetry={handleRetryLoad}
              isStandalone
            />
          </section>
        </main>
      </>
    );
  }

  if (user !== null && vaultGate.gateState === 'needs-setup') {
    return <VaultSetupScreen user={user} onSignOut={handleSignOut} isSigningOut={isSigningOut} />;
  }

  if (user !== null && vaultGate.gateState === 'locked') {
    return <VaultUnlockScreen user={user} onSignOut={handleSignOut} isSigningOut={isSigningOut} />;
  }

  if (user === null || vaultGate.gateState !== 'unlocked' || isLoadingData) {
    return (
      <main className="journal-shell">
        <div className="loading-shell" role="status" aria-live="polite">
          Opening your journal…
        </div>
      </main>
    );
  }

  const trimmedQuery = searchQuery.trim();
  const baseCount = friends.length === 1 ? '1 friend' : `${friends.length} friends`;
  const countLabel =
    trimmedQuery.length > 0 ? `${displayedFriends.length} of ${friends.length}` : baseCount;

  return (
    <>
      <AppHeader
        user={user}
        onSignOut={handleSignOut}
        isSigningOut={isSigningOut}
        onLockVault={handleLockVault}
        onOpenVaultSecurity={() => setIsSecurityModalOpen(true)}
      />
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
            isShortcutDisabled={isAddModalOpen || isSecurityModalOpen}
            onSearchChange={setSearchQuery}
            onSelectSort={handleSelectSort}
          />

          {actionError !== null ? (
            <div className={styles.errorBanner} role="alert">
              <span>{actionError}</span>
            </div>
          ) : null}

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
      />

      {!user.isPreviewMode ? (
        <VaultSecurityModal
          isOpen={isSecurityModalOpen}
          user={user}
          onClose={() => setIsSecurityModalOpen(false)}
        />
      ) : null}
    </>
  );
}
