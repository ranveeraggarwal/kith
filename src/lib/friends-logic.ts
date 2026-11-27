/**
 * @fileoverview Pure domain helpers for computing friend meetup statistics,
 * sorting the friend directory, filtering with note-body snippets, and
 * ordering chronological note timelines.
 */

import { daysBetweenLocalDates } from '@/lib/dates';
import type {
  Friend,
  FriendWithStats,
  Note,
  NoteSortOrder,
  SortMode,
} from '@/lib/types';

const SNIPPET_CONTEXT_BEFORE = 32;
const SNIPPET_MAX_LENGTH = 96;

/** Compares two friends alphabetically by first name, then optional tag. */
function compareFriendNameAsc(left: FriendWithStats, right: FriendWithStats): number {
  const firstDiff = left.firstName.localeCompare(right.firstName, 'en', {
    sensitivity: 'base',
  });
  if (firstDiff !== 0) {
    return firstDiff;
  }
  return (left.lastNameOrTag ?? '').localeCompare(right.lastNameOrTag ?? '', 'en', {
    sensitivity: 'base',
  });
}

/** Compares nullable YYYY-MM-DD dates, placing non-null dates before null. */
function compareLastMetDates(
  leftDate: string | null,
  rightDate: string | null,
  direction: 'desc' | 'asc',
): number {
  if (leftDate === null && rightDate === null) {
    return 0;
  }
  if (leftDate === null) {
    return 1;
  }
  if (rightDate === null) {
    return -1;
  }
  if (direction === 'desc') {
    return rightDate.localeCompare(leftDate);
  }
  return leftDate.localeCompare(rightDate);
}

/** Groups notes into a lookup map keyed by friendId. */
function groupNotesByFriendId(notes: readonly Note[]): Map<string, Note[]> {
  const grouped = new Map<string, Note[]>();
  for (const note of notes) {
    const existing = grouped.get(note.friendId);
    if (existing !== undefined) {
      existing.push(note);
    } else {
      grouped.set(note.friendId, [note]);
    }
  }
  return grouped;
}

/** Checks whether a friend's profile fields match a lowercase search query. */
function matchesFriendProfile(
  friend: FriendWithStats,
  normalizedQuery: string,
): boolean {
  if (friend.firstName.toLowerCase().includes(normalizedQuery)) {
    return true;
  }
  if (
    friend.lastNameOrTag !== null &&
    friend.lastNameOrTag.toLowerCase().includes(normalizedQuery)
  ) {
    return true;
  }
  return friend.pinnedContext.toLowerCase().includes(normalizedQuery);
}

/** Extracts a single-line excerpt centered around a matched substring. */
function extractMatchedSnippet(contentText: string, normalizedQuery: string): string {
  const collapsed = contentText.replace(/\s+/g, ' ').trim();
  const matchIndex = collapsed.toLowerCase().indexOf(normalizedQuery);
  if (matchIndex < 0) {
    return collapsed.slice(0, SNIPPET_MAX_LENGTH);
  }

  let start = Math.max(0, matchIndex - SNIPPET_CONTEXT_BEFORE);
  if (start > 0) {
    const nextSpace = collapsed.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchIndex) {
      start = nextSpace + 1;
    }
  }

  const minEnd = matchIndex + normalizedQuery.length;
  let end = Math.min(collapsed.length, Math.max(minEnd, start + SNIPPET_MAX_LENGTH));
  if (end < collapsed.length) {
    const prevSpace = collapsed.lastIndexOf(' ', end);
    if (prevSpace >= minEnd) {
      end = prevSpace;
    }
  }

  const excerpt = collapsed.slice(start, end).trim();
  const prefix = start > 0 ? '…' : '';
  const suffix = end < collapsed.length ? '…' : '';
  return `${prefix}${excerpt}${suffix}`;
}

/**
 * Computes meetup recency and note statistics for a single friend. Only notes
 * with `isMeetup === true` affect `lastMetDate` and `daysSinceMet`, while
 * `noteCount` counts all notes for that friend.
 *
 * @param friend Base friend profile.
 * @param friendNotes Notes associated with the friend.
 * @param todayIso Optional local YYYY-MM-DD reference date.
 * @returns Friend enriched with computed stats and null matchedSnippet.
 */
export function computeFriendStats(
  friend: Friend,
  friendNotes: readonly Note[],
  todayIso?: string,
): FriendWithStats {
  let noteCount = 0;
  let lastMetDate: string | null = null;

  for (const note of friendNotes) {
    if (note.friendId !== friend.id) {
      continue;
    }
    noteCount += 1;
    if (note.isMeetup && (lastMetDate === null || note.noteDate > lastMetDate)) {
      lastMetDate = note.noteDate;
    }
  }

  const daysSinceMet = lastMetDate !== null
    ? daysBetweenLocalDates(lastMetDate, todayIso)
    : null;

  return {
    ...friend,
    noteCount,
    lastMetDate,
    daysSinceMet,
    matchedSnippet: null,
  };
}

