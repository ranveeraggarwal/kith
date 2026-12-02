/**
 * @fileoverview Friend Detail profile header card with back link, 64px avatar,
 * display name, meetup recency badge, and Edit/Delete profile actions.
 */

'use client';

import { ArrowLeft, Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { FriendAvatar } from '@/components/friend-avatar';
import { formatDaysSinceMet } from '@/lib/dates';
import { PRIVACY_READONLY_HINT, scrambleText } from '@/lib/privacy-scramble';
import type { Friend } from '@/lib/types';

import styles from '@/app/friends/[id]/friend-detail.module.css';

const RECENT_BADGE_THRESHOLD_DAYS = 7;

/** Props for the FriendProfileHeader component. */
export interface FriendProfileHeaderProps {
  friend: Friend;
  daysSinceMet: number | null;
  noteCount: number;
  isPrivacyMode?: boolean;
  onEditFriend: () => void;
  onDeleteFriend: () => void;
}

function getRecencyBadgeClass(daysSinceMet: number | null): string {
  if (
    daysSinceMet !== null &&
    daysSinceMet >= 0 &&
    daysSinceMet <= RECENT_BADGE_THRESHOLD_DAYS
  ) {
    return 'recency-badge recency-badge-recent';
  }
  return 'recency-badge';
}

function formatDisplayTag(
  lastNameOrTag: string | null,
  isPrivacyMode: boolean,
): string | null {
  if (lastNameOrTag === null) {
    return null;
  }
  return isPrivacyMode ? scrambleText(lastNameOrTag) : lastNameOrTag;
}

/**
 * Renders the back navigation link and friend identity card at the top of
 * `/friends/[id]`.
 */
export function FriendProfileHeader({
  friend,
  daysSinceMet,
  noteCount,
  isPrivacyMode = false,
  onEditFriend,
  onDeleteFriend,
}: FriendProfileHeaderProps): ReactElement {
  const noteCountLabel = noteCount === 1 ? '1 note' : `${noteCount} notes`;
  const displayFirstName = isPrivacyMode
    ? scrambleText(friend.firstName)
    : friend.firstName;
  const displayTag = formatDisplayTag(friend.lastNameOrTag, isPrivacyMode);

  return (
    <>
      <Link id="back-to-home-link" href="/" className={styles.backLink}>
        <ArrowLeft size={17} strokeWidth={2} aria-hidden="true" />
        <span>Back to friends</span>
      </Link>

      <section
        className={`journal-card ${styles.profileCard}`}
        aria-label="Friend profile"
      >
        <div className={styles.profileTop}>
          <FriendAvatar
            friendId={friend.id}
            firstName={friend.firstName}
            lastNameOrTag={friend.lastNameOrTag}
            avatarUrl={friend.avatarUrl}
            size="lg"
          />

          <div className={styles.identity}>
            <h1 className={`serif-heading ${styles.friendName}`}>
              {displayFirstName}
              {displayTag !== null ? (
                <span className={styles.friendTag}> · {displayTag}</span>
              ) : null}
            </h1>
            <div className={styles.statsRow}>
              <span className={getRecencyBadgeClass(daysSinceMet)}>
                {formatDaysSinceMet(daysSinceMet)}
              </span>
              <span className={styles.noteCount}>{noteCountLabel}</span>
            </div>
          </div>
        </div>

        <div className={styles.profileActions}>
          <button
            id="edit-friend-button"
            type="button"
            className={`btn btn-secondary ${styles.editActionBtn}`}
            disabled={isPrivacyMode}
            title={isPrivacyMode ? PRIVACY_READONLY_HINT : undefined}
            aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
            onClick={onEditFriend}
          >
            <Pencil size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>Edit Friend</span>
          </button>

          <button
            id="delete-friend-button"
            type="button"
            className={`btn ${styles.deleteActionBtn}`}
            disabled={isPrivacyMode}
            title={isPrivacyMode ? PRIVACY_READONLY_HINT : undefined}
            aria-describedby={isPrivacyMode ? 'privacy-readonly-hint' : undefined}
            onClick={onDeleteFriend}
            aria-label="Delete friend"
          >
            <Trash2 size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>Delete</span>
          </button>
        </div>
      </section>
    </>
  );
}
