/**
 * @fileoverview Unit tests for note draft persistence, validation, bulk
 * clearing, and restricted-storage resilience in src/lib/drafts.ts.
 */

import { describe, expect, it } from 'vitest';

import { isValidIsoDate } from '@/lib/dates';
import {
  clearAllNoteDrafts,
  clearFriendNoteDrafts,
  clearNoteDraft,
  DRAFT_DEBOUNCE_MS,
  getDraftStorageKey,
  loadNoteDraft,
  saveNoteDraft,
} from '@/lib/drafts';
import type { Note } from '@/lib/types';
import {
  matchesInitialNote,
  normalizeComparableNoteHtml,
  persistOrClearDraft,
} from '@/lib/use-note-draft';

/** Creates an in-memory Storage implementation for deterministic tests. */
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

/** Creates a Storage implementation that throws on every operation. */
function createThrowingStorage(): Storage {
  const fail = (): never => {
    throw new Error('Storage access denied');
  };
  return {
    get length(): number {
      return fail();
    },
    clear: fail,
    getItem: fail,
    key: fail,
    removeItem: fail,
    setItem: fail,
  };
}

describe('draft constants and storage keys', () => {
  it('exports the expected debounce interval and deterministic keys', () => {
    expect(DRAFT_DEBOUNCE_MS).toBe(300);
    expect(getDraftStorageKey('friend-1')).toBe('kith:draft:friend-1:new');
    expect(getDraftStorageKey('friend-1', null)).toBe('kith:draft:friend-1:new');
    expect(getDraftStorageKey('friend-1', 'note-42')).toBe(
      'kith:draft:friend-1:note-42',
    );
  });
});

describe('saveNoteDraft, loadNoteDraft, and clearNoteDraft', () => {
  it('saves and restores drafts independently for new and existing notes', () => {
    const storage = createMemoryStorage();

    saveNoteDraft(
      'friend-1',
      null,
      {
        contentHtml: '<p>Walked through the botanical garden.</p>',
        noteDate: '2026-11-27',
        isMeetup: true,
      },
      storage,
    );

    saveNoteDraft(
      'friend-1',
      'note-99',
      {
        contentHtml: '<p>Birthday gift idea: linen notebook</p>',
        noteDate: '2026-11-26',
        isMeetup: false,
      },
      storage,
    );

    const newDraft = loadNoteDraft('friend-1', null, storage);
    const editDraft = loadNoteDraft('friend-1', 'note-99', storage);

    expect(newDraft?.contentHtml).toBe('<p>Walked through the botanical garden.</p>');
    expect(newDraft?.noteDate).toBe('2026-11-27');
    expect(newDraft?.isMeetup).toBe(true);
    expect(newDraft?.savedAt).toBeTruthy();

    expect(editDraft?.isMeetup).toBe(false);
    expect(editDraft?.noteDate).toBe('2026-11-26');
  });

  it('clears the stored draft when saving empty HTML', () => {
    const storage = createMemoryStorage();

    saveNoteDraft(
      'friend-1',
      null,
      { contentHtml: '<p>Initial text</p>', noteDate: '2026-11-27', isMeetup: true },
      storage,
    );
    expect(loadNoteDraft('friend-1', null, storage)).not.toBeNull();

    saveNoteDraft(
      'friend-1',
      null,
      { contentHtml: '<p><br></p>', noteDate: '2026-11-27', isMeetup: true },
      storage,
    );
    expect(loadNoteDraft('friend-1', null, storage)).toBeNull();
    expect(storage.getItem('kith:draft:friend-1:new')).toBeNull();
  });

  it('falls back to today when saving a draft with an empty or invalid noteDate', () => {
    const storage = createMemoryStorage();

    saveNoteDraft(
      'friend-1',
      null,
      { contentHtml: '<p>Important thoughts</p>', noteDate: '', isMeetup: true },
      storage,
    );

    const restored = loadNoteDraft('friend-1', null, storage);
    expect(restored).not.toBeNull();
    expect(restored?.contentHtml).toBe('<p>Important thoughts</p>');
    expect(restored !== null && isValidIsoDate(restored.noteDate)).toBe(true);
  });

  it('ignores corrupted JSON, invalid schemas, invalid dates, and empty drafts', () => {
    const storage = createMemoryStorage();
    const key = getDraftStorageKey('friend-1');

    storage.setItem(key, '{not-valid-json');
    expect(loadNoteDraft('friend-1', null, storage)).toBeNull();

    storage.setItem(key, JSON.stringify({ contentHtml: '<p>Hi</p>' }));
    expect(loadNoteDraft('friend-1', null, storage)).toBeNull();

    storage.setItem(
      key,
      JSON.stringify({
        contentHtml: '<p>Hi</p>',
        noteDate: '2026-02-30',
        isMeetup: true,
        savedAt: '2026-11-27T12:00:00.000Z',
      }),
    );
    expect(loadNoteDraft('friend-1', null, storage)).toBeNull();

    storage.setItem(
      key,
      JSON.stringify({
        contentHtml: '<p>&nbsp;  </p>',
        noteDate: '2026-11-27',
        isMeetup: true,
        savedAt: '2026-11-27T12:00:00.000Z',
      }),
    );
    expect(loadNoteDraft('friend-1', null, storage)).toBeNull();
  });

  it('removes only the targeted draft when clearNoteDraft is called', () => {
    const storage = createMemoryStorage();

    saveNoteDraft(
      'friend-1',
      null,
      { contentHtml: '<p>Keep me?</p>', noteDate: '2026-11-27', isMeetup: true },
      storage,
    );
    saveNoteDraft(
      'friend-2',
      null,
      { contentHtml: '<p>Stay intact</p>', noteDate: '2026-11-27', isMeetup: true },
      storage,
    );

    clearNoteDraft('friend-1', null, storage);

    expect(loadNoteDraft('friend-1', null, storage)).toBeNull();
    expect(loadNoteDraft('friend-2', null, storage)?.contentHtml).toBe(
      '<p>Stay intact</p>',
    );
  });

  it('clears all drafts for a single friend via clearFriendNoteDrafts', () => {
    const storage = createMemoryStorage();
    storage.setItem('kith:theme', 'dark');

    saveNoteDraft(
      'friend-1',
      null,
      { contentHtml: '<p>New draft</p>', noteDate: '2026-11-27', isMeetup: true },
      storage,
    );
    saveNoteDraft(
      'friend-1',
      'note-1',
      { contentHtml: '<p>Edit draft</p>', noteDate: '2026-11-26', isMeetup: false },
      storage,
    );
    saveNoteDraft(
      'friend-2',
      null,
      { contentHtml: '<p>Other friend</p>', noteDate: '2026-11-27', isMeetup: true },
      storage,
    );

    clearFriendNoteDrafts('friend-1', storage);

    expect(loadNoteDraft('friend-1', null, storage)).toBeNull();
    expect(loadNoteDraft('friend-1', 'note-1', storage)).toBeNull();
    expect(loadNoteDraft('friend-2', null, storage)?.contentHtml).toBe(
      '<p>Other friend</p>',
    );
    expect(storage.getItem('kith:theme')).toBe('dark');
  });

  it('clears every draft across all friends via clearAllNoteDrafts without touching prefs', () => {
    const storage = createMemoryStorage();
    storage.setItem('kith:theme', 'light');
    storage.setItem('kith:sort-mode', 'oldest');

    saveNoteDraft(
      'friend-1',
      null,
      { contentHtml: '<p>Draft 1</p>', noteDate: '2026-11-27', isMeetup: true },
      storage,
    );
    saveNoteDraft(
      'friend-2',
      'note-5',
      { contentHtml: '<p>Draft 2</p>', noteDate: '2026-11-25', isMeetup: true },
      storage,
    );

    clearAllNoteDrafts(storage);

    expect(loadNoteDraft('friend-1', null, storage)).toBeNull();
    expect(loadNoteDraft('friend-2', 'note-5', storage)).toBeNull();
    expect(storage.getItem('kith:theme')).toBe('light');
    expect(storage.getItem('kith:sort-mode')).toBe('oldest');
  });

  it('handles throwing Storage implementations gracefully without crashing', () => {
    const throwingStorage = createThrowingStorage();

    expect(() => {
      saveNoteDraft(
        'friend-1',
        null,
        { contentHtml: '<p>Test</p>', noteDate: '2026-11-27', isMeetup: true },
        throwingStorage,
      );
    }).not.toThrow();
    expect(loadNoteDraft('friend-1', null, throwingStorage)).toBeNull();
    expect(() => clearNoteDraft('friend-1', null, throwingStorage)).not.toThrow();
    expect(() => clearFriendNoteDrafts('friend-1', throwingStorage)).not.toThrow();
    expect(() => clearAllNoteDrafts(throwingStorage)).not.toThrow();
  });
});

