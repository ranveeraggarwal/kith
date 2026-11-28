/**
 * @fileoverview Unit tests for SupabaseRepository covering E2EE ciphertext-only
 * persistence, vault lock enforcement, magic-link `next` plumbing, field length
 * limits, chronological note sorting, and Postgres 22P02 invalid UUID handling.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createEncryptedFriendRow,
  createEncryptedNoteRow,
  createMockSupabaseHarness,
  createTestDek,
  SUPABASE_TEST_ORIGIN,
  SUPABASE_TEST_USER_ID,
} from '@/lib/__tests__/supabase-repo-test-helpers';
import type { MockSupabaseHarness } from '@/lib/__tests__/supabase-repo-test-helpers';
import { VaultLockedError, VaultSessionManager } from '@/lib/crypto/vault-session';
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

async function createUnlockedRepo(): Promise<{
  repo: SupabaseRepository;
  vaultSession: VaultSessionManager;
  dek: CryptoKey;
}> {
  const dek = await createTestDek();
  const vaultSession = new VaultSessionManager();
  vaultSession.setUnlockedForTesting(SUPABASE_TEST_USER_ID, dek);
  return { repo: new SupabaseRepository(vaultSession), vaultSession, dek };
}

describe('SupabaseRepository requestMagicLink (#12)', () => {
  it('appends sanitized next query parameter and omits root or unsafe values', async () => {
    const repo = new SupabaseRepository(new VaultSessionManager());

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

describe('SupabaseRepository E2EE persistence, length limits, and UUID handling', () => {
  it('blocks data reads and writes with VaultLockedError when vault is locked', async () => {
    const repo = new SupabaseRepository(new VaultSessionManager());
    await expect(repo.listFriends()).rejects.toThrow(VaultLockedError);
    await expect(repo.listAllNotes()).rejects.toThrow(VaultLockedError);
    await expect(repo.createFriend({ firstName: 'Maya' })).rejects.toThrow(VaultLockedError);
  });

  it('encrypts friend and note payloads without sending plaintext columns to Postgres', async () => {
    const { repo, dek } = await createUnlockedRepo();

    // Create friend: capture encrypted payload and echo row back as DB would.
    let capturedFriendId = '';
    const friendInsertProxy = activeHarness.client.from as (table: string) => Record<string, unknown>;
    void friendInsertProxy;

    const savedFriendRow = await createEncryptedFriendRow(dek, {
      id: 'friend-echo',
      payload: { firstName: 'Maya', lastNameOrTag: 'Design studio', pinnedContext: 'Peanut allergy' },
    });
    activeHarness.queueOutcome({ data: savedFriendRow, error: null });
    const createdFriend = await repo.createFriend({
      firstName: 'Maya',
      lastNameOrTag: 'Design studio',
      pinnedContext: 'Peanut allergy',
    });
    const friendInsert = activeHarness.calls[0];
    capturedFriendId = String(friendInsert.payload?.id ?? '');
    expect(capturedFriendId.length).toBeGreaterThan(10);
    expect(Object.keys(friendInsert.payload ?? {}).sort()).toEqual([
      'encrypted_payload',
      'id',
      'key_version',
    ]);
    expect(JSON.stringify(friendInsert.payload)).not.toContain('Maya');
    expect(JSON.stringify(friendInsert.payload)).not.toContain('Peanut allergy');
    expect(createdFriend.firstName).toBe('Maya');

    // Create note: verify sanitized HTML and zero plaintext in insert payload.
    const savedNoteRow = await createEncryptedNoteRow(dek, {
      id: 'note-echo',
      friendId: 'friend-1',
      payload: { contentHtml: '<p>Safe</p>', contentText: 'Safe', noteDate: '2026-11-27', isMeetup: false },
    });
    activeHarness.queueOutcome({ data: savedNoteRow, error: null });
    const savedNote = await repo.createNote({
      friendId: 'friend-1',
      contentHtml: `<p>Safe</p><script>${'x'.repeat(120_000)}</script>`,
      noteDate: '2026-11-27',
      isMeetup: false,
    });
    const noteInsert = activeHarness.calls[1];
    expect(Object.keys(noteInsert.payload ?? {}).sort()).toEqual([
      'encrypted_payload',
      'friend_id',
      'id',
      'key_version',
    ]);
    expect(JSON.stringify(noteInsert.payload)).not.toContain('Safe');
    expect(JSON.stringify(noteInsert.payload)).not.toContain('2026-11-27');
    expect(savedNote.contentHtml).toBe('<p>Safe</p>');
    expect(savedNote.isMeetup).toBe(false);
  });

  it('sorts decrypted notes chronologically client-side (noteDate desc)', async () => {
    const { repo, dek } = await createUnlockedRepo();
    const olderRow = await createEncryptedNoteRow(dek, {
      id: 'n-old',
      createdAt: '2026-11-28T10:00:00.000Z',
      payload: { contentHtml: '<p>Backdated</p>', contentText: 'Backdated', noteDate: '2026-10-01', isMeetup: true },
    });
    const newerRow = await createEncryptedNoteRow(dek, {
      id: 'n-new',
      createdAt: '2026-11-20T10:00:00.000Z',
      payload: { contentHtml: '<p>Recent</p>', contentText: 'Recent', noteDate: '2026-11-25', isMeetup: true },
    });
    activeHarness.queueOutcome({ data: [olderRow, newerRow], error: null });

    const notes = await repo.listAllNotes();
    expect(notes.map((n) => n.id)).toEqual(['n-new', 'n-old']);
  });

  it('enforces field length bounds before making DB calls on friend and note writes', async () => {
    const { repo } = await createUnlockedRepo();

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
  });

  it('handles Postgres 22P02 invalid UUID responses gracefully', async () => {
    const { repo } = await createUnlockedRepo();
    const uuidErr: RepoErrorLike = { code: '22P02', message: 'invalid input syntax for type uuid' };
    activeHarness.queueOutcome({ data: null, error: uuidErr });
    activeHarness.queueOutcome({ data: null, error: uuidErr });
    activeHarness.queueOutcome({ data: null, error: uuidErr });

    expect(await repo.getFriendById('not-a-uuid')).toBeNull();
    expect(await repo.listNotesForFriend('not-a-uuid')).toEqual([]);
    await expect(repo.updateFriend('not-a-uuid', { avatarUrl: null })).rejects.toThrow('Friend not found.');
  });

  it('skips individual corrupt rows in lists while throwing if every row fails decryption', async () => {
    const { repo, dek } = await createUnlockedRepo();
    const otherDek = await createTestDek('other-user');

    const validFriend = await createEncryptedFriendRow(dek, { id: 'f-good', payload: { firstName: 'Maya' } });
    const corruptFriend = { ...validFriend, id: 'f-bad', encrypted_payload: '{"v":1,"iv":"bad","ct":"bad"}' };
    activeHarness.queueOutcome({ data: [validFriend, corruptFriend], error: null });
    const friends = await repo.listFriends();
    expect(friends.map((item) => item.id)).toEqual(['f-good']);

    const validNote = await createEncryptedNoteRow(dek, { id: 'n-good', payload: { contentHtml: '<p>Ok</p>', contentText: 'Ok' } });
    const foreignNote = await createEncryptedNoteRow(otherDek, { id: 'n-foreign', userId: 'other-user' });
    activeHarness.queueOutcome({ data: [validNote, foreignNote], error: null });
    const notes = await repo.listAllNotes();
    expect(notes.map((item) => item.id)).toEqual(['n-good']);

    // When every row in a non-empty list fails decryption, surface an error instead of empty state.
    activeHarness.queueOutcome({ data: [corruptFriend], error: null });
    await expect(repo.listFriends()).rejects.toThrow('Could not decrypt your friends list');
  });
});
