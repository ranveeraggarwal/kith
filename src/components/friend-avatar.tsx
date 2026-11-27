/**
 * @fileoverview Circular friend avatar displaying either an uploaded photo or a
 * deterministic warm-toned initials badge.
 */

'use client';

import type { ReactElement } from 'react';
import { useEffect, useState } from 'react';

import { getAvatarSwatch, getFriendInitials } from '@/lib/avatar-image';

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
  const [imageFailed, setImageFailed] = useState<boolean>(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const sizeClass = getSizeClassName(size);
  const showImage =
    avatarUrl !== null && avatarUrl.trim().length > 0 && !imageFailed;

  if (showImage) {
    return (
      <span className={`${styles.avatar} ${sizeClass}`} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={avatarUrl}
          alt=""
          className={styles.image}
          onError={() => {
            setImageFailed(true);
          }}
        />
      </span>
    );
  }

  const initials = getFriendInitials(firstName, lastNameOrTag);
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