describe('matchesInitialNote and persistOrClearDraft', () => {
  const existingNote: Note = {
    id: 'note-1',
    userId: 'user-1',
    friendId: 'friend-1',
    contentHtml: '<p>Lunch with <strong>Sam</strong>.</p><ul><li>Ask about studio</li></ul>',
    contentText: 'Lunch with Sam. Ask about studio',
    noteDate: '2026-11-27',
    isMeetup: true,
    createdAt: '2026-11-27T12:00:00.000Z',
    updatedAt: '2026-11-27T12:00:00.000Z',
  };

  it('treats TipTap-serialized list paragraphs and normalized tags as unchanged and never persists a draft', () => {
    const storage = createMemoryStorage();
    const tiptapEquivalentHtml =
      '<p>Lunch with <b class="x">Sam</b>.</p><ul><li><p>Ask about studio</p></li></ul>';

    expect(normalizeComparableNoteHtml(tiptapEquivalentHtml)).toBe(
      normalizeComparableNoteHtml(existingNote.contentHtml),
    );
    expect(
      matchesInitialNote(
        { contentHtml: tiptapEquivalentHtml, noteDate: '2026-11-27', isMeetup: true },
        existingNote,
      ),
    ).toBe(true);

    persistOrClearDraft(
      'friend-1',
      'note-1',
      { contentHtml: tiptapEquivalentHtml, noteDate: '2026-11-27', isMeetup: true },
      existingNote,
      storage,
    );
    expect(storage.getItem('kith:draft:friend-1:note-1')).toBeNull();
  });

  it('persists genuinely modified existing notes and clears the draft when reverted', () => {
    const storage = createMemoryStorage();

    persistOrClearDraft(
      'friend-1',
      'note-1',
      { contentHtml: '<p>Updated note text</p>', noteDate: '2026-11-27', isMeetup: true },
      existingNote,
      storage,
    );
    expect(loadNoteDraft('friend-1', 'note-1', storage)?.contentHtml).toBe(
      '<p>Updated note text</p>',
    );

    persistOrClearDraft(
      'friend-1',
      'note-1',
      { contentHtml: existingNote.contentHtml, noteDate: '2026-11-27', isMeetup: true },
      existingNote,
      storage,
    );
    expect(storage.getItem('kith:draft:friend-1:note-1')).toBeNull();
  });
});
