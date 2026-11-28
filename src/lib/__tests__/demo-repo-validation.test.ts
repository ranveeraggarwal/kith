/**
 * @fileoverview Unit tests for DemoRepository field length limits, repo-helpers
 * security validation, and SupabaseRepository concurrent 22P02 UUID handling.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestDek } from '@/lib/__tests__/supabase-repo-test-helpers';
import { VaultSessionManager } from '@/lib/crypto/vault-session';
import { DemoRepository } from '@/lib/data/demo-repo';
import { extractAvatarStoragePath, isValidEmailAddress } from '@/lib/data/repo-helpers';
import { SupabaseRepository } from '@/lib/data/supabase-repo';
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

beforeEach(() => {
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: createMemoryStorage() },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
});

describe('DemoRepository field length limits (#13)', () => {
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
    const dek = await createTestDek('user-1');
    const vaultSession = new VaultSessionManager();
    vaultSession.setUnlockedForTesting('user-1', dek);
    const repo = new SupabaseRepository(vaultSession);
    const result = await Promise.all([
      repo.getFriendById('not-a-uuid'),
      repo.listNotesForFriend('not-a-uuid'),
    ]);

    expect(result).toEqual([null, []]);
  });
});
