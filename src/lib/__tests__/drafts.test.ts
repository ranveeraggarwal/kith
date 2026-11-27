/**
 * @fileoverview Unit tests for note draft persistence, validation, and
 * corrupted-JSON resilience in src/lib/drafts.ts.
 */

import { describe, expect, it } from 'vitest';

import {
  clearNoteDraft,
  DRAFT_DEBOUNCE_MS,
  getDraftStorageKey,
  loadNoteDraft,
  saveNoteDraft,
} from '@/lib/drafts';

/**
 * Creates a lightweight in-memory Storage implementation for deterministic
 * Node/Vitest tests.
 */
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

    expect(newDraft).not.toBeNull();
    expect(newDraft?.contentHtml).toBe('<p>Walked through the botanical garden.</p>');
    expect(newDraft?.noteDate).toBe('2026-11-27');
    expect(newDraft?.isMeetup).toBe(true);
    expect(newDraft?.savedAt).toBeTruthy();

    expect(editDraft).not.toBeNull();
    expect(editDraft?.isMeetup).toBe(false);
    expect(editDraft?.noteDate).toBe('2026-11-26');
  });

  it('clears the stored draft when saving empty HTML', () => {
    const storage = createMemoryStorage();

    saveNoteDraft(
      'friend-1',
      null,
      {
        contentHtml: '<p>Initial text</p>',
        noteDate: '2026-11-27',
        isMeetup: true,
      },
      storage,
    );
    expect(loadNoteDraft('friend-1', null, storage)).not.toBeNull();

    saveNoteDraft(
      'friend-1',
      null,
      {
        contentHtml: '<p><br></p>',
        noteDate: '2026-11-27',
        isMeetup: true,
      },
      storage,
    );
    expect(loadNoteDraft('friend-1', null, storage)).toBeNull();
    expect(storage.getItem('kith:draft:friend-1:new')).toBeNull();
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
});
