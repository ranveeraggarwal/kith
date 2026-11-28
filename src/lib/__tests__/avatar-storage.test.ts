/**
 * @fileoverview Unit tests for private avatar path normalization, signed URL
 * caching, and batched signed URL resolution in src/lib/data/avatar-storage.ts.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  AVATAR_BUCKET_ID,
  AVATAR_SIGNED_URL_REFRESH_MARGIN_MS,
  AVATAR_SIGNED_URL_TTL_SECONDS,
  AvatarSignedUrlCache,
  normalizeAvatarPathForStorage,
  resolveFriendAvatarUrls,
  resolveSignedAvatarUrl,
} from '@/lib/data/avatar-storage';
import type { AvatarSigningClientLike } from '@/lib/data/avatar-storage';
import type { Friend } from '@/lib/types';

const ORIGIN = 'https://proj.supabase.co';
const USER_ID = 'user-1';

function buildFriend(id: string, avatarUrl: string | null): Friend {
  return {
    id,
    userId: USER_ID,
    firstName: `Friend ${id}`,
    lastNameOrTag: null,
    avatarUrl,
    pinnedContext: '',
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
  };
}

describe('normalizeAvatarPathForStorage', () => {
  it('accepts canonical paths, same-origin signed URLs, and legacy public URLs', () => {
    expect(normalizeAvatarPathForStorage('user-1/avatar_1.webp', USER_ID, ORIGIN)).toBe(
      'user-1/avatar_1.webp',
    );
    expect(
      normalizeAvatarPathForStorage(
        `${ORIGIN}/storage/v1/object/sign/avatars/user-1/avatar-2.jpg?token=eyJ.abc.def`,
        USER_ID,
        `${ORIGIN}/`,
      ),
    ).toBe('user-1/avatar-2.jpg');
    expect(
      normalizeAvatarPathForStorage(
        `${ORIGIN}/storage/v1/object/public/avatars/user-1/legacy.png`,
        USER_ID,
        ORIGIN,
      ),
    ).toBe('user-1/legacy.png');
  });

  it('rejects empty, cross-user, wrong-origin, traversal, and dangerous inputs', () => {
    const rejected: Array<string | null | undefined> = [
      null,
      undefined,
      '',
      '   ',
      'user-2/avatar.webp',
      'user-1/..',
      'user-1/.',
      'user-1/a..b.webp',
      '../user-1/avatar.webp',
      'user-1/sub/avatar.webp',
      'user-1\\avatar.webp',
      'user-1/avatar.webp?token=1',
      'user-1/avatar.webp#hash',
      ' user-1/avatar.webp',
      'user-1/avatar.webp ',
      'user-1/%2e%2e/user-2/a.webp',
      'user-1/a%2fb.webp',
      'user-1/a%5cb.webp',
      'user-1/pic\u0000.webp',
      'javascript:alert(1)',
      'data:image/webp;base64,AAA',
      'file:///storage/v1/object/public/avatars/user-1/avatar.webp',
      'https://evil.com/storage/v1/object/sign/avatars/user-1/avatar.webp?token=abc',
      'https://evil.com/storage/v1/object/public/avatars/user-1/avatar.webp',
      `${ORIGIN}/storage/v1/object/sign/avatars/user-2/avatar.webp?token=abc`,
      `${ORIGIN}/storage/v1/object/sign/avatars/user-2/../user-1/avatar.webp?token=abc`,
      `${ORIGIN}/storage/v1/object/sign/avatars/user-1/./avatar.webp?token=abc`,
      `${ORIGIN}/storage/v1/object/sign/avatars/user-1/%2E%2E/user-2/a.webp?token=abc`,
      `${ORIGIN}/storage/v1/object/sign/avatars/user-1/a%2Fb.webp?token=abc`,
      `${ORIGIN}/storage/v1/object/sign/avatars/user-1/a%5Cb.webp?token=abc`,
      `${ORIGIN}/storage/v1/object/other/avatars/user-1/avatar.webp`,
    ];

    for (const candidate of rejected) {
      expect(normalizeAvatarPathForStorage(candidate, USER_ID, ORIGIN)).toBeNull();
    }
    expect(normalizeAvatarPathForStorage('user-1/avatar.webp', '', ORIGIN)).toBeNull();
    expect(normalizeAvatarPathForStorage('user-1/avatar.webp', '../user-1', ORIGIN)).toBeNull();
  });
});

describe('AvatarSignedUrlCache', () => {
  it('serves hits within TTL, evicts inside refresh margin, and supports invalidate/clear', () => {
    const cache = new AvatarSignedUrlCache(AVATAR_SIGNED_URL_REFRESH_MARGIN_MS);
    const startMs = 1_000_000;
    const ttlSeconds = 3600;
    const signedUrl = `${ORIGIN}/storage/v1/object/sign/avatars/user-1/a.webp?token=t1`;

    cache.set('user-1/a.webp', signedUrl, ttlSeconds, startMs);
    expect(cache.get('user-1/a.webp', startMs + 60_000)).toBe(signedUrl);

    // Exactly inside the 5-minute refresh margin before 1-hour expiry.
    const withinMarginMs = startMs + ttlSeconds * 1000 - AVATAR_SIGNED_URL_REFRESH_MARGIN_MS;
    expect(cache.get('user-1/a.webp', withinMarginMs)).toBeNull();

    cache.set('user-1/a.webp', signedUrl, ttlSeconds, startMs);
    cache.set('user-1/b.webp', `${signedUrl}2`, ttlSeconds, startMs);
    cache.invalidate('user-1/a.webp');
    expect(cache.get('user-1/a.webp', startMs)).toBeNull();
    expect(cache.get('user-1/b.webp', startMs)).toBe(`${signedUrl}2`);

    cache.clear();
    expect(cache.get('user-1/b.webp', startMs)).toBeNull();
  });
});

describe('resolveSignedAvatarUrl and resolveFriendAvatarUrls', () => {
  it('resolves single avatars via cache and falls back cleanly to null on error', async () => {
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: `${ORIGIN}/storage/v1/object/sign/avatars/user-1/a.webp?token=t1` },
      error: null,
    });
    const createSignedUrls = vi.fn();
    const client: AvatarSigningClientLike = {
      storage: { from: () => ({ createSignedUrl, createSignedUrls }) },
    };
    const cache = new AvatarSignedUrlCache();
    let nowMs = 10_000;

    const first = await resolveSignedAvatarUrl(client, 'user-1/a.webp', USER_ID, {
      cache, expectedOrigin: ORIGIN, now: () => nowMs,
    });
    expect(first).toBe(`${ORIGIN}/storage/v1/object/sign/avatars/user-1/a.webp?token=t1`);
    expect(createSignedUrl).toHaveBeenCalledTimes(1);
    expect(createSignedUrl).toHaveBeenCalledWith('user-1/a.webp', AVATAR_SIGNED_URL_TTL_SECONDS);

    // Cache hit avoids a second Storage request.
    nowMs += 60_000;
    const second = await resolveSignedAvatarUrl(client, 'user-1/a.webp', USER_ID, {
      cache, expectedOrigin: ORIGIN, now: () => nowMs,
    });
    expect(second).toBe(first);
    expect(createSignedUrl).toHaveBeenCalledTimes(1);

    // Graceful fallback when signing fails or rejects.
    createSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    expect(
      await resolveSignedAvatarUrl(client, 'user-1/missing.webp', USER_ID, {
        cache, expectedOrigin: ORIGIN, now: () => nowMs,
      }),
    ).toBeNull();

    createSignedUrl.mockRejectedValueOnce(new Error('network down'));
    expect(
      await resolveSignedAvatarUrl(client, 'user-1/offline.webp', USER_ID, {
        cache, expectedOrigin: ORIGIN, now: () => nowMs,
      }),
    ).toBeNull();
  });

  it('batches unique uncached paths in one createSignedUrls call and hydrates legacy URLs', async () => {
    const createSignedUrl = vi.fn();
    const createSignedUrls = vi.fn().mockResolvedValue({
      data: [
        {
          error: null,
          path: 'user-1/one.webp',
          signedUrl: `${ORIGIN}/storage/v1/object/sign/avatars/user-1/one.webp?token=1`,
        },
        {
          error: null,
          path: 'user-1/legacy.png',
          signedUrl: `${ORIGIN}/storage/v1/object/sign/avatars/user-1/legacy.png?token=2`,
        },
        {
          error: 'Object not found',
          path: 'user-1/broken.webp',
          signedUrl: null,
        },
      ],
      error: null,
    });
    const fromSpy = vi.fn(() => ({ createSignedUrl, createSignedUrls }));
    const client: AvatarSigningClientLike = { storage: { from: fromSpy } };
    const cache = new AvatarSignedUrlCache();
    const nowMs = 50_000;
    cache.set('user-1/cached.webp', `${ORIGIN}/storage/v1/object/sign/avatars/user-1/cached.webp?token=c`, 3600, nowMs);

    const friends = [
      buildFriend('1', 'user-1/one.webp'),
      buildFriend('2', 'user-1/one.webp'),
      buildFriend('3', `${ORIGIN}/storage/v1/object/public/avatars/user-1/legacy.png`),
      buildFriend('4', 'user-1/cached.webp'),
      buildFriend('5', 'user-1/broken.webp'),
      buildFriend('6', null),
    ];

    const hydrated = await resolveFriendAvatarUrls(client, friends, USER_ID, {
      cache, expectedOrigin: ORIGIN, now: () => nowMs,
    });

    expect(fromSpy).toHaveBeenCalledWith(AVATAR_BUCKET_ID);
    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(createSignedUrls).toHaveBeenCalledWith(
      ['user-1/one.webp', 'user-1/legacy.png', 'user-1/broken.webp'],
      AVATAR_SIGNED_URL_TTL_SECONDS,
    );
    expect(hydrated.map((f) => f.avatarUrl)).toEqual([
      `${ORIGIN}/storage/v1/object/sign/avatars/user-1/one.webp?token=1`,
      `${ORIGIN}/storage/v1/object/sign/avatars/user-1/one.webp?token=1`,
      `${ORIGIN}/storage/v1/object/sign/avatars/user-1/legacy.png?token=2`,
      `${ORIGIN}/storage/v1/object/sign/avatars/user-1/cached.webp?token=c`,
      null,
      null,
    ]);

    // Second call hits cache for all signed paths without re-signing them.
    createSignedUrls.mockClear();
    const again = await resolveFriendAvatarUrls(client, friends.slice(0, 4), USER_ID, {
      cache, expectedOrigin: ORIGIN, now: () => nowMs + 10_000,
    });
    expect(createSignedUrls).not.toHaveBeenCalled();
    expect(again[0].avatarUrl).toContain('token=1');
  });

  it('falls back gracefully to null when batch signing fails', async () => {
    const client: AvatarSigningClientLike = {
      storage: {
        from: () => ({
          createSignedUrl: vi.fn(),
          createSignedUrls: vi.fn().mockResolvedValue({ data: null, error: { message: '503' } }),
        }),
      },
    };
    const hydrated = await resolveFriendAvatarUrls(
      client,
      [buildFriend('1', 'user-1/one.webp')],
      USER_ID,
      { expectedOrigin: ORIGIN },
    );
    expect(hydrated[0].avatarUrl).toBeNull();
  });
});
