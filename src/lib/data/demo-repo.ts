/**
 * @fileoverview Zero-config Local Preview Mode implementation of
 * `KithRepository` backed by browser `localStorage` with realistic seed data.
 */

import { blobToDataUrl } from '@/lib/avatar-image';
import {
  buildSeedFriends, buildSeedNotes, DEMO_USER_ID, getDemoStorage,
  isFriend, isNote, isSessionUser, readDemoArray, writeDemoJson,
} from '@/lib/data/demo-seed';
import {
  assertAllowedAvatarUpload, assertNonEmptyNoteContent, assertValidNoteDate,
  generateId, normalizeValidEmail,
} from '@/lib/data/repo-helpers';
import type { KithRepository, MagicLinkResult } from '@/lib/data/repository';
import { getTodayLocalIso } from '@/lib/dates';
import { clearFriendNoteDrafts, clearNoteDraft } from '@/lib/drafts';
import { sortNotesChronologically } from '@/lib/friends-logic';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import type { Friend, Note, SessionUser, UpsertFriendInput, UpsertNoteInput } from '@/lib/types';
import {
  assertValidNoteLengths, validateFirstName, validateLastNameOrTag, validatePinnedContext,
} from '@/lib/validation';

const SESSION_KEY = 'kith:demo:session';
const FRIENDS_KEY = 'kith:demo:friends';
const NOTES_KEY = 'kith:demo:notes';

/** Local Preview Mode repository persisted in browser `localStorage`. */
export class DemoRepository implements KithRepository {
  readonly isPreviewMode = true;

  private ensureSeeded(): { friends: Friend[]; notes: Note[] } {
    const existingFriends = readDemoArray(FRIENDS_KEY, isFriend);
    const existingNotes = readDemoArray(NOTES_KEY, isNote);
    if (existingFriends !== null) {
      return { friends: existingFriends, notes: existingNotes ?? [] };
    }
    const todayIso = getTodayLocalIso();
    const friends = buildSeedFriends(todayIso);
    const notes = buildSeedNotes(todayIso);
    try {
      writeDemoJson(FRIENDS_KEY, friends);
      writeDemoJson(NOTES_KEY, notes);
    } catch {
      // Fall back to in-memory seed data on read paths when storage is full.
    }
    return { friends, notes };
  }

