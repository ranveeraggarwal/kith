/**
 * @fileoverview Unit tests for Local Preview Mode persistence, seed fixtures,
 * CRUD operations, draft cleanup, and corrupted-storage resilience in
 * src/lib/data/demo-repo.ts.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DemoRepository } from '@/lib/data/demo-repo';
import { getTodayLocalIso } from '@/lib/dates';
import { loadNoteDraft, saveNoteDraft } from '@/lib/drafts';
import { computeFriendStats } from '@/lib/friends-logic';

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
});
