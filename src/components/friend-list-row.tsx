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
import { findSearchMatchBounds, normalizeSearchText } from '@/lib/friends-logic';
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

function buildPinnedContextExcerpt(
  friend: FriendWithStats,
  searchQuery: string,
): string | null {
  const normalizedQuery = normalizeSearchText(searchQuery);
  if (normalizedQuery.length === 0 || friend.matchedSnippet !== null) {
    return null;
  }

  const first = normalizeSearchText(friend.firstName);
  const tag = normalizeSearchText(friend.lastNameOrTag ?? '');
  const combined = tag.length > 0 ? `${first} ${tag}` : first;
  if (combined.includes(normalizedQuery)) {
    return null;
  }

  const collapsed = friend.pinnedContext.replace(/\s+/g, ' ').trim();
  const bounds = findSearchMatchBounds(collapsed, normalizedQuery);
  if (bounds === null) {
    return null;
  }

  let start = Math.max(0, bounds.start - PINNED_SNIPPET_CONTEXT_BEFORE);
  if (start > 0) {
    const nextSpace = collapsed.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < bounds.start) {
      start = nextSpace + 1;
    }
  }
  let end = Math.min(collapsed.length, Math.max(bounds.end, start + PINNED_SNIPPET_MAX_LENGTH));
  if (end < collapsed.length) {
    const prevSpace = collapsed.lastIndexOf(' ', end);
    if (prevSpace >= bounds.end) {
      end = prevSpace;
    }
  }
  if (start > 0 && collapsed.charCodeAt(start) >= 0xdc00 && collapsed.charCodeAt(start) <= 0xdfff) {
    start -= 1;
  }
  if (end > start && end < collapsed.length && collapsed.charCodeAt(end - 1) >= 0xd800 && collapsed.charCodeAt(end - 1) <= 0xdbff) {
    end += 1;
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
