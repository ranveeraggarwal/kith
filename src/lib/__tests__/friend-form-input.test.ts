/**
 * @fileoverview Unit tests for `buildUpsertFriendInput` verifying create,
 * unchanged edit, explicit avatar removal, and staged avatar upload payloads.
 */

import { describe, expect, it } from 'vitest';

import { buildUpsertFriendInput } from '@/components/discard-changes-bar';
import type { FriendFormDraftState } from '@/components/discard-changes-bar';
import type { Friend } from '@/lib/types';

function createExistingFriend(overrides: Partial<Friend> = {}): Friend {
  return {
    id: 'friend-1',
    userId: 'user-1',
    firstName: 'Maya',
    lastNameOrTag: 'Design studio',
    avatarUrl: 'https://proj.supabase.co/storage/v1/object/sign/avatars/user-1/maya.webp?token=old',
    pinnedContext: 'Loves matcha',
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
    ...overrides,
  };
}

function createDraft(overrides: Partial<FriendFormDraftState> = {}): FriendFormDraftState {
  return {
    firstName: '  Maya  ',
    lastNameOrTag: '  Design studio  ',
    pinnedContext: '  Loves matcha  ',
    avatarUrl: null,
    stagedAvatar: null,
    ...overrides,
  };
}

describe('buildUpsertFriendInput', () => {
  it('includes avatarUrl when creating a new friend with or without a photo', () => {
    const withoutPhoto = buildUpsertFriendInput(createDraft({ lastNameOrTag: '   ' }), null, null);
    expect(withoutPhoto).toEqual({
      firstName: 'Maya',
      lastNameOrTag: null,
      pinnedContext: 'Loves matcha',
      avatarUrl: null,
    });
    expect('avatarUrl' in withoutPhoto).toBe(true);

    const newSignedUrl = 'https://proj.supabase.co/storage/v1/object/sign/avatars/user-1/new.webp?token=1';
    const withPhoto = buildUpsertFriendInput(
      createDraft({
        stagedAvatar: { blob: new Blob(['img'], { type: 'image/webp' }), mimeType: 'image/webp' },
      }),
      newSignedUrl,
      null,
    );
    expect(withPhoto).toEqual({
      firstName: 'Maya',
      lastNameOrTag: 'Design studio',
      pinnedContext: 'Loves matcha',
      avatarUrl: newSignedUrl,
    });
  });

  it('omits avatarUrl on edit when initialFriend.avatarUrl is null and unchanged', () => {
    const existing = createExistingFriend({ avatarUrl: null });
    const draft = createDraft({ firstName: 'Maya Lin', avatarUrl: null, stagedAvatar: null });

    const payload = buildUpsertFriendInput(draft, null, existing);
    expect(payload).toEqual({
      firstName: 'Maya Lin',
      lastNameOrTag: 'Design studio',
      pinnedContext: 'Loves matcha',
    });
    expect('avatarUrl' in payload).toBe(false);
    expect(payload.avatarUrl).toBeUndefined();
  });

  it('omits avatarUrl on edit when an existing non-null avatarUrl is unchanged', () => {
    const existing = createExistingFriend();
    const draft = createDraft({
      firstName: 'Maya Lin',
      avatarUrl: existing.avatarUrl,
      stagedAvatar: null,
    });

    const payload = buildUpsertFriendInput(draft, existing.avatarUrl, existing);
    expect(payload).toEqual({
      firstName: 'Maya Lin',
      lastNameOrTag: 'Design studio',
      pinnedContext: 'Loves matcha',
    });
    expect('avatarUrl' in payload).toBe(false);
  });

  it('sends avatarUrl: null on edit when the user explicitly removes an existing avatar', () => {
    const existing = createExistingFriend();
    const draft = createDraft({ avatarUrl: null, stagedAvatar: null });

    const payload = buildUpsertFriendInput(draft, null, existing);
    expect(payload).toEqual({
      firstName: 'Maya',
      lastNameOrTag: 'Design studio',
      pinnedContext: 'Loves matcha',
      avatarUrl: null,
    });
    expect('avatarUrl' in payload).toBe(true);
  });

  it('sends the uploaded avatarUrl on edit when a new avatar is staged or retried after upload', () => {
    const existing = createExistingFriend({ avatarUrl: null });
    const uploadedUrl = 'https://proj.supabase.co/storage/v1/object/sign/avatars/user-1/fresh.webp?token=2';

    const stagedPayload = buildUpsertFriendInput(
      createDraft({
        avatarUrl: null,
        stagedAvatar: { blob: new Blob(['img'], { type: 'image/webp' }), mimeType: 'image/webp' },
      }),
      uploadedUrl,
      existing,
    );
    expect(stagedPayload.avatarUrl).toBe(uploadedUrl);

    const retryPayload = buildUpsertFriendInput(
      createDraft({ avatarUrl: uploadedUrl, stagedAvatar: null }),
      uploadedUrl,
      existing,
    );
    expect(retryPayload.avatarUrl).toBe(uploadedUrl);
  });
});