  /** Reads the preview session user from `localStorage`, or returns `null`. */
  async getCurrentUser(): Promise<SessionUser | null> {
    try {
      const raw = getDemoStorage()?.getItem(SESSION_KEY) ?? null;
      if (raw === null) {
        return null;
      }
      const parsed: unknown = JSON.parse(raw);
      return isSessionUser(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  /** Simulates sending a Magic Link email in Local Preview Mode. */
  async requestMagicLink(email: string, _redirectOrigin: string, _nextPath?: string): Promise<MagicLinkResult> {
    void _redirectOrigin;
    void _nextPath;
    return { isPreviewMode: true, email: normalizeValidEmail(email) };
  }

  /** Stores a preview session in `localStorage` and ensures seed data exists. */
  async completePreviewSignIn(email: string): Promise<SessionUser> {
    const user: SessionUser = {
      id: DEMO_USER_ID,
      email: normalizeValidEmail(email),
      isPreviewMode: true,
    };
    writeDemoJson(SESSION_KEY, user);
    this.ensureSeeded();
    return user;
  }

  /** Clears the preview session while preserving stored friends and notes. */
  async signOut(): Promise<void> {
    try {
      getDemoStorage()?.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage access errors on sign-out.
    }
  }

  /** Lists all friends in Local Preview Mode ordered by creation time. */
  async listFriends(): Promise<Friend[]> {
    const { friends } = this.ensureSeeded();
    return [...friends].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  /** Lists all notes across all friends ordered newest-first. */
  async listAllNotes(): Promise<Note[]> {
    return sortNotesChronologically(this.ensureSeeded().notes, 'desc');
  }

  /** Returns a single friend by ID, or `null` if not found. */
  async getFriendById(friendId: string): Promise<Friend | null> {
    return this.ensureSeeded().friends.find((friend) => friend.id === friendId) ?? null;
  }

  /** Lists notes for a specific friend ordered newest-first. */
  async listNotesForFriend(friendId: string): Promise<Note[]> {
    const friendNotes = this.ensureSeeded().notes.filter((note) => note.friendId === friendId);
    return sortNotesChronologically(friendNotes, 'desc');
  }

  /** Creates and persists a new friend in `localStorage`. */
  async createFriend(input: UpsertFriendInput): Promise<Friend> {
    const firstName = validateFirstName(input.firstName);
    const lastNameOrTag = validateLastNameOrTag(input.lastNameOrTag);
    const pinnedContext = validatePinnedContext(input.pinnedContext);
    const { friends } = this.ensureSeeded();
    const user = await this.getCurrentUser();
    const nowIso = new Date().toISOString();
    const created: Friend = {
      id: generateId(),
      userId: user?.id ?? DEMO_USER_ID,
      firstName,
      lastNameOrTag,
      avatarUrl: input.avatarUrl ?? null,
      pinnedContext,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    writeDemoJson(FRIENDS_KEY, [created, ...friends]);
    return created;
  }

  /** Updates an existing friend profile in `localStorage`. */
  async updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend> {
    const nextFirstName = input.firstName !== undefined ? validateFirstName(input.firstName) : undefined;
    const nextTag = input.lastNameOrTag !== undefined ? validateLastNameOrTag(input.lastNameOrTag) : undefined;
    const nextPinned = input.pinnedContext !== undefined ? validatePinnedContext(input.pinnedContext) : undefined;
    const { friends } = this.ensureSeeded();
    const index = friends.findIndex((friend) => friend.id === friendId);
    if (index === -1) {
      throw new Error('Friend not found.');
    }
    const current = friends[index];
    const updated: Friend = {
      ...current,
      firstName: nextFirstName ?? current.firstName,
      lastNameOrTag: input.lastNameOrTag !== undefined ? (nextTag ?? null) : current.lastNameOrTag,
      avatarUrl: input.avatarUrl !== undefined ? input.avatarUrl : current.avatarUrl,
      pinnedContext: nextPinned ?? current.pinnedContext,
      updatedAt: new Date().toISOString(),
    };
    writeDemoJson(FRIENDS_KEY, friends.map((item, i) => (i === index ? updated : item)));
    return updated;
  }

  /** Deletes a friend, cascades their notes, and clears their local drafts. */
  async deleteFriend(friendId: string): Promise<void> {
    const { friends, notes } = this.ensureSeeded();
    writeDemoJson(FRIENDS_KEY, friends.filter((friend) => friend.id !== friendId));
    writeDemoJson(NOTES_KEY, notes.filter((note) => note.friendId !== friendId));
    clearFriendNoteDrafts(friendId);
  }

  /** Validates and converts a resized avatar image Blob into a Data URL. */
  async uploadAvatar(fileBlob: Blob, mimeType: string): Promise<string> {
    const safeMime = assertAllowedAvatarUpload(fileBlob, mimeType);
    const rawBlobMime = fileBlob.type.trim().toLowerCase();
    const normalizedBlobMime = rawBlobMime === 'image/jpg' ? 'image/jpeg' : rawBlobMime;
    if (normalizedBlobMime.length > 0 && normalizedBlobMime !== safeMime) {
      throw new Error('Avatar image format does not match the uploaded file type.');
    }
    const typedBlob =
      fileBlob.type === safeMime ? fileBlob : new Blob([fileBlob], { type: safeMime });
    return blobToDataUrl(typedBlob);
  }

  /** Creates a validated, sanitized rich-text note in `localStorage`. */
  async createNote(input: UpsertNoteInput): Promise<Note> {
    assertValidNoteDate(input.noteDate);
    const { friends, notes } = this.ensureSeeded();
    if (!friends.some((friend) => friend.id === input.friendId)) {
      throw new Error('Friend not found.');
    }
    const contentHtml = sanitizeNoteHtml(input.contentHtml);
    const contentText = htmlToPlainText(contentHtml);
    assertNonEmptyNoteContent(contentText);
    assertValidNoteLengths(contentHtml, contentText);
    const user = await this.getCurrentUser();
    const nowIso = new Date().toISOString();
    const created: Note = {
      id: generateId(),
      userId: user?.id ?? DEMO_USER_ID,
      friendId: input.friendId,
      contentHtml,
      contentText,
      noteDate: input.noteDate,
      isMeetup: input.isMeetup,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    writeDemoJson(NOTES_KEY, [created, ...notes]);
    return created;
  }

  /** Updates an existing note in `localStorage` and re-sanitizes HTML. */
  async updateNote(noteId: string, input: Partial<Omit<UpsertNoteInput, 'friendId'>>): Promise<Note> {
    const { notes } = this.ensureSeeded();
    const index = notes.findIndex((note) => note.id === noteId);
    if (index === -1) {
      throw new Error('Note not found.');
    }
    const current = notes[index];
    if (input.noteDate !== undefined) {
      assertValidNoteDate(input.noteDate);
    }
    const hasHtml = input.contentHtml !== undefined;
    const contentHtml = hasHtml ? sanitizeNoteHtml(input.contentHtml ?? '') : current.contentHtml;
    const contentText = hasHtml ? htmlToPlainText(contentHtml) : current.contentText;
    if (hasHtml) {
      assertNonEmptyNoteContent(contentText);
      assertValidNoteLengths(contentHtml, contentText);
    }
    const updated: Note = {
      ...current,
      contentHtml,
      contentText,
      noteDate: input.noteDate ?? current.noteDate,
      isMeetup: input.isMeetup ?? current.isMeetup,
      updatedAt: new Date().toISOString(),
    };
    writeDemoJson(NOTES_KEY, notes.map((item, i) => (i === index ? updated : item)));
    return updated;
  }

  /** Deletes a note by ID from `localStorage` and clears any saved draft for it. */
  async deleteNote(noteId: string): Promise<void> {
    const { notes } = this.ensureSeeded();
    const target = notes.find((note) => note.id === noteId);
    writeDemoJson(NOTES_KEY, notes.filter((note) => note.id !== noteId));
    if (target !== undefined) {
      clearNoteDraft(target.friendId, noteId);
    }
  }
}
