/**
 * @fileoverview Core domain types shared across Kith UI and data adapters.
 */

/** Home directory sorting modes. */
export type SortMode = 'recent' | 'oldest' | 'notes';

/** Chronological ordering on a friend's note timeline. */
export type NoteSortOrder = 'desc' | 'asc';

/** Theme preference persisted by the user. */
export type ThemePreference = 'system' | 'light' | 'dark';

/** Authenticated user session summary. */
export interface SessionUser {
  id: string;
  email: string;
  isPreviewMode: boolean;
}

/** A friend profile owned by an authenticated user. */
export interface Friend {
  id: string;
  userId: string;
  firstName: string;
  lastNameOrTag: string | null;
  avatarUrl: string | null;
  pinnedContext: string;
  createdAt: string;
  updatedAt: string;
}

/** A rich-text note belonging to a specific friend. */
export interface Note {
  id: string;
  userId: string;
  friendId: string;
  contentHtml: string;
  contentText: string;
  /** Calendar date in YYYY-MM-DD local format. */
  noteDate: string;
  /** Whether this note counts toward "days ago I met them". */
  isMeetup: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Friend enriched with computed meetup recency and note statistics. */
export interface FriendWithStats extends Friend {
  noteCount: number;
  lastMetDate: string | null;
  daysSinceMet: number | null;
  matchedSnippet: string | null;
}

/** Input payload when creating or updating a friend. */
export interface UpsertFriendInput {
  firstName: string;
  lastNameOrTag?: string | null;
  avatarUrl?: string | null;
  pinnedContext?: string;
}

/** Input payload when creating or updating a note. */
export interface UpsertNoteInput {
  friendId: string;
  contentHtml: string;
  noteDate: string;
  isMeetup: boolean;
}

/** Auto-saved note draft persisted in localStorage. */
export interface NoteDraft {
  contentHtml: string;
  noteDate: string;
  isMeetup: boolean;
  savedAt: string;
}
