/**
 * @fileoverview Home directory search input (with Escape clear and `/` focus
 * shortcut) and persisted sort-mode toggle bar.
 */

'use client';

import { Search, X } from 'lucide-react';
import type { ReactElement } from 'react';
import { useEffect, useRef } from 'react';

import type { SortMode } from '@/lib/types';

import styles from '@/app/home.module.css';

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

function isSortMode(value: unknown): value is SortMode {
  return value === 'recent' || value === 'oldest' || value === 'notes';
}

/** Reads the user's persisted directory sort preference from localStorage safely. */
export function readStoredSortMode(): SortMode {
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
export function persistSortMode(mode: SortMode): void {
  try {
    window.localStorage.setItem(SORT_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or privacy-mode write failures.
  }
}

/** Props for the DirectoryToolbar component. */
export interface DirectoryToolbarProps {
  searchQuery: string;
  sortMode: SortMode;
  isShortcutDisabled: boolean;
  isSearchDisabled?: boolean;
  onSearchChange: (value: string) => void;
  onSelectSort: (mode: SortMode) => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  return (
    tagName === 'INPUT' ||
    tagName === 'TEXTAREA' ||
    tagName === 'SELECT' ||
    target.isContentEditable
  );
}

/**
 * Renders the Home screen instant search box and sort-mode toggle pills.
 */
export function DirectoryToolbar({
  searchQuery,
  sortMode,
  isShortcutDisabled,
  isSearchDisabled = false,
  onSearchChange,
  onSelectSort,
}: DirectoryToolbarProps): ReactElement {
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const displayedQuery = isSearchDisabled ? '' : searchQuery;

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent): void => {
      if (
        event.key !== '/' ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isShortcutDisabled ||
        isSearchDisabled ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };

    window.addEventListener('keydown', handleShortcut);
    return () => {
      window.removeEventListener('keydown', handleShortcut);
    };
  }, [isShortcutDisabled, isSearchDisabled]);

  return (
    <div className={styles.controls}>
      <div className={styles.searchWrap}>
        <label htmlFor="friend-search-input" className="sr-only">
          Search friends and notes
        </label>
        <span className={styles.searchIcon} aria-hidden="true">
          <Search size={18} strokeWidth={1.85} />
        </span>
        <input
          ref={searchInputRef}
          id="friend-search-input"
          type="search"
          className={styles.searchInput}
          placeholder={
            isSearchDisabled
              ? 'Search disabled in privacy mode'
              : 'Search friends or notes…'
          }
          title={
            isSearchDisabled ? 'Turn off privacy mode to search' : undefined
          }
          aria-describedby={
            isSearchDisabled ? 'privacy-readonly-hint' : undefined
          }
          disabled={isSearchDisabled}
          value={displayedQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && displayedQuery.length > 0) {
              event.preventDefault();
              onSearchChange('');
            }
          }}
          autoComplete="off"
        />
        {!isSearchDisabled && displayedQuery.length > 0 ? (
          <button
            type="button"
            className={styles.clearSearchBtn}
            onClick={() => onSearchChange('')}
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
              onClick={() => onSelectSort(option.mode)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
