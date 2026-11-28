/**
 * @fileoverview Unit tests for SupabaseRepository encrypted private avatar
 * uploads, blob decryption caching, forged path rejection, non-destructive
 * profile edits, Storage cleanup, and lock/sign-out cache clearing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createEncryptedFriendRow,
  createMockSupabaseHarness,
  createTestDek,
  SUPABASE_TEST_ORIGIN,
  SUPABASE_TEST_USER_ID,
} from '@/lib/__tests__/supabase-repo-test-helpers';
import type { MockSupabaseHarness } from '@/lib/__tests__/supabase-repo-test-helpers';
import { buildAvatarAad, encryptBinaryPayload } from '@/lib/crypto/payload-crypto';
import { toArrayBuffer } from '@/lib/crypto/encoding';
import { VaultSessionManager } from '@/lib/crypto/vault-session';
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

async function seedEncryptedAvatar(
  dek: CryptoKey,
  objectPath: string,
  plainBytes: Uint8Array = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02]),
): Promise<void> {
  const encrypted = await encryptBinaryPayload(
    dek,
    plainBytes,
    buildAvatarAad(SUPABASE_TEST_USER_ID, objectPath),
  );
  activeHarness.storageApi.storedObjects.set(
    objectPath,
    new Blob([toArrayBuffer(encrypted)], { type: 'application/octet-stream' }),
  );
}

describe('SupabaseRepository encrypted private avatar lifecycle', () => {
  it('encrypts avatar bytes as octet-stream before uploading and validates inputs', async () => {
    const { repo } = await createUnlockedRepo();
    const plaintextBytes = new TextEncoder().encode('fake-webp-avatar-bytes');
    const blob = new Blob([plaintextBytes], { type: 'image/webp' });

    const blobUrl = await repo.uploadAvatar(blob, 'image/webp');
    expect(blobUrl.startsWith('blob:')).toBe(true);
    expect(activeHarness.storageApi.upload).toHaveBeenCalledTimes(1);

    const [uploadedPath, uploadedBlob, uploadOptions] = activeHarness.storageApi.upload.mock.calls[0];
    expect(String(uploadedPath)).toMatch(/^user-1\/.+\.enc$/);
    expect(uploadOptions).toEqual({ contentType: 'application/octet-stream', upsert: false });

    const uploadedBytes = new Uint8Array(await (uploadedBlob as Blob).arrayBuffer());
    expect(new TextDecoder().decode(uploadedBytes)).not.toContain('fake-webp-avatar-bytes');

    await expect(repo.uploadAvatar(blob, 'image/gif')).rejects.toThrow('WebP, JPEG, or PNG');
    const oversized = new Blob([new Uint8Array(2 * 1024 * 1024 + 1)], { type: 'image/webp' });
    await expect(repo.uploadAvatar(oversized, 'image/webp')).rejects.toThrow('2 MB');

    activeHarness.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    await expect(repo.uploadAvatar(blob, 'image/webp')).rejects.toThrow('must be signed in');
  });

  it('rejects forged or foreign avatar URLs on createFriend', async () => {
    const { repo } = await createUnlockedRepo();

    await expect(
      repo.createFriend({ firstName: 'Bad', avatarUrl: 'https://evil.com/avatar.webp' }),
    ).rejects.toThrow('Invalid avatar URL');
    await expect(
      repo.createFriend({ firstName: 'Bad', avatarUrl: 'user-2/stolen.enc' }),
    ).rejects.toThrow('Invalid avatar URL');
    await expect(
      repo.createFriend({ firstName: 'Bad', avatarUrl: 'javascript:alert(1)' }),
    ).rejects.toThrow('Invalid avatar URL');
  });

  it('downloads and decrypts encrypted avatars in listFriends and falls back to null on Storage error', async () => {
    const { repo, dek } = await createUnlockedRepo();
    await seedEncryptedAvatar(dek, 'user-1/a.enc');

    const row1 = await createEncryptedFriendRow(dek, {
      id: 'f1',
      payload: { firstName: 'Maya', avatarPath: 'user-1/a.enc', avatarMimeType: 'image/webp' },
    });
    const row2 = await createEncryptedFriendRow(dek, {
      id: 'f2',
      payload: { firstName: 'Sam', avatarPath: 'user-1/missing.enc', avatarMimeType: 'image/webp' },
    });
    const row3 = await createEncryptedFriendRow(dek, {
      id: 'f3',
      payload: { firstName: 'Priya', avatarPath: null, avatarMimeType: null },
    });
    activeHarness.queueOutcome({ data: [row1, row2, row3], error: null });

    const friends = await repo.listFriends();
    expect(friends[0].avatarUrl).toMatch(/^blob:/);
    expect(friends[1].avatarUrl).toBeNull();
    expect(friends[2].avatarUrl).toBeNull();
  });

  it('preserves encrypted avatar metadata on non-avatar updateFriend even after download failure', async () => {
    const { repo, dek } = await createUnlockedRepo();
    const existingRow = await createEncryptedFriendRow(dek, {
      id: 'friend-1',
      payload: { firstName: 'Maya', avatarPath: 'user-1/existing.enc', avatarMimeType: 'image/webp' },
    });

    // Simulate transient download failure during initial getFriendById.
    activeHarness.queueOutcome({ data: existingRow, error: null });
    const loaded = await repo.getFriendById('friend-1');
    expect(loaded?.avatarUrl).toBeNull();

    // Now seed the avatar object and edit only firstName (avatarUrl omitted).
    await seedEncryptedAvatar(dek, 'user-1/existing.enc');
    activeHarness.queueOutcome({ data: existingRow, error: null });
    const updatedRow = await createEncryptedFriendRow(dek, {
      id: 'friend-1',
      payload: { firstName: 'Maya Updated', avatarPath: 'user-1/existing.enc', avatarMimeType: 'image/webp' },
    });
    activeHarness.queueOutcome({ data: updatedRow, error: null });

    const updated = await repo.updateFriend('friend-1', { firstName: 'Maya Updated' });
    expect(activeHarness.storageApi.remove).not.toHaveBeenCalled();
    expect(updated.firstName).toBe('Maya Updated');
    expect(updated.avatarUrl).toMatch(/^blob:/);
  });

  it('removes replaced or cleared avatars on updateFriend and cleans up on deleteFriend', async () => {
    const { repo, dek } = await createUnlockedRepo();
    await seedEncryptedAvatar(dek, 'user-1/old.enc');
    const oldRow = await createEncryptedFriendRow(dek, {
      id: 'friend-1',
      payload: { avatarPath: 'user-1/old.enc', avatarMimeType: 'image/webp' },
    });

    const newBlobUrl = await repo.uploadAvatar(new Blob(['img'], { type: 'image/png' }), 'image/png');
    const uploadedNewPath = String(activeHarness.storageApi.upload.mock.calls[0][0]);
    const replacedRow = await createEncryptedFriendRow(dek, {
      id: 'friend-1',
      payload: { avatarPath: uploadedNewPath, avatarMimeType: 'image/png' },
    });

    activeHarness.queueOutcome({ data: oldRow, error: null });
    activeHarness.queueOutcome({ data: replacedRow, error: null });
    await repo.updateFriend('friend-1', { avatarUrl: newBlobUrl });
    expect(activeHarness.storageApi.remove).toHaveBeenCalledWith(['user-1/old.enc']);

    activeHarness.storageApi.remove.mockClear();
    activeHarness.queueOutcome({ data: replacedRow, error: null });
    await repo.deleteFriend('friend-1');
    expect(activeHarness.storageApi.remove).toHaveBeenCalledWith([uploadedNewPath]);
  });

  it('clears the decrypted avatar blob cache when the vault locks', async () => {
    const { repo, vaultSession, dek } = await createUnlockedRepo();
    await seedEncryptedAvatar(dek, 'user-1/cached.enc');
    const row = await createEncryptedFriendRow(dek, {
      id: 'friend-1',
      payload: { avatarPath: 'user-1/cached.enc', avatarMimeType: 'image/webp' },
    });

    activeHarness.queueOutcome({ data: row, error: null });
    await repo.getFriendById('friend-1');
    expect(activeHarness.storageApi.download).toHaveBeenCalledTimes(1);

    // Second read hits cache.
    activeHarness.queueOutcome({ data: row, error: null });
    await repo.getFriendById('friend-1');
    expect(activeHarness.storageApi.download).toHaveBeenCalledTimes(1);

    // Lock vault clears cache; re-unlocking forces fresh download.
    await vaultSession.lockVault(SUPABASE_TEST_USER_ID);
    vaultSession.setUnlockedForTesting(SUPABASE_TEST_USER_ID, dek);
    activeHarness.queueOutcome({ data: row, error: null });
    await repo.getFriendById('friend-1');
    expect(activeHarness.storageApi.download).toHaveBeenCalledTimes(2);
  });
});
