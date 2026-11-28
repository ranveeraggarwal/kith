/**
 * @fileoverview Unit tests for Local Preview Mode persistence, seed fixtures,
 * CRUD operations, draft cleanup, and corrupted-storage resilience in
 * src/lib/data/demo-repo.ts and src/lib/data/repo-helpers.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DemoRepository } from '@/lib/data/demo-repo';
import { extractAvatarStoragePath, isValidEmailAddress } from '@/lib/data/repo-helpers';
import { SupabaseRepository } from '@/lib/data/supabase-repo';
import { getTodayLocalIso } from '@/lib/dates';
import { loadNoteDraft, saveNoteDraft } from '@/lib/drafts';
import { computeFriendStats } from '@/lib/friends-logic';
import {
  MAX_FRIEND_NAME_LENGTH,
  MAX_FRIEND_TAG_LENGTH,
  MAX_NOTE_HTML_LENGTH,
  MAX_PINNED_CONTEXT_LENGTH,
} from '@/lib/validation';

function createInvalidUuidClientStub(): Record<string, unknown> {
  const queryResult = Promise.resolve({
    data: null,
    error: { code: '22P02', message: 'invalid input syntax for type uuid: "not-a-uuid"' },
  });
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    maybeSingle: () => chain,
    overrideTypes: () => queryResult,
  };
  return { from: () => chain };
}

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => createInvalidUuidClientStub(),
}));

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length(): number {
      return store.size;
    },
    clear(): void {
      store.clear();
    },
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
  };
}

let memoryStorage: Storage;

beforeEach(() => {
  memoryStorage = createMemoryStorage();
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: memoryStorage },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
});

describe('DemoRepository seed data and auth flow', () => {
  it('seeds 4 sample friends and 9 notes including Priya non-meetup note', async () => {
    const repo = new DemoRepository();
    const friends = await repo.listFriends();
    const notes = await repo.listAllNotes();

    expect(friends).toHaveLength(4);
    expect(notes).toHaveLength(9);

    const priyaCollege = friends.find((f) => f.id === 'demo-friend-priya-college');
    expect(priyaCollege).toBeDefined();
    if (priyaCollege !== undefined) {
      const priyaNotes = await repo.listNotesForFriend(priyaCollege.id);
      expect(priyaNotes.some((note) => !note.isMeetup)).toBe(true);
      const stats = computeFriendStats(priyaCollege, priyaNotes, getTodayLocalIso());
      expect(stats.daysSinceMet).toBe(23);
    }
  });

  it('validates email addresses and manages local preview sessions', async () => {
    const repo = new DemoRepository();

    await expect(repo.requestMagicLink('not-an-email', 'http://localhost:3000')).rejects.toThrow(
      'valid email address',
    );
    expect(await repo.getCurrentUser()).toBeNull();

    const link = await repo.requestMagicLink('Friend@Example.com', 'http://localhost:3000');
    expect(link).toEqual({ isPreviewMode: true, email: 'friend@example.com' });

    const deepLink = await repo.requestMagicLink(
      'Friend@Example.com',
      'http://localhost:3000',
      '/friends/demo-friend-maya',
    );
    expect(deepLink).toEqual({ isPreviewMode: true, email: 'friend@example.com' });

    const user = await repo.completePreviewSignIn(link.email);
    expect(user.isPreviewMode).toBe(true);
    expect((await repo.getCurrentUser())?.email).toBe('friend@example.com');

    await repo.signOut();
    expect(await repo.getCurrentUser()).toBeNull();
  });
});

describe('DemoRepository friend & note CRUD and resilience', () => {
  it('creates, updates, and cascades friend deletion including note drafts', async () => {
    const repo = new DemoRepository();
    const created = await repo.createFriend({
      firstName: 'Samira',
      lastNameOrTag: 'Book club',
      pinnedContext: 'Loves mysteries',
    });

    expect((await repo.getFriendById(created.id))?.firstName).toBe('Samira');

    const updated = await repo.updateFriend(created.id, { lastNameOrTag: '  ' });
    expect(updated.lastNameOrTag).toBeNull();

    const note = await repo.createNote({
      friendId: created.id,
      contentHtml: '<p>Discussed <b>Dune</b><script>alert(1)</script></p>',
      noteDate: '2026-11-27',
      isMeetup: true,
    });
    expect(note.contentHtml).toBe('<p>Discussed <strong>Dune</strong></p>');
    expect(note.contentText).toBe('Discussed Dune');

    saveNoteDraft(
      created.id,
      null,
      { contentHtml: '<p>Unsaved draft</p>', noteDate: '2026-11-27', isMeetup: true },
      memoryStorage,
    );
    expect(loadNoteDraft(created.id, null, memoryStorage)).not.toBeNull();

    await repo.deleteFriend(created.id);
    expect(await repo.getFriendById(created.id)).toBeNull();
    expect(await repo.listNotesForFriend(created.id)).toEqual([]);
    expect(loadNoteDraft(created.id, null, memoryStorage)).toBeNull();
  });

  it('rejects invalid note dates, empty notes, and nonexistent friends', async () => {
    const repo = new DemoRepository();

    await expect(
      repo.createNote({
        friendId: 'demo-friend-maya',
        contentHtml: '<p>Hi</p>',
        noteDate: '2026-02-30',
        isMeetup: true,
      }),
    ).rejects.toThrow('valid note date');

    await expect(
      repo.createNote({
        friendId: 'demo-friend-maya',
        contentHtml: '<p><br></p>',
        noteDate: '2026-11-27',
        isMeetup: true,
      }),
    ).rejects.toThrow('write something');

    await expect(
      repo.createNote({
        friendId: 'missing-friend',
        contentHtml: '<p>Hello</p>',
        noteDate: '2026-11-27',
        isMeetup: true,
      }),
    ).rejects.toThrow('Friend not found');
  });

  it('recovers safely from corrupted localStorage JSON and invalid stored dates', async () => {
    memoryStorage.setItem('kith:demo:session', '{bad-json');
    memoryStorage.setItem('kith:demo:friends', '{corrupted');
    memoryStorage.setItem(
      'kith:demo:notes',
      JSON.stringify([
        {
          id: 'bad-note',
          userId: 'demo-user-local',
          friendId: 'demo-friend-maya',
          contentHtml: '<p>Invalid date</p>',
          contentText: 'Invalid date',
          noteDate: '2026-99-99',
          isMeetup: true,
          createdAt: '2026-11-27T00:00:00.000Z',
          updatedAt: '2026-11-27T00:00:00.000Z',
        },
      ]),
    );

    const repo = new DemoRepository();
    expect(await repo.getCurrentUser()).toBeNull();
    expect(await repo.listFriends()).toHaveLength(4);
    expect((await repo.listAllNotes()).every((n) => n.id !== 'bad-note')).toBe(true);
  });
  it('enforces validated MIME in uploadAvatar, purges drafts on deleteNote, and falls back on full storage', async () => {
    const repo = new DemoRepository();
    const htmlBlob = new Blob(['<script>alert(1)</script>'], { type: 'text/html' });
    await expect(repo.uploadAvatar(htmlBlob, 'image/png')).rejects.toThrow('does not match');

    const untypedBlob = new Blob(['fakebytes']);
    const dataUrl = await repo.uploadAvatar(untypedBlob, 'image/webp');
    expect(dataUrl.startsWith('data:image/webp;base64,')).toBe(true);

    const created = await repo.createFriend({ firstName: 'Nadia' });
    const note = await repo.createNote({
      friendId: created.id,
      contentHtml: '<p>Tea catch-up</p>',
      noteDate: '2026-11-27',
      isMeetup: true,
    });
    saveNoteDraft(
      created.id,
      note.id,
      { contentHtml: '<p>Edited draft</p>', noteDate: '2026-11-27', isMeetup: true },
      memoryStorage,
    );
    await repo.deleteNote(note.id);
    expect(loadNoteDraft(created.id, note.id, memoryStorage)).toBeNull();

    const quotaStorage: Storage = {
      ...createMemoryStorage(),
      setItem(): void {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
    };
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: quotaStorage },
      configurable: true,
      writable: true,
    });
    expect(await repo.listFriends()).toHaveLength(4);
  });

  it('enforces field length limits on create and update without mutating storage on failure', async () => {
    const repo = new DemoRepository();
    const maxName = 'a'.repeat(MAX_FRIEND_NAME_LENGTH);
    const maxTag = 'b'.repeat(MAX_FRIEND_TAG_LENGTH);
    const maxPinned = 'c'.repeat(MAX_PINNED_CONTEXT_LENGTH);

    const created = await repo.createFriend({
      firstName: `  ${maxName}  `,
      lastNameOrTag: ` ${maxTag} `,
      pinnedContext: ` ${maxPinned} `,
    });
    expect(created.firstName).toBe(maxName);
    expect(created.lastNameOrTag).toBe(maxTag);
    expect(created.pinnedContext).toBe(maxPinned);

    await expect(repo.createFriend({ firstName: 'a'.repeat(MAX_FRIEND_NAME_LENGTH + 1) })).rejects.toThrow(
      '100 characters',
    );
    await expect(
      repo.createFriend({ firstName: 'Ok', lastNameOrTag: 'b'.repeat(MAX_FRIEND_TAG_LENGTH + 1) }),
    ).rejects.toThrow('100 characters');
    await expect(
      repo.createFriend({ firstName: 'Ok', pinnedContext: 'c'.repeat(MAX_PINNED_CONTEXT_LENGTH + 1) }),
    ).rejects.toThrow('5,000 characters');
    await expect(
      repo.updateFriend(created.id, { firstName: 'a'.repeat(MAX_FRIEND_NAME_LENGTH + 1) }),
    ).rejects.toThrow('100 characters');
    await expect(
      repo.updateFriend(created.id, { pinnedContext: 'c'.repeat(MAX_PINNED_CONTEXT_LENGTH + 1) }),
    ).rejects.toThrow('5,000 characters');
    expect((await repo.getFriendById(created.id))?.firstName).toBe(maxName);

    const maxBody = 'n'.repeat(MAX_NOTE_HTML_LENGTH - 7);
    const exactNote = await repo.createNote({
      friendId: created.id,
      contentHtml: `<p>${maxBody}</p>`,
      noteDate: '2026-11-27',
      isMeetup: true,
    });
    expect(exactNote.contentHtml.length).toBe(MAX_NOTE_HTML_LENGTH);

    const sanitizedUnder = await repo.createNote({
      friendId: created.id,
      contentHtml: `<p>Trimmed script</p><script>${'x'.repeat(120_000)}</script>`,
      noteDate: '2026-11-27',
      isMeetup: true,
    });
    expect(sanitizedUnder.contentHtml).toBe('<p>Trimmed script</p>');

    const oversizedNote = `<p>${'n'.repeat(MAX_NOTE_HTML_LENGTH)}</p>`;
    await expect(
      repo.createNote({
        friendId: created.id,
        contentHtml: oversizedNote,
        noteDate: '2026-11-27',
        isMeetup: true,
      }),
    ).rejects.toThrow('100,000 characters');
    await expect(repo.updateNote(exactNote.id, { contentHtml: oversizedNote })).rejects.toThrow(
      '100,000 characters',
    );
    const storedNotes = await repo.listNotesForFriend(created.id);
    expect(storedNotes).toHaveLength(2);
  });
});

describe('repo-helpers security and validation', () => {
  it('validates email addresses linearly without ReDoS and rejects consecutive dots', () => {
    expect(isValidEmailAddress('friend@example.com')).toBe(true);
    expect(isValidEmailAddress('a@b..c')).toBe(false);

    const adversarial = `a@${'.'.repeat(40000)}@`;
    const startMs = performance.now();
    expect(isValidEmailAddress(adversarial)).toBe(false);
    expect(performance.now() - startMs).toBeLessThan(10);
  });

  it('extracts only strict same-origin user-scoped avatar storage paths', () => {
    const origin = 'https://proj.supabase.co';
    const ownUrl = `${origin}/storage/v1/object/public/avatars/user-1/avatar.webp`;
    expect(extractAvatarStoragePath(ownUrl, 'user-1', origin)).toBe('user-1/avatar.webp');

    const rejectedUrls = [
      'https://evil.com/storage/v1/object/public/avatars/user-1/avatar.webp',
      'https://proj.supabase.co/storage/v1/object/public/avatars/user-2/avatar.webp',
      'javascript://x/storage/v1/object/public/avatars/user-1/avatar.webp',
      'file:///storage/v1/object/public/avatars/user-1/avatar.webp',
      'https://proj.supabase.co/other/storage/v1/object/public/avatars/user-1/avatar.webp',
      'https://proj.supabase.co/storage/v1/object/public/avatars/user-1/%252e%252e/user-2/pic.webp',
      'https://proj.supabase.co/storage/v1/object/public/avatars/user-1/',
      'https://proj.supabase.co/storage/v1/object/public/avatars/user-1/sub/dir/pic.webp',
      'https://proj.supabase.co/storage/v1/object/public/avatars/user-1/pic%00.webp',
      'https://proj.supabase.co/storage/v1/object/public/avatars/user-1/a%5cb.webp',
      'data:image/webp;base64,AAA',
    ];
    for (const candidate of rejectedUrls) {
      expect(extractAvatarStoragePath(candidate, 'user-1', origin)).toBeNull();
    }
  });
});

describe('SupabaseRepository invalid UUID handling', () => {
  it('resolves Promise.all([getFriendById, listNotesForFriend]) to [null, []] on Postgres 22P02', async () => {
    const repo = new SupabaseRepository();
    const result = await Promise.all([
      repo.getFriendById('not-a-uuid'),
      repo.listNotesForFriend('not-a-uuid'),
    ]);

    expect(result).toEqual([null, []]);
  });
});