/**
 * Enriches a list of friends with computed meetup recency and note counts.
 *
 * @param friends Friends to enrich.
 * @param notes All notes belonging to the current user.
 * @param todayIso Optional local YYYY-MM-DD reference date.
 * @returns Friends enriched with stats in original input order.
 */
export function computeFriendsWithStats(
  friends: readonly Friend[],
  notes: readonly Note[],
  todayIso?: string,
): FriendWithStats[] {
  const notesByFriend = groupNotesByFriendId(notes);
  return friends.map((friend: Friend): FriendWithStats => {
    return computeFriendStats(friend, notesByFriend.get(friend.id) ?? [], todayIso);
  });
}

/**
 * Sorts friends for the home directory according to the active sort mode
 * without mutating the input array.
 *
 * @param friends Friends with computed stats.
 * @param mode Active sort mode ('recent', 'oldest', or 'notes').
 * @returns New sorted array of friends.
 */
export function sortFriends(
  friends: readonly FriendWithStats[],
  mode: SortMode,
): FriendWithStats[] {
  const copy = [...friends];

  copy.sort((left: FriendWithStats, right: FriendWithStats): number => {
    if (mode === 'notes') {
      const countDiff = right.noteCount - left.noteCount;
      if (countDiff !== 0) {
        return countDiff;
      }
      const dateDiff = compareLastMetDates(left.lastMetDate, right.lastMetDate, 'desc');
      if (dateDiff !== 0) {
        return dateDiff;
      }
      return compareFriendNameAsc(left, right);
    }

    const direction = mode === 'recent' ? 'desc' : 'asc';
    const dateDiff = compareLastMetDates(left.lastMetDate, right.lastMetDate, direction);
    if (dateDiff !== 0) {
      return dateDiff;
    }
    if (left.lastMetDate === null && right.lastMetDate === null) {
      const createdDiff = right.createdAt.localeCompare(left.createdAt);
      if (createdDiff !== 0) {
        return createdDiff;
      }
    }
    return compareFriendNameAsc(left, right);
  });

  return copy;
}

/**
 * Filters friends by a case-insensitive substring query across first name,
 * optional tag, pinned context, and note bodies. Populates `matchedSnippet`
 * when a match occurs inside a note body rather than profile fields.
 *
 * @param friends Friends with computed stats.
 * @param notes All notes belonging to the current user.
 * @param query User-entered search string.
 * @returns Filtered friends with updated `matchedSnippet` values.
 */
export function filterFriends(
  friends: readonly FriendWithStats[],
  notes: readonly Note[],
  query: string,
): FriendWithStats[] {
  const trimmedQuery = query.trim();
  if (trimmedQuery.length === 0) {
    return friends.map((friend: FriendWithStats): FriendWithStats => ({
      ...friend,
      matchedSnippet: null,
    }));
  }

  const normalizedQuery = trimmedQuery.toLowerCase();
  const notesByFriend = groupNotesByFriendId(notes);
  const results: FriendWithStats[] = [];

  for (const friend of friends) {
    if (matchesFriendProfile(friend, normalizedQuery)) {
      results.push({ ...friend, matchedSnippet: null });
      continue;
    }

    const friendNotes = sortNotesChronologically(
      notesByFriend.get(friend.id) ?? [],
      'desc',
    );
    const matchedNote = friendNotes.find((note: Note): boolean => {
      return note.contentText.toLowerCase().includes(normalizedQuery);
    });

    if (matchedNote !== undefined) {
      results.push({
        ...friend,
        matchedSnippet: extractMatchedSnippet(matchedNote.contentText, normalizedQuery),
      });
    }
  }

  return results;
}

/**
 * Sorts a friend's notes chronologically by `noteDate`, breaking same-day ties
 * by `createdAt`, without mutating the input array.
 *
 * @param notes Notes to sort.
 * @param order Chronological direction ('desc' newest first, 'asc' oldest first).
 * @returns New chronologically sorted array of notes.
 */
export function sortNotesChronologically(
  notes: readonly Note[],
  order: NoteSortOrder,
): Note[] {
  const copy = [...notes];
  copy.sort((left: Note, right: Note): number => {
    const dateDiff = order === 'desc'
      ? right.noteDate.localeCompare(left.noteDate)
      : left.noteDate.localeCompare(right.noteDate);
    if (dateDiff !== 0) {
      return dateDiff;
    }
    return order === 'desc'
      ? right.createdAt.localeCompare(left.createdAt)
      : left.createdAt.localeCompare(right.createdAt);
  });
  return copy;
}
