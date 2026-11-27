/**
 * @fileoverview Zero-config Local Preview Mode implementation of
 * `KithRepository` backed by browser `localStorage` with realistic seed data.
 */

import { blobToDataUrl } from '@/lib/avatar-image';
import type { KithRepository, MagicLinkResult } from '@/lib/data/repository';
import { getTodayLocalIso, subtractDaysIso } from '@/lib/dates';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import type {
  Friend,
  Note,
  SessionUser,
  UpsertFriendInput,
  UpsertNoteInput,
} from '@/lib/types';

const SESSION_KEY = 'kith:demo:session';
const FRIENDS_KEY = 'kith:demo:friends';
const NOTES_KEY = 'kith:demo:notes';
const DEMO_USER_ID = 'demo-user-local';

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

function isSessionUser(value: unknown): value is SessionUser {
  return (
    isRecord(value) &&
    hasStrings(value, ['id', 'email']) &&
    typeof value.isPreviewMode === 'boolean'
  );
}

function isFriend(value: unknown): value is Friend {
  return (
    isRecord(value) &&
    hasStrings(value, ['id', 'userId', 'firstName', 'pinnedContext', 'createdAt', 'updatedAt']) &&
    isStringOrNull(value.lastNameOrTag) &&
    isStringOrNull(value.avatarUrl)
  );
}

function isNote(value: unknown): value is Note {
  return (
    isRecord(value) &&
    hasStrings(value, ['id', 'userId', 'friendId', 'contentHtml', 'contentText', 'noteDate', 'createdAt', 'updatedAt']) &&
    typeof value.isMeetup === 'boolean'
  );
}

function getStorage(): Storage | null {
  return typeof window === 'undefined' ? null : window.localStorage;
}

