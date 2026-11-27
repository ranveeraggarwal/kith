/**
 * @fileoverview Scannable friend directory row card displaying avatar,
 * display name with optional context tag, meetup recency badge, note count,
 * and optional search-matched note snippet.
 */

'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { FriendAvatar } from '@/components/friend-avatar';
import { formatDaysSinceMet } from '@/lib/dates';
import type { FriendWithStats } from '@/lib/types';

import styles from './friend-list-row.module.css';

const RECENT_MEETUP_THRESHOLD_DAYS = 7;
const PINNED_SNIPPET_CONTEXT_BEFORE = 28;
const PINNED_SNIPPET_MAX_LENGTH = 88;

/** Props for the FriendListRow component. */
export interface FriendListRowProps {
  friend: FriendWithStats;
  searchQuery?: string;
}

/**
 * Formats a friend's total note count into a grammatically correct label.
 *
 * @param noteCount Total number of notes recorded for the friend.
 * @returns Human-readable note count label.
 */
function formatNoteCount(noteCount: number): string {
  if (noteCount === 1) {
    return '1 note';
  }
  return `${noteCount} notes`;
}

/**
 * Determines whether a meetup recency count qualifies for the recent sage pill.
 *
 * @param daysSinceMet Whole calendar days elapsed since the latest meetup.
 * @returns True when the friend was met within the last 7 days (inclusive).
 */
function isRecentMeetup(daysSinceMet: number | null): boolean {
  if (daysSinceMet === null) {
    return false;
  }
  return daysSinceMet >= 0 && daysSinceMet <= RECENT_MEETUP_THRESHOLD_DAYS;
}

function normalizeSearchValue(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function buildPinnedContextExcerpt(
  friend: FriendWithStats,
  searchQuery: string,
): string | null {
  const normalizedQuery = normalizeSearchValue(searchQuery);
  if (normalizedQuery.length === 0 || friend.matchedSnippet !== null) {
    return null;
  }

  const first = normalizeSearchValue(friend.firstName);
  const tag = normalizeSearchValue(friend.lastNameOrTag ?? '');
  const combined = tag.length > 0 ? `${first} ${tag}` : first;
  if (combined.includes(normalizedQuery)) {
    return null;
  }

  const collapsed = friend.pinnedContext.replace(/\s+/g, ' ').trim();
  const matchIndex = collapsed.toLowerCase().indexOf(normalizedQuery);
  if (matchIndex < 0) {
    return null;
  }

  let start = Math.max(0, matchIndex - PINNED_SNIPPET_CONTEXT_BEFORE);
  if (start > 0) {
    const nextSpace = collapsed.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchIndex) {
      start = nextSpace + 1;
    }
  }
  const minEnd = matchIndex + normalizedQuery.length;
  let end = Math.min(collapsed.length, Math.max(minEnd, start + PINNED_SNIPPET_MAX_LENGTH));
  if (end < collapsed.length) {
    const prevSpace = collapsed.lastIndexOf(' ', end);
    if (prevSpace >= minEnd) {
      end = prevSpace;
    }
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < collapsed.length ? '…' : '';
  return `${prefix}${collapsed.slice(start, end).trim()}${suffix}`;
}

/**
 * Renders a tappable friend row linking to that friend's chronological profile.
 */
export function FriendListRow({
  friend,
  searchQuery = '',
}: FriendListRowProps): ReactElement {
  const hasTag =
    friend.lastNameOrTag !== null && friend.lastNameOrTag.trim().length > 0;
  const recencyLabel = formatDaysSinceMet(friend.daysSinceMet);
  const badgeClassName = isRecentMeetup(friend.daysSinceMet)
    ? 'recency-badge recency-badge-recent'
    : 'recency-badge';
  const pinnedExcerpt = buildPinnedContextExcerpt(friend, searchQuery);

  return (
    <Link href={`/friends/${friend.id}`} className={styles.rowLink}>
      <div className={styles.mainRow}>
        <FriendAvatar
          friendId={friend.id}
          firstName={friend.firstName}
          lastNameOrTag={friend.lastNameOrTag}
          avatarUrl={friend.avatarUrl}
          size="md"
        />

        <div className={styles.identity}>
          <div className={styles.nameLine}>
            <span className={styles.firstName}>{friend.firstName}</span>
            {hasTag ? (
              <span className={styles.tag}>· {friend.lastNameOrTag}</span>
            ) : null}
          </div>
          <div className={styles.metaLine}>
            <span>{formatNoteCount(friend.noteCount)}</span>
          </div>
        </div>

        <div className={styles.trailing}>
          <span className={badgeClassName}>{recencyLabel}</span>
          <span className={styles.chevron} aria-hidden="true">
            <ChevronRight size={18} strokeWidth={1.75} />
          </span>
        </div>
      </div>

      {friend.matchedSnippet !== null ? (
        <p className={styles.snippet} title={friend.matchedSnippet}>
          “{friend.matchedSnippet}”
        </p>
      ) : null}

      {pinnedExcerpt !== null ? (
        <p className={styles.snippet} title={friend.pinnedContext}>
          Pinned: {pinnedExcerpt}
        </p>
      ) : null}
    </Link>
  );
}
