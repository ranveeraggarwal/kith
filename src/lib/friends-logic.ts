/**
 * @fileoverview Pure domain helpers for computing friend meetup statistics,
 * sorting the friend directory, filtering with note-body snippets, and
 * ordering chronological note timelines.
 */

import { daysBetweenLocalDates } from '@/lib/dates';
import type { Friend, FriendWithStats, Note, NoteSortOrder, SortMode } from '@/lib/types';

const SNIPPET_CONTEXT_BEFORE = 32;
const SNIPPET_MAX_LENGTH = 96;
const COMBINING_MARKS_PATTERN = /[\u0300-\u036f]/g;

function foldSearchChars(value: string): string {
  return value.normalize('NFD').replace(COMBINING_MARKS_PATTERN, '').toLowerCase();
}

/** Normalizes text for whitespace-, case-, and diacritic-insensitive search. */
export function normalizeSearchText(value: string): string {
  return foldSearchChars(value.replace(/\s+/g, ' ').trim());
}

function compareAscii(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function compareTimestamps(left: string, right: string): number {
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
    return leftMs - rightMs;
  }
  return compareAscii(left, right);
}

function compareNotes(left: Note, right: Note, order: NoteSortOrder): number {
  const dateDiff = order === 'desc'
    ? compareAscii(right.noteDate, left.noteDate)
    : compareAscii(left.noteDate, right.noteDate);
  if (dateDiff !== 0) {
    return dateDiff;
  }
  return order === 'desc'
    ? compareTimestamps(right.createdAt, left.createdAt)
    : compareTimestamps(left.createdAt, right.createdAt);
}

function compareFriendNameAsc(left: FriendWithStats, right: FriendWithStats): number {
  const firstDiff = left.firstName.localeCompare(right.firstName, 'en', { sensitivity: 'base' });
  if (firstDiff !== 0) {
    return firstDiff;
  }
  return (left.lastNameOrTag ?? '').localeCompare(right.lastNameOrTag ?? '', 'en', { sensitivity: 'base' });
}

function compareLastMetDates(leftDate: string | null, rightDate: string | null, direction: 'desc' | 'asc'): number {
  if (leftDate === rightDate) {
    return 0;
  }
  if (leftDate === null) {
    return 1;
  }
  if (rightDate === null) {
    return -1;
  }
  return direction === 'desc' ? compareAscii(rightDate, leftDate) : compareAscii(leftDate, rightDate);
}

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

function matchesFriendName(friend: FriendWithStats, normalizedQuery: string): boolean {
  const first = normalizeSearchText(friend.firstName);
  const tag = normalizeSearchText(friend.lastNameOrTag ?? '');
  const combinedName = tag.length > 0 ? `${first} ${tag}` : first;
  return combinedName.includes(normalizedQuery);
}

function findNewestMatchingNote(friendNotes: readonly Note[], normalizedQuery: string): Note | null {
  let newestMatch: Note | null = null;
  for (const note of friendNotes) {
    if (!normalizeSearchText(note.contentText).includes(normalizedQuery)) {
      continue;
    }
    if (newestMatch === null || compareNotes(note, newestMatch, 'desc') < 0) {
      newestMatch = note;
    }
  }
  return newestMatch;
}

/** Finds original UTF-16 start/end bounds for a normalized query in collapsed text. */
export function findSearchMatchBounds(text: string, normalizedQuery: string): { start: number; end: number } | null {
  if (normalizedQuery.length === 0) {
    return null;
  }
  const folded = foldSearchChars(text);
  const foldedStart = folded.indexOf(normalizedQuery);
  if (foldedStart < 0) {
    return null;
  }
  const foldedEnd = foldedStart + normalizedQuery.length;
  let origStart = -1;
  let cursor = 0;
  let utf16Index = 0;
  for (const ch of text) {
    const step = foldSearchChars(ch).length;
    if (origStart === -1 && step > 0 && cursor + step > foldedStart) {
      origStart = utf16Index;
    }
    cursor += step;
    utf16Index += ch.length;
    if (cursor >= foldedEnd && origStart !== -1) {
      let origEnd = utf16Index;
      while (origEnd < text.length) {
        const nextCp = text.codePointAt(origEnd);
        const nextCh = nextCp !== undefined ? String.fromCodePoint(nextCp) : '';
        if (nextCh.length === 0 || foldSearchChars(nextCh).length > 0) {
          break;
        }
        origEnd += nextCh.length;
      }
      return { start: origStart, end: origEnd };
    }
  }
  return null;
}

