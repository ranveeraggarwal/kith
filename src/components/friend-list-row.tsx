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
import { formatDaysSinceMet } from '@/lib/dates';
import type { FriendWithStats } from '@/lib/types';

import styles from './friend-list-row.module.css';

const RECENT_MEETUP_THRESHOLD_DAYS = 7;

/** Props for the FriendListRow component. */
export interface FriendListRowProps {
  friend: FriendWithStats;
}

function formatNoteCount(noteCount: number): string {
  if (noteCount === 1) {
    return '1 note';
  }
  return `${noteCount} notes`;
}

function isRecentMeetup(daysSinceMet: number | null): boolean {
  if (daysSinceMet === null) {
    return false;
  }
  return daysSinceMet >= 0 && daysSinceMet <= RECENT_MEETUP_THRESHOLD_DAYS;
}

/**
 * Renders a tappable friend row linking to that friend's chronological profile.
 */
export function FriendListRow({ friend }: FriendListRowProps): ReactElement {
  const hasTag =
    friend.lastNameOrTag !== null && friend.lastNameOrTag.trim().length > 0;
  const recencyLabel = formatDaysSinceMet(friend.daysSinceMet);
  const badgeClassName = isRecentMeetup(friend.daysSinceMet)
    ? 'recency-badge recency-badge-recent'
    : 'recency-badge';
  const snippetText = friend.matchedSnippet;
  const isPinnedSnippet = snippetText !== null && snippetText.startsWith('Pinned: ');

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

      {snippetText !== null ? (
        <p className={styles.snippet} title={snippetText}>
          {isPinnedSnippet ? snippetText : `“${snippetText}”`}
        </p>
      ) : null}
    </Link>
  );
}
