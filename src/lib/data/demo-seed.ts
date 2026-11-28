/**
 * @fileoverview Local Preview Mode seed fixtures and validated `localStorage`
 * read/write helpers with quota-safe error handling.
 */

import { isValidIsoDate, subtractDaysIso } from '@/lib/dates';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import type { Friend, Note, SessionUser } from '@/lib/types';

/** Stable synthetic user ID used by Local Preview Mode. */
export const DEMO_USER_ID = 'demo-user-local';

type SeedFriendSpec = readonly [string, string, string | null, string, number];
type SeedNoteSpec = readonly [string, string, number, boolean, string];

const SEED_FRIENDS: readonly SeedFriendSpec[] = [
  ['demo-friend-maya', 'Maya', 'Design studio', 'Partner: Sam · Peanut allergy · Moving to Brooklyn in spring', 60],
  ['demo-friend-devon', 'Devon', 'Running club', 'Training for Chicago Marathon · Loves cortados', 45],
  ['demo-friend-priya-college', 'Priya', 'College', 'Lives in Seattle · Product lead at a climate startup · Loves matcha & mysteries', 120],
  ['demo-friend-priya-work', 'Priya', 'Work', '', 10],
];

const SEED_NOTES: readonly SeedNoteSpec[] = [
  ['demo-note-maya-1', 'demo-friend-maya', 0, true, '<p>Grabbed lunch near the studio. <strong>Sam</strong> got the architecture fellowship, so they are moving to <em>Cobble Hill</em> in April.</p><ul><li>Ask how apartment hunting went</li><li>Recommend the bakery on Court St</li></ul>'],
  ['demo-note-maya-2', 'demo-friend-maya', 14, true, '<p>Walked through the botanical garden after her brand sprint wrapped. She is loving ceramics on <em>Thursday nights</em>.</p>'],
  ['demo-note-maya-3', 'demo-friend-maya', 42, true, '<p>Coffee catch-up at Sey. Mentioned wanting to plan a <strong>two-week trip to Kyoto</strong> next autumn.</p>'],
  ['demo-note-devon-1', 'demo-friend-devon', 5, true, '<p>Ten-mile tempo loop along the river, then cortados at the corner cafe. <strong>Chicago Marathon</strong> training block is feeling strong.</p><ul><li>Switched to new long-run trainers</li><li>Sister is visiting next month</li></ul>'],
  ['demo-note-devon-2', 'demo-friend-devon', 19, true, '<p>Easy recovery jog in the park. Recommended <em>Born to Run</em> and a great Thai spot near his office.</p>'],
  ['demo-note-priya-1', 'demo-friend-priya-college', 1, false, '<p><strong>Gift idea:</strong> Hardcover copy of <em>The Thursday Murder Club</em> and a tin of ceremonial uji matcha for her birthday.</p>'],
  ['demo-note-priya-2', 'demo-friend-priya-college', 23, true, '<p>Dinner while she was in town for a conference. Her team just shipped their <strong>grid battery dashboard</strong>.</p><ul><li>Check in on her Rainier hike</li><li>Send photos from the reunion</li></ul>'],
  ['demo-note-priya-3', 'demo-friend-priya-college', 58, true, '<p>Long Sunday phone call. Adopted a rescue greyhound named <em>Milo</em> who sleeps eighteen hours a day.</p>'],
  ['demo-note-priya-4', 'demo-friend-priya-college', 95, true, '<p>Met up at the farmers market. Talked about looking for a small townhouse with space for a backyard herb garden.</p>'],
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasStrings(record: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every((key) => typeof record[key] === 'string');
}

function isStringOrNull(value: unknown): value is string | null {
  return typeof value === 'string' || value === null;
}

/** Validates an untrusted value from `localStorage` as a `SessionUser`. */
export function isSessionUser(value: unknown): value is SessionUser {
  return isRecord(value) && hasStrings(value, ['id', 'email']) && typeof value.isPreviewMode === 'boolean';
}

/** Validates an untrusted value from `localStorage` as a `Friend`. */
export function isFriend(value: unknown): value is Friend {
  return (
    isRecord(value) &&
    hasStrings(value, ['id', 'userId', 'firstName', 'pinnedContext', 'createdAt', 'updatedAt']) &&
    isStringOrNull(value.lastNameOrTag) &&
    isStringOrNull(value.avatarUrl)
  );
}

/** Validates an untrusted value from `localStorage` as a `Note` with a real ISO date. */
export function isNote(value: unknown): value is Note {
  return (
    isRecord(value) &&
    hasStrings(value, ['id', 'userId', 'friendId', 'contentHtml', 'contentText', 'createdAt', 'updatedAt']) &&
    typeof value.noteDate === 'string' &&
    isValidIsoDate(value.noteDate) &&
    typeof value.isMeetup === 'boolean'
  );
}

/** Safely returns browser `localStorage`, catching SecurityError if blocked. */
export function getDemoStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Reads and filters a JSON array from `localStorage`, returning `null` on error. */
export function readDemoArray<T>(
  key: string,
  guard: (item: unknown) => item is T,
): T[] | null {
  let raw: string | null = null;
  try {
    raw = getDemoStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(guard) : null;
  } catch {
    return null;
  }
}

/** Writes JSON to `localStorage` with a friendly error if browser quota is exceeded. */
export function writeDemoJson(key: string, value: unknown): void {
  const storage = getDemoStorage();
  if (storage === null) {
    return;
  }
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch (err: unknown) {
    const isQuota = err instanceof Error &&
      (err.name.toLowerCase().includes('quota') || err.message.toLowerCase().includes('quota'));
    if (isQuota) {
      throw new Error(
        'Browser storage is full. Try removing a large photo or freeing browser storage and try again.',
      );
    }
    throw new Error('Could not save changes to browser storage.');
  }
}

/** Builds the 4 sample friends anchored to `todayIso`. */
export function buildSeedFriends(todayIso: string): Friend[] {
  const updatedAt = `${todayIso}T12:00:00.000Z`;
  return SEED_FRIENDS.map(([id, firstName, tag, pinnedContext, daysAgo]) => ({
    id,
    userId: DEMO_USER_ID,
    firstName,
    lastNameOrTag: tag,
    avatarUrl: null,
    pinnedContext,
    createdAt: `${subtractDaysIso(todayIso, daysAgo)}T12:00:00.000Z`,
    updatedAt,
  }));
}

/** Builds the 9 sample notes anchored to `todayIso`. */
export function buildSeedNotes(todayIso: string): Note[] {
  return SEED_NOTES.map(([id, friendId, daysAgo, isMeetup, html]) => {
    const noteDate = subtractDaysIso(todayIso, daysAgo);
    const timestamp = `${noteDate}T18:00:00.000Z`;
    const contentHtml = sanitizeNoteHtml(html);
    return {
      id,
      userId: DEMO_USER_ID,
      friendId,
      contentHtml,
      contentText: htmlToPlainText(contentHtml),
      noteDate,
      isMeetup,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  });
}
