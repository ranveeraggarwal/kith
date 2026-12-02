/**
 * @fileoverview Scannable friend directory row card displaying avatar,
 * display name with optional context tag, meetup recency badge, note count,
 * and optional search-matched note or pinned context snippet.
 */

'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { FriendAvatar } from '@/components/friend-avatar';
import { usePrivacyMode } from '@/components/privacy-context';
import { formatDaysSinceMet } from '@/lib/dates';
import { scrambleText } from '@/lib/privacy-scramble';
import type { FriendWithStats } from '@/lib/types';

import styles from './friend-list-row.module.css';

const RECENT_MEETUP_THRESHOLD_DAYS = 7;
const PINNED_SNIPPET_PREFIX = 'Pinned: ';

/** Props for the FriendListRow component. */
export interface FriendListRowProps {
  friend: FriendWithStats;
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

function formatDisplayTag(
  lastNameOrTag: string | null,
  isPrivacyMode: boolean,
): string | null {
  if (lastNameOrTag === null || lastNameOrTag.trim().length === 0) {
    return null;
  }
  return isPrivacyMode ? scrambleText(lastNameOrTag) : lastNameOrTag;
}

function formatDisplaySnippet(
  snippet: string | null,
  isPinned: boolean,
  isPrivacyMode: boolean,
): string | null {
  if (snippet === null || !isPrivacyMode) {
    return snippet;
  }
  if (isPinned && snippet.startsWith(PINNED_SNIPPET_PREFIX)) {
    const body = snippet.slice(PINNED_SNIPPET_PREFIX.length);
    return `${PINNED_SNIPPET_PREFIX}${scrambleText(body)}`;
  }
  return scrambleText(snippet);
}

/**
 * Renders a tappable friend row linking to that friend's chronological profile.
 */
export function FriendListRow({ friend }: FriendListRowProps): ReactElement {
  const { isPrivacyMode } = usePrivacyMode();
  const displayFirstName = isPrivacyMode
    ? scrambleText(friend.firstName)
    : friend.firstName;
  const displayTag = formatDisplayTag(friend.lastNameOrTag, isPrivacyMode);
  const recencyLabel = formatDaysSinceMet(friend.daysSinceMet);
  const badgeClassName = isRecentMeetup(friend.daysSinceMet)
    ? 'recency-badge recency-badge-recent'
    : 'recency-badge';
  const isPinnedSnippet = friend.matchedSnippetSource === 'pinned';
  const displaySnippet = formatDisplaySnippet(
    friend.matchedSnippet,
    isPinnedSnippet,
    isPrivacyMode,
  );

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
            <span className={styles.firstName}>{displayFirstName}</span>
            {displayTag !== null ? (
              <span className={styles.tag}>· {displayTag}</span>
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

      {displaySnippet !== null ? (
        <p className={styles.snippet} title={displaySnippet}>
          {isPinnedSnippet ? displaySnippet : `“${displaySnippet}”`}
        </p>
      ) : null}
    </Link>
  );
}
