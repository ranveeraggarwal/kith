/**
 * @fileoverview Unit tests for SupabaseRepository private avatar uploads,
 * canonical path normalization, non-destructive edits, batched signed URL
 * hydration, cleanup, and cache invalidation.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createFriendRow,
  createMockSupabaseHarness,
  SUPABASE_TEST_ORIGIN,
  SUPABASE_TEST_USER_ID,
} from '@/lib/__tests__/supabase-repo-test-helpers';
import type { MockSupabaseHarness } from '@/lib/__tests__/supabase-repo-test-helpers';
import { AVATAR_SIGNED_URL_TTL_SECONDS } from '@/lib/data/avatar-storage';
import { SupabaseRepository } from '@/lib/data/supabase-repo';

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

describe('SupabaseRepository private avatar lifecycle (#6)', () => {
  it('uploads to owner folder, returns a signed URL, caches it, and validates inputs', async () => {
    const repo = new SupabaseRepository();
    const blob = new Blob(['webp-bytes'], { type: 'image/webp' });

    const signedUrl = await repo.uploadAvatar(blob, 'image/webp');
    expect(signedUrl).toMatch(
      /^https:\/\/proj\.supabase\.co\/storage\/v1\/object\/sign\/avatars\/user-1\/.+\.webp\?token=sig$/,
    );
    expect(activeHarness.storageApi.upload).toHaveBeenCalledTimes(1);
    const uploadedPath = String(activeHarness.storageApi.upload.mock.calls[0][0]);
    expect(uploadedPath.startsWith(`${SUPABASE_TEST_USER_ID}/`)).toBe(true);
    expect(activeHarness.storageApi.createSignedUrl).toHaveBeenCalledWith(
      uploadedPath,
      AVATAR_SIGNED_URL_TTL_SECONDS,
    );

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
    const signedInput = `${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/user-1/new.webp?token=tok1`;
    activeHarness.queueOutcome({ data: createFriendRow({ avatar_url: 'user-1/new.webp' }), error: null });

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
    expect(created.avatarUrl).toBe(
      `${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/user-1/new.webp?token=sig`,
    );

    await expect(
      repo.createFriend({
        firstName: 'Bad',
        avatarUrl: 'https://evil.com/storage/v1/object/sign/avatars/user-1/a.webp?token=x',
      }),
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
        createFriendRow({
          id: 'f2',
          avatar_url: `${SUPABASE_TEST_ORIGIN}/storage/v1/object/public/avatars/user-1/legacy.png`,
        }),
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
    expect(friends[0].avatarUrl).toBe(`${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/user-1/a.webp?token=batch`);
    expect(friends[1].avatarUrl).toBe(`${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/user-1/legacy.png?token=batch`);
    expect(friends[2].avatarUrl).toBeNull();

    const repo2 = new SupabaseRepository();
    activeHarness.storageApi.createSignedUrls.mockResolvedValueOnce({
      data: null,
      error: { message: 'storage unavailable' },
    });
    activeHarness.queueOutcome({ data: [createFriendRow({ id: 'f1', avatar_url: 'user-1/a.webp' })], error: null });
    const fallbackFriends = await repo2.listFriends();
    expect(fallbackFriends[0].avatarUrl).toBeNull();
  });

  it('preserves stored avatar path and skips Storage removal when updateFriend omits avatarUrl after signing failure', async () => {
    const repo = new SupabaseRepository();
    activeHarness.storageApi.createSignedUrl.mockResolvedValueOnce({
      data: null,
      error: { message: 'transient storage 503' },
    });
    activeHarness.queueOutcome({ data: createFriendRow({ avatar_url: 'user-1/existing.webp' }), error: null });

    const loaded = await repo.getFriendById('friend-1');
    expect(loaded?.avatarUrl).toBeNull();

    activeHarness.queueOutcome({
      data: createFriendRow({ first_name: 'Maya Updated', avatar_url: 'user-1/existing.webp' }),
      error: null,
    });
    const updated = await repo.updateFriend('friend-1', { firstName: 'Maya Updated' });
    const updateCall = activeHarness.calls[activeHarness.calls.length - 1];
    expect(updateCall.action).toBe('update');
    expect(updateCall.payload).toEqual({ first_name: 'Maya Updated' });
    expect('avatar_url' in (updateCall.payload ?? {})).toBe(false);
    expect(activeHarness.storageApi.remove).not.toHaveBeenCalled();
    expect(updated.avatarUrl).toBe(
      `${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/user-1/existing.webp?token=sig`,
    );
  });

  it('does NOT delete avatar on non-avatar updateFriend even when signed URL is re-submitted', async () => {
    const repo = new SupabaseRepository();
    const existingSigned = `${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/user-1/existing.webp?token=old`;

    activeHarness.queueOutcome({ data: { avatar_url: 'user-1/existing.webp', user_id: SUPABASE_TEST_USER_ID }, error: null });
    activeHarness.queueOutcome({ data: createFriendRow({ first_name: 'Maya Lin', avatar_url: 'user-1/existing.webp' }), error: null });
    const updated = await repo.updateFriend('friend-1', { firstName: 'Maya Lin', avatarUrl: existingSigned });
    expect(activeHarness.calls[1].payload).toEqual({ first_name: 'Maya Lin', avatar_url: 'user-1/existing.webp' });
    expect(activeHarness.storageApi.remove).not.toHaveBeenCalled();
    expect(updated.avatarUrl).toContain('user-1/existing.webp');

    const legacySigned = `${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/user-1/legacy.png?token=leg`;
    activeHarness.queueOutcome({
      data: { avatar_url: `${SUPABASE_TEST_ORIGIN}/storage/v1/object/public/avatars/user-1/legacy.png`, user_id: SUPABASE_TEST_USER_ID },
      error: null,
    });
    activeHarness.queueOutcome({ data: createFriendRow({ first_name: 'Maya Legacy', avatar_url: 'user-1/legacy.png' }), error: null });
    await repo.updateFriend('friend-1', { firstName: 'Maya Legacy', avatarUrl: legacySigned });
    expect(activeHarness.calls[3].payload).toEqual({ first_name: 'Maya Legacy', avatar_url: 'user-1/legacy.png' });
    expect(activeHarness.storageApi.remove).not.toHaveBeenCalled();

    activeHarness.queueOutcome({ data: createFriendRow({ pinned_context: 'Updated context' }), error: null });
    await repo.updateFriend('friend-1', { pinnedContext: 'Updated context' });
    expect(activeHarness.storageApi.remove).not.toHaveBeenCalled();
  });

  it('removes replaced or cleared avatars on updateFriend and cleans up on deleteFriend', async () => {
    const repo = new SupabaseRepository();
    const newSigned = `${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/user-1/replacement.webp?token=new`;

    activeHarness.queueOutcome({ data: { avatar_url: 'user-1/existing.webp', user_id: SUPABASE_TEST_USER_ID }, error: null });
    activeHarness.queueOutcome({ data: createFriendRow({ avatar_url: 'user-1/replacement.webp' }), error: null });
    await repo.updateFriend('friend-1', { avatarUrl: newSigned });
    expect(activeHarness.storageApi.remove).toHaveBeenCalledWith(['user-1/existing.webp']);

    activeHarness.storageApi.remove.mockClear();
    activeHarness.queueOutcome({ data: { avatar_url: 'user-1/replacement.webp', user_id: SUPABASE_TEST_USER_ID }, error: null });
    activeHarness.queueOutcome({ data: createFriendRow({ avatar_url: null }), error: null });
    const cleared = await repo.updateFriend('friend-1', { avatarUrl: null });
    expect(cleared.avatarUrl).toBeNull();
    expect(activeHarness.storageApi.remove).toHaveBeenCalledWith(['user-1/replacement.webp']);

    activeHarness.storageApi.remove.mockClear();
    activeHarness.queueOutcome({ data: { avatar_url: 'user-1/canon.webp', user_id: SUPABASE_TEST_USER_ID }, error: null });
    await repo.deleteFriend('friend-1');
    expect(activeHarness.storageApi.remove).toHaveBeenCalledWith(['user-1/canon.webp']);

    activeHarness.storageApi.remove.mockClear();
    activeHarness.queueOutcome({
      data: { avatar_url: `${SUPABASE_TEST_ORIGIN}/storage/v1/object/public/avatars/user-1/old.png`, user_id: SUPABASE_TEST_USER_ID },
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
