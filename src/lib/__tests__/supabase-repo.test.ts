/**
 * @fileoverview Unit tests for SupabaseRepository covering private avatar
 * uploads, canonical path normalization, non-destructive edits, batched signed
 * URL hydration, length limits, magic-link `next` plumbing, and UUID handling.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AVATAR_SIGNED_URL_TTL_SECONDS } from '@/lib/data/avatar-storage';
import type { FriendRow, NoteRow, RepoErrorLike } from '@/lib/data/repo-helpers';
import { SupabaseRepository } from '@/lib/data/supabase-repo';
import {
  MAX_FRIEND_NAME_LENGTH,
  MAX_FRIEND_TAG_LENGTH,
  MAX_NOTE_HTML_LENGTH,
  MAX_PINNED_CONTEXT_LENGTH,
} from '@/lib/validation';

const ORIGIN = 'https://proj.supabase.co';
const USER_ID = 'user-1';

interface QueryOutcome {
  data: unknown;
  error: RepoErrorLike | null;
}

interface MockTableCall {
  table: string;
  action: 'select' | 'insert' | 'update' | 'delete';
  payload?: Record<string, unknown>;
}

interface MockSupabaseHarness {
  auth: {
    getUser: ReturnType<typeof vi.fn>;
    signInWithOtp: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
  };
  storageApi: {
    upload: ReturnType<typeof vi.fn>;
    createSignedUrl: ReturnType<typeof vi.fn>;
    createSignedUrls: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  calls: MockTableCall[];
  queueOutcome: (outcome: QueryOutcome) => void;
  client: Record<string, unknown>;
}

let activeHarness: MockSupabaseHarness;

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => activeHarness.client,
}));

function createFriendRow(overrides: Partial<FriendRow> = {}): FriendRow {
  return {
    id: 'friend-1',
    user_id: USER_ID,
    first_name: 'Maya',
    last_name_or_tag: 'Design studio',
    avatar_url: 'user-1/existing.webp',
    pinned_context: 'Loves matcha',
    created_at: '2026-11-27T00:00:00.000Z',
    updated_at: '2026-11-27T00:00:00.000Z',
    ...overrides,
  };
}

function createNoteRow(overrides: Partial<NoteRow> = {}): NoteRow {
  return {
    id: 'note-1',
    user_id: USER_ID,
    friend_id: 'friend-1',
    content_html: '<p>Great coffee</p>',
    content_text: 'Great coffee',
    note_date: '2026-11-27',
    is_meetup: true,
    created_at: '2026-11-27T00:00:00.000Z',
    updated_at: '2026-11-27T00:00:00.000Z',
    ...overrides,
  };
}

function createMockHarness(): MockSupabaseHarness {
  const outcomes: QueryOutcome[] = [];
  const calls: MockTableCall[] = [];

  const auth = {
    getUser: vi.fn().mockResolvedValue({
      data: { user: { id: USER_ID, email: 'kith@example.com' } },
      error: null,
    }),
    signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
  };

  const storageApi = {
    upload: vi.fn().mockResolvedValue({ error: null }),
    createSignedUrl: vi.fn(async (path: string) => ({
      data: { signedUrl: `${ORIGIN}/storage/v1/object/sign/avatars/${path}?token=sig` },
      error: null,
    })),
    createSignedUrls: vi.fn(async (paths: string[]) => ({
      data: paths.map((path) => ({
        error: null,
        path,
        signedUrl: `${ORIGIN}/storage/v1/object/sign/avatars/${path}?token=batch`,
      })),
      error: null,
    })),
    remove: vi.fn().mockResolvedValue({ data: [], error: null }),
  };

  const from = (table: string): Record<string, unknown> => {
    const record: MockTableCall = { table, action: 'select' };
    const nextResult = (): Promise<QueryOutcome> => {
      calls.push(record);
      return Promise.resolve(outcomes.shift() ?? { data: null, error: null });
    };
    const chain: Record<string, unknown> = {
      select: () => chain,
      insert: (payload: Record<string, unknown>) => {
        record.action = 'insert';
        record.payload = payload;
        return chain;
      },
      update: (payload: Record<string, unknown>) => {
        record.action = 'update';
        record.payload = payload;
        return chain;
      },
      delete: () => {
        record.action = 'delete';
        return chain;
      },
      eq: () => chain,
      order: () => chain,
      single: () => chain,
      maybeSingle: () => chain,
      overrideTypes: () => nextResult(),
      then: (
        onFulfilled: (value: QueryOutcome) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => nextResult().then(onFulfilled, onRejected),
    };
    return chain;
  };

  return {
    auth,
    storageApi,
    calls,
    queueOutcome: (outcome: QueryOutcome) => {
      outcomes.push(outcome);
    },
    client: {
      auth,
      from,
      storage: { from: () => storageApi },
    },
  };
}

const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const originalKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = ORIGIN;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key-test';
  activeHarness = createMockHarness();
});

afterEach(() => {
  if (originalUrl === undefined) {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  } else {
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
  }
  if (originalKey === undefined) {
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  } else {
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalKey;
  }
});

describe('SupabaseRepository private avatar lifecycle (#6)', () => {
  it('uploads to owner folder, returns a signed URL, caches it, and validates inputs', async () => {
    const repo = new SupabaseRepository();
    const blob = new Blob(['webp-bytes'], { type: 'image/webp' });

    const signedUrl = await repo.uploadAvatar(blob, 'image/webp');
    expect(signedUrl).toMatch(/^https:\/\/proj\.supabase\.co\/storage\/v1\/object\/sign\/avatars\/user-1\/.+\.webp\?token=sig$/);
    expect(activeHarness.storageApi.upload).toHaveBeenCalledTimes(1);
    const uploadedPath = String(activeHarness.storageApi.upload.mock.calls[0][0]);
    expect(uploadedPath.startsWith(`${USER_ID}/`)).toBe(true);
    expect(activeHarness.storageApi.createSignedUrl).toHaveBeenCalledWith(
      uploadedPath,
      AVATAR_SIGNED_URL_TTL_SECONDS,
    );

    // Rejects invalid MIME, >2MB, unauthenticated, and signing failures.
    await expect(repo.uploadAvatar(blob, 'image/gif')).rejects.toThrow('WebP, JPEG, or PNG');
    const oversized = new Blob([new Uint8Array(2 * 1024 * 1024 + 1)], { type: 'image/webp' });
    await expect(repo.uploadAvatar(oversized, 'image/webp')).rejects.toThrow('2 MB');

    activeHarness.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    await expect(repo.uploadAvatar(blob, 'image/webp')).rejects.toThrow('must be signed in');

    activeHarness.storageApi.createSignedUrl.mockResolvedValueOnce({
      data: null,
      error: { message: 'signing failed' },
    });
    await expect(repo.uploadAvatar(blob, 'image/webp')).rejects.toThrow('signing failed');
  });

  it('normalizes signed URLs to canonical paths on createFriend and rejects forged URLs', async () => {
    const repo = new SupabaseRepository();
    const signedInput = `${ORIGIN}/storage/v1/object/sign/avatars/user-1/new.webp?token=tok1`;
    activeHarness.queueOutcome({
      data: createFriendRow({ avatar_url: 'user-1/new.webp' }),
      error: null,
    });

    const created = await repo.createFriend({
      firstName: 'Maya',
      lastNameOrTag: 'Design studio',
      avatarUrl: signedInput,
      pinnedContext: '  Loves matcha  ',
    });

    expect(activeHarness.calls[0].action).toBe('insert');
    expect(activeHarness.calls[0].payload).toEqual({
      first_name: 'Maya',
      last_name_or_tag: 'Design studio',
      avatar_url: 'user-1/new.webp',
      pinned_context: 'Loves matcha',
    });
    expect(created.avatarUrl).toBe(`${ORIGIN}/storage/v1/object/sign/avatars/user-1/new.webp?token=sig`);

    await expect(
      repo.createFriend({ firstName: 'Bad', avatarUrl: 'https://evil.com/storage/v1/object/sign/avatars/user-1/a.webp?token=x' }),
    ).rejects.toThrow('Invalid avatar URL');
    await expect(
      repo.createFriend({ firstName: 'Bad', avatarUrl: 'user-2/stolen.webp' }),
    ).rejects.toThrow('Invalid avatar URL');
    await expect(
      repo.createFriend({ firstName: 'Bad', avatarUrl: 'javascript:alert(1)' }),
    ).rejects.toThrow('Invalid avatar URL');
  });

  it('batch-signs avatars once in listFriends, hydrates legacy public URLs, and falls back on error', async () => {
    const repo = new SupabaseRepository();
    activeHarness.queueOutcome({
      data: [
        createFriendRow({ id: 'f1', avatar_url: 'user-1/a.webp' }),
        createFriendRow({ id: 'f2', avatar_url: `${ORIGIN}/storage/v1/object/public/avatars/user-1/legacy.png` }),
        createFriendRow({ id: 'f3', avatar_url: null }),
      ],
      error: null,
    });

    const friends = await repo.listFriends();
    expect(activeHarness.storageApi.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(activeHarness.storageApi.createSignedUrls).toHaveBeenCalledWith(
      ['user-1/a.webp', 'user-1/legacy.png'],
      AVATAR_SIGNED_URL_TTL_SECONDS,
    );
    expect(friends[0].avatarUrl).toBe(`${ORIGIN}/storage/v1/object/sign/avatars/user-1/a.webp?token=batch`);
    expect(friends[1].avatarUrl).toBe(`${ORIGIN}/storage/v1/object/sign/avatars/user-1/legacy.png?token=batch`);
    expect(friends[2].avatarUrl).toBeNull();

    // Signing failure falls back gracefully to null without crashing listFriends.
    const repo2 = new SupabaseRepository();
    activeHarness.storageApi.createSignedUrls.mockResolvedValueOnce({
      data: null,
      error: { message: 'storage unavailable' },
    });
    activeHarness.queueOutcome({
      data: [createFriendRow({ id: 'f1', avatar_url: 'user-1/a.webp' })],
      error: null,
    });
    const fallbackFriends = await repo2.listFriends();
    expect(fallbackFriends[0].avatarUrl).toBeNull();
  });

  it('does NOT delete avatar on non-avatar updateFriend even when signed URL is re-submitted', async () => {
    const repo = new SupabaseRepository();
    const existingSigned = `${ORIGIN}/storage/v1/object/sign/avatars/user-1/existing.webp?token=old`;

    // 1. Re-submitting existing signed URL (FriendFormModal edit flow).
    activeHarness.queueOutcome({ data: { avatar_url: 'user-1/existing.webp', user_id: USER_ID }, error: null });
    activeHarness.queueOutcome({ data: createFriendRow({ first_name: 'Maya Lin', avatar_url: 'user-1/existing.webp' }), error: null });

    const updated = await repo.updateFriend('friend-1', {
      firstName: 'Maya Lin',
      avatarUrl: existingSigned,
    });
    expect(activeHarness.calls[1].payload).toEqual({
      first_name: 'Maya Lin',
      avatar_url: 'user-1/existing.webp',
    });
    expect(activeHarness.storageApi.remove).not.toHaveBeenCalled();
    expect(updated.avatarUrl).toContain('user-1/existing.webp');

    // 2. Legacy public URL row edited without changing avatar upgrades to canonical path without removal.
    const legacySigned = `${ORIGIN}/storage/v1/object/sign/avatars/user-1/legacy.png?token=leg`;
    activeHarness.queueOutcome({
      data: { avatar_url: `${ORIGIN}/storage/v1/object/public/avatars/user-1/legacy.png`, user_id: USER_ID },
      error: null,
    });
    activeHarness.queueOutcome({
      data: createFriendRow({ first_name: 'Maya Legacy', avatar_url: 'user-1/legacy.png' }),
      error: null,
    });
    await repo.updateFriend('friend-1', { firstName: 'Maya Legacy', avatarUrl: legacySigned });
    expect(activeHarness.calls[3].payload).toEqual({
      first_name: 'Maya Legacy',
      avatar_url: 'user-1/legacy.png',
    });
    expect(activeHarness.storageApi.remove).not.toHaveBeenCalled();

    // 3. Omitting avatarUrl altogether (PinnedContextCard edit flow).
    activeHarness.queueOutcome({ data: createFriendRow({ pinned_context: 'Updated context' }), error: null });
    await repo.updateFriend('friend-1', { pinnedContext: 'Updated context' });
    expect(activeHarness.storageApi.remove).not.toHaveBeenCalled();
  });

  it('removes replaced or cleared avatars on updateFriend and cleans up on deleteFriend', async () => {
    const repo = new SupabaseRepository();
    const newSigned = `${ORIGIN}/storage/v1/object/sign/avatars/user-1/replacement.webp?token=new`;

    // Replace existing avatar.
    activeHarness.queueOutcome({ data: { avatar_url: 'user-1/existing.webp', user_id: USER_ID }, error: null });
    activeHarness.queueOutcome({ data: createFriendRow({ avatar_url: 'user-1/replacement.webp' }), error: null });
    await repo.updateFriend('friend-1', { avatarUrl: newSigned });
    expect(activeHarness.storageApi.remove).toHaveBeenCalledWith(['user-1/existing.webp']);

    // Clear avatar to null.
    activeHarness.storageApi.remove.mockClear();
    activeHarness.queueOutcome({ data: { avatar_url: 'user-1/replacement.webp', user_id: USER_ID }, error: null });
    activeHarness.queueOutcome({ data: createFriendRow({ avatar_url: null }), error: null });
    const cleared = await repo.updateFriend('friend-1', { avatarUrl: null });
    expect(cleared.avatarUrl).toBeNull();
    expect(activeHarness.storageApi.remove).toHaveBeenCalledWith(['user-1/replacement.webp']);

    // deleteFriend cleans up both canonical paths and legacy public URLs.
    activeHarness.storageApi.remove.mockClear();
    activeHarness.queueOutcome({ data: { avatar_url: 'user-1/canon.webp', user_id: USER_ID }, error: null });
    await repo.deleteFriend('friend-1');
    expect(activeHarness.storageApi.remove).toHaveBeenCalledWith(['user-1/canon.webp']);

    activeHarness.storageApi.remove.mockClear();
    activeHarness.queueOutcome({
      data: { avatar_url: `${ORIGIN}/storage/v1/object/public/avatars/user-1/old.png`, user_id: USER_ID },
      error: null,
    });
    await repo.deleteFriend('friend-2');
    expect(activeHarness.storageApi.remove).toHaveBeenCalledWith(['user-1/old.png']);
  });

  it('clears the signed URL cache on signOut', async () => {
    const repo = new SupabaseRepository();
    activeHarness.queueOutcome({ data: createFriendRow({ avatar_url: 'user-1/a.webp' }), error: null });
    await repo.getFriendById('friend-1');
    expect(activeHarness.storageApi.createSignedUrl).toHaveBeenCalledTimes(1);

    await repo.signOut();
    activeHarness.queueOutcome({ data: createFriendRow({ avatar_url: 'user-1/a.webp' }), error: null });
    await repo.getFriendById('friend-1');
    expect(activeHarness.storageApi.createSignedUrl).toHaveBeenCalledTimes(2);
  });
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

    // Stripped script allows post-sanitized note under 100k to save cleanly.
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