function extractMatchedSnippet(contentText: string, normalizedQuery: string): string {
  const collapsed = contentText.replace(/\s+/g, ' ').trim();
  const bounds = findSearchMatchBounds(collapsed, normalizedQuery);
  let start = bounds === null ? 0 : Math.max(0, bounds.start - SNIPPET_CONTEXT_BEFORE);
  if (bounds !== null && start > 0) {
    const nextSpace = collapsed.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < bounds.start) {
      start = nextSpace + 1;
    }
  }
  const minEnd = bounds === null ? 0 : bounds.end;
  let end = Math.min(collapsed.length, Math.max(minEnd, start + SNIPPET_MAX_LENGTH));
  if (bounds !== null && end < collapsed.length) {
    const prevSpace = collapsed.lastIndexOf(' ', end);
    if (prevSpace >= minEnd) {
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

/** Computes meetup recency and note statistics for a single friend. */
export function computeFriendStats(friend: Friend, friendNotes: readonly Note[], todayIso?: string): FriendWithStats {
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
  const daysSinceMet = lastMetDate !== null ? daysBetweenLocalDates(lastMetDate, todayIso) : null;
  return {
    ...friend,
    noteCount,
    lastMetDate,
    daysSinceMet,
    matchedSnippet: null,
    matchedSnippetSource: null,
  };
}

/** Enriches a list of friends with computed meetup recency and note counts. */
export function computeFriendsWithStats(friends: readonly Friend[], notes: readonly Note[], todayIso?: string): FriendWithStats[] {
  const notesByFriend = groupNotesByFriendId(notes);
  return friends.map((friend: Friend): FriendWithStats => computeFriendStats(friend, notesByFriend.get(friend.id) ?? [], todayIso));
}

/** Sorts friends according to the active sort mode without mutating input. */
export function sortFriends(friends: readonly FriendWithStats[], mode: SortMode): FriendWithStats[] {
  return [...friends].sort((left: FriendWithStats, right: FriendWithStats): number => {
    if (mode === 'notes') {
      const countDiff = right.noteCount - left.noteCount;
      if (countDiff !== 0) {
        return countDiff;
      }
      const dateDiff = compareLastMetDates(left.lastMetDate, right.lastMetDate, 'desc');
      return dateDiff !== 0 ? dateDiff : compareFriendNameAsc(left, right);
    }
    const direction = mode === 'recent' ? 'desc' : 'asc';
    const dateDiff = compareLastMetDates(left.lastMetDate, right.lastMetDate, direction);
    if (dateDiff !== 0) {
      return dateDiff;
    }
    if (left.lastMetDate === null && right.lastMetDate === null) {
      const createdDiff = compareTimestamps(right.createdAt, left.createdAt);
      if (createdDiff !== 0) {
        return createdDiff;
      }
    }
    return compareFriendNameAsc(left, right);
  });
}

/** Filters friends across profile fields and note bodies with snippets. */
export function filterFriends(friends: readonly FriendWithStats[], notes: readonly Note[], query: string): FriendWithStats[] {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) {
    return friends.map(
      (friend: FriendWithStats): FriendWithStats => ({
        ...friend,
        matchedSnippet: null,
        matchedSnippetSource: null,
      }),
    );
  }
  const notesByFriend = groupNotesByFriendId(notes);
  const results: FriendWithStats[] = [];
  for (const friend of friends) {
    if (matchesFriendName(friend, normalizedQuery)) {
      results.push({ ...friend, matchedSnippet: null, matchedSnippetSource: null });
      continue;
    }
    if (normalizeSearchText(friend.pinnedContext).includes(normalizedQuery)) {
      results.push({
        ...friend,
        matchedSnippet: `Pinned: ${extractMatchedSnippet(friend.pinnedContext, normalizedQuery)}`,
        matchedSnippetSource: 'pinned',
      });
      continue;
    }
    const matchedNote = findNewestMatchingNote(notesByFriend.get(friend.id) ?? [], normalizedQuery);
    if (matchedNote !== null) {
      results.push({
        ...friend,
        matchedSnippet: extractMatchedSnippet(matchedNote.contentText, normalizedQuery),
        matchedSnippetSource: 'note',
      });
    }
  }
  return results;
}

/** Sorts notes chronologically by noteDate and createdAt without mutation. */
export function sortNotesChronologically(notes: readonly Note[], order: NoteSortOrder): Note[] {
  return [...notes].sort((left: Note, right: Note): number => compareNotes(left, right, order));
}