function readJsonArray<T>(key: string, guard: (item: unknown) => item is T): T[] | null {
  const raw = getStorage()?.getItem(key) ?? null;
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

function writeJson(key: string, value: unknown): void {
  getStorage()?.setItem(key, JSON.stringify(value));
}

function buildSeedFriends(todayIso: string): Friend[] {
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

function buildSeedNotes(todayIso: string): Note[] {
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

function compareNotesNewestFirst(a: Note, b: Note): number {
  if (a.noteDate !== b.noteDate) {
    return b.noteDate.localeCompare(a.noteDate);
  }
  return b.createdAt.localeCompare(a.createdAt);
}

function normalizeTag(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (normalized.length === 0) {
    throw new Error('Please enter a valid email address.');
  }
  return normalized;
}

/** Local Preview Mode repository persisted in browser `localStorage`. */
export class DemoRepository implements KithRepository {
  readonly isPreviewMode = true;

  private ensureSeeded(): { friends: Friend[]; notes: Note[] } {
    const existingFriends = readJsonArray(FRIENDS_KEY, isFriend);
    const existingNotes = readJsonArray(NOTES_KEY, isNote);
    if (existingFriends !== null) {
      return { friends: existingFriends, notes: existingNotes ?? [] };
    }
    const todayIso = getTodayLocalIso();
    const friends = buildSeedFriends(todayIso);
    const notes = buildSeedNotes(todayIso);
    writeJson(FRIENDS_KEY, friends);
    writeJson(NOTES_KEY, notes);
    return { friends, notes };
  }

  /** Reads the preview session user from `localStorage`, or returns `null`. */
  async getCurrentUser(): Promise<SessionUser | null> {
    const raw = getStorage()?.getItem(SESSION_KEY) ?? null;
    if (raw === null) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      return isSessionUser(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  /** Simulates sending a Magic Link email in Local Preview Mode. */
  async requestMagicLink(email: string, _redirectOrigin: string): Promise<MagicLinkResult> {
    void _redirectOrigin;
    return { isPreviewMode: true, email: normalizeEmail(email) };
  }

  /** Stores a preview session in `localStorage` and ensures seed data exists. */
  async completePreviewSignIn(email: string): Promise<SessionUser> {
    const user: SessionUser = { id: DEMO_USER_ID, email: normalizeEmail(email), isPreviewMode: true };
    writeJson(SESSION_KEY, user);
    this.ensureSeeded();
    return user;
  }

  /** Clears the preview session while preserving stored friends and notes. */
  async signOut(): Promise<void> {
    getStorage()?.removeItem(SESSION_KEY);
  }

  /** Lists all friends in Local Preview Mode ordered by creation time. */
  async listFriends(): Promise<Friend[]> {
    const { friends } = this.ensureSeeded();
    return [...friends].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Lists all notes across all friends ordered newest-first. */
  async listAllNotes(): Promise<Note[]> {
    const { notes } = this.ensureSeeded();
    return [...notes].sort(compareNotesNewestFirst);
  }

  /** Returns a single friend by ID, or `null` if not found. */
  async getFriendById(friendId: string): Promise<Friend | null> {
    const { friends } = this.ensureSeeded();
    return friends.find((friend) => friend.id === friendId) ?? null;
  }

  /** Lists notes for a specific friend ordered newest-first. */
  async listNotesForFriend(friendId: string): Promise<Note[]> {
    const { notes } = this.ensureSeeded();
    return notes.filter((note) => note.friendId === friendId).sort(compareNotesNewestFirst);
  }

  /** Creates and persists a new friend in `localStorage`. */
  async createFriend(input: UpsertFriendInput): Promise<Friend> {
    const firstName = input.firstName.trim();
    if (firstName.length === 0) {
      throw new Error('First name is required.');
    }
    const { friends } = this.ensureSeeded();
    const user = await this.getCurrentUser();
    const nowIso = new Date().toISOString();
    const created: Friend = {
      id: crypto.randomUUID(),
      userId: user?.id ?? DEMO_USER_ID,
      firstName,
      lastNameOrTag: normalizeTag(input.lastNameOrTag),
      avatarUrl: input.avatarUrl ?? null,
      pinnedContext: input.pinnedContext ?? '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    writeJson(FRIENDS_KEY, [created, ...friends]);
    return created;
  }

  /** Updates an existing friend profile in `localStorage`. */
  async updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend> {
    const { friends } = this.ensureSeeded();
    const index = friends.findIndex((friend) => friend.id === friendId);
    if (index === -1) {
      throw new Error('Friend not found.');
    }
    const current = friends[index];
    const nextFirstName =
      input.firstName !== undefined ? input.firstName.trim() : current.firstName;
    if (nextFirstName.length === 0) {
      throw new Error('First name is required.');
    }
    const updated: Friend = {
      ...current,
      firstName: nextFirstName,
      lastNameOrTag:
        input.lastNameOrTag !== undefined
          ? normalizeTag(input.lastNameOrTag)
          : current.lastNameOrTag,
      avatarUrl: input.avatarUrl !== undefined ? input.avatarUrl : current.avatarUrl,
      pinnedContext: input.pinnedContext ?? current.pinnedContext,
      updatedAt: new Date().toISOString(),
    };
    writeJson(FRIENDS_KEY, friends.map((item, i) => (i === index ? updated : item)));
    return updated;
  }

  /** Deletes a friend and cascades deletion to all of their notes. */
  async deleteFriend(friendId: string): Promise<void> {
    const { friends, notes } = this.ensureSeeded();
    writeJson(FRIENDS_KEY, friends.filter((friend) => friend.id !== friendId));
    writeJson(NOTES_KEY, notes.filter((note) => note.friendId !== friendId));
  }

  /** Converts a resized avatar image Blob into a browser Data URL. */
  async uploadAvatar(fileBlob: Blob, _mimeType: string): Promise<string> {
    void _mimeType;
    return blobToDataUrl(fileBlob);
  }

  /** Creates a sanitized rich-text note in `localStorage`. */
  async createNote(input: UpsertNoteInput): Promise<Note> {
    const { notes } = this.ensureSeeded();
    const user = await this.getCurrentUser();
    const nowIso = new Date().toISOString();
    const contentHtml = sanitizeNoteHtml(input.contentHtml);
    const created: Note = {
      id: crypto.randomUUID(),
      userId: user?.id ?? DEMO_USER_ID,
      friendId: input.friendId,
      contentHtml,
      contentText: htmlToPlainText(contentHtml),
      noteDate: input.noteDate,
      isMeetup: input.isMeetup,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    writeJson(NOTES_KEY, [created, ...notes]);
    return created;
  }

  /** Updates an existing note in `localStorage` and re-sanitizes HTML. */
  async updateNote(
    noteId: string,
    input: Partial<Omit<UpsertNoteInput, 'friendId'>>,
  ): Promise<Note> {
    const { notes } = this.ensureSeeded();
    const index = notes.findIndex((note) => note.id === noteId);
    if (index === -1) {
      throw new Error('Note not found.');
    }
    const current = notes[index];
    const hasHtml = input.contentHtml !== undefined;
    const contentHtml = hasHtml ? sanitizeNoteHtml(input.contentHtml ?? '') : current.contentHtml;
    const updated: Note = {
      ...current,
      contentHtml,
      contentText: hasHtml ? htmlToPlainText(contentHtml) : current.contentText,
      noteDate: input.noteDate ?? current.noteDate,
      isMeetup: input.isMeetup ?? current.isMeetup,
      updatedAt: new Date().toISOString(),
    };
    writeJson(NOTES_KEY, notes.map((item, i) => (i === index ? updated : item)));
    return updated;
  }

  /** Deletes a note by ID from `localStorage`. */
  async deleteNote(noteId: string): Promise<void> {
    const { notes } = this.ensureSeeded();
    writeJson(NOTES_KEY, notes.filter((note) => note.id !== noteId));
  }
}
