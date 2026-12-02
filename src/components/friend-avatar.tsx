/**
 * @fileoverview Circular friend avatar displaying either an uploaded photo or a
 * deterministic warm-toned initials badge.
 */

'use client';

import type { ReactElement } from 'react';
import { useState } from 'react';

import { usePrivacyMode } from '@/components/privacy-context';
import { getAvatarSwatch, getFriendInitials } from '@/lib/avatar-image';
import { scrambleText } from '@/lib/privacy-scramble';

import styles from './friend-avatar.module.css';

/** Supported circular avatar diameter variants. */
export type FriendAvatarSize = 'sm' | 'md' | 'lg';

/** Props for the FriendAvatar component. */
export interface FriendAvatarProps {
  friendId: string;
  firstName: string;
  lastNameOrTag: string | null;
  avatarUrl: string | null;
  size?: FriendAvatarSize;
}

/**
 * Resolves the CSS size class for a given avatar diameter variant.
 *
 * @param size Requested avatar size variant.
 * @returns Scoped CSS class name.
 */
function getSizeClassName(size: FriendAvatarSize): string {
  if (size === 'sm') {
    return styles.sizeSm;
  }
  if (size === 'lg') {
    return styles.sizeLg;
  }
  return styles.sizeMd;
}

/**
 * Renders a friend's avatar image with automatic fallback to warm initials.
 */
export function FriendAvatar({
  friendId,
  firstName,
  lastNameOrTag,
  avatarUrl,
  size = 'md',
}: FriendAvatarProps): ReactElement {
  const { isPrivacyMode } = usePrivacyMode();
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const sizeClass = getSizeClassName(size);
  const showImage =
    !isPrivacyMode &&
    avatarUrl !== null &&
    avatarUrl.trim().length > 0 &&
    failedAvatarUrl !== avatarUrl;

  if (showImage) {
    return (
      <span className={`${styles.avatar} ${sizeClass}`} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={avatarUrl}
          alt=""
          className={styles.image}
          onError={() => {
            setFailedAvatarUrl(avatarUrl);
          }}
        />
      </span>
    );
  }

  const displayFirstName = isPrivacyMode ? scrambleText(firstName) : firstName;
  const displayLastNameOrTag =
    isPrivacyMode && lastNameOrTag !== null
      ? scrambleText(lastNameOrTag)
      : lastNameOrTag;
  const initials = getFriendInitials(displayFirstName, displayLastNameOrTag);
  const swatch = getAvatarSwatch(friendId);

  return (
    <span
      className={`${styles.avatar} ${sizeClass}`}
      style={{
        backgroundColor: swatch.background,
        color: swatch.foreground,
      }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}
