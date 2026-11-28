/**
 * @fileoverview Unit tests for SupabaseRepository covering magic-link `next`
 * plumbing, field length limits, and Postgres 22P02 invalid UUID handling.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createMockSupabaseHarness,
  createNoteRow,
  SUPABASE_TEST_ORIGIN,
} from '@/lib/__tests__/supabase-repo-test-helpers';
import type { MockSupabaseHarness } from '@/lib/__tests__/supabase-repo-test-helpers';
import type { RepoErrorLike } from '@/lib/data/repo-helpers';
import { SupabaseRepository } from '@/lib/data/supabase-repo';
import {
  MAX_FRIEND_NAME_LENGTH,
  MAX_FRIEND_TAG_LENGTH,
  MAX_NOTE_HTML_LENGTH,
  MAX_PINNED_CONTEXT_LENGTH,
} from '@/lib/validation';

let activeHarness: MockSupabaseHarness;

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => activeHarness.client,
}));

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_TEST_ORIGIN);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key-test');
  activeHarness = createMockSupabaseHarness();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('SupabaseRepository requestMagicLink (#12)', () => {
  it('appends sanitized next query parameter and omits root or unsafe values', async () => {
    const repo = new SupabaseRepository();

    await repo.requestMagicLink('Friend@Example.com', 'https://kith.app/', '/friends/123?tab=notes');
    expect(activeHarness.auth.signInWithOtp).toHaveBeenLastCalledWith({
      email: 'friend@example.com',
      options: { emailRedirectTo: 'https://kith.app/auth/callback?next=%2Ffriends%2F123%3Ftab%3Dnotes' },
    });

    for (const candidate of [undefined, '', '/', '//evil.com', 'https://evil.com/pwn', '/\\evil.com']) {
      await repo.requestMagicLink('friend@example.com', 'https://kith.app', candidate);
      expect(activeHarness.auth.signInWithOtp).toHaveBeenLastCalledWith({
        email: 'friend@example.com',
        options: { emailRedirectTo: 'https://kith.app/auth/callback' },
      });
    }
  });
});

describe('SupabaseRepository length limits (#13) and invalid UUID handling', () => {
  it('enforces field length bounds before making DB calls on friend and note writes', async () => {
    const repo = new SupabaseRepository();

    await expect(
      repo.createFriend({ firstName: 'a'.repeat(MAX_FRIEND_NAME_LENGTH + 1) }),
    ).rejects.toThrow('100 characters');
    await expect(
      repo.createFriend({ firstName: 'Ok', lastNameOrTag: 'b'.repeat(MAX_FRIEND_TAG_LENGTH + 1) }),
    ).rejects.toThrow('100 characters');
    await expect(
      repo.createFriend({ firstName: 'Ok', pinnedContext: 'c'.repeat(MAX_PINNED_CONTEXT_LENGTH + 1) }),
    ).rejects.toThrow('5,000 characters');
    await expect(
      repo.updateFriend('friend-1', { pinnedContext: 'c'.repeat(MAX_PINNED_CONTEXT_LENGTH + 1) }),
    ).rejects.toThrow('5,000 characters');

    const tooLongNote = `<p>${'n'.repeat(MAX_NOTE_HTML_LENGTH)}</p>`;
    await expect(
      repo.createNote({ friendId: 'friend-1', contentHtml: tooLongNote, noteDate: '2026-11-27', isMeetup: true }),
    ).rejects.toThrow('100,000 characters');
    await expect(
      repo.updateNote('note-1', { contentHtml: tooLongNote }),
    ).rejects.toThrow('100,000 characters');
    expect(activeHarness.calls).toHaveLength(0);

    activeHarness.queueOutcome({ data: createNoteRow({ content_html: '<p>Safe</p>', content_text: 'Safe' }), error: null });
    const saved = await repo.createNote({
      friendId: 'friend-1',
      contentHtml: `<p>Safe</p><script>${'x'.repeat(120_000)}</script>`,
      noteDate: '2026-11-27',
      isMeetup: true,
    });
    expect(saved.contentHtml).toBe('<p>Safe</p>');
  });

  it('handles Postgres 22P02 invalid UUID responses gracefully', async () => {
    const repo = new SupabaseRepository();
    const uuidErr: RepoErrorLike = { code: '22P02', message: 'invalid input syntax for type uuid' };
    activeHarness.queueOutcome({ data: null, error: uuidErr });
    activeHarness.queueOutcome({ data: null, error: uuidErr });
    activeHarness.queueOutcome({ data: null, error: uuidErr });

    expect(await repo.getFriendById('not-a-uuid')).toBeNull();
    expect(await repo.listNotesForFriend('not-a-uuid')).toEqual([]);
    await expect(repo.updateFriend('not-a-uuid', { avatarUrl: null })).rejects.toThrow('Friend not found.');
  });
});
