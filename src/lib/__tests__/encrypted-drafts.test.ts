/**
 * @fileoverview Unit tests for AES-256-GCM encrypted localStorage note drafts
 * used in live Supabase E2EE mode.
 */

import { describe, expect, it } from 'vitest';

import { createInitialVault } from '@/lib/crypto/vault-crypto';
import { clearAllNoteDrafts, getDraftStorageKey, saveNoteDraft } from '@/lib/drafts';
import { loadEncryptedNoteDraft, saveEncryptedNoteDraft } from '@/lib/encrypted-drafts';

const FAST_ITERATIONS = 10_000;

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

describe('encrypted localStorage note drafts', () => {
  it('stores drafts encrypted without leaking plaintext and restores them with matching DEK and AAD', async () => {
    const storage = createMemoryStorage();
    const { dek } = await createInitialVault('user-1', 'draft encryption phrase', FAST_ITERATIONS);

    await saveEncryptedNoteDraft(
      'friend-1',
      null,
      {
        contentHtml: '<p>Super secret surprise party plan</p>',
        noteDate: '2026-11-28',
        isMeetup: false,
      },
      dek,
      'user-1',
      storage,
    );

    const raw = storage.getItem(getDraftStorageKey('friend-1', null));
    expect(raw).not.toBeNull();
    expect(raw).not.toContain('Super secret');
    expect(raw).not.toContain('2026-11-28');

    const restored = await loadEncryptedNoteDraft('friend-1', null, dek, 'user-1', storage);
    expect(restored?.contentHtml).toBe('<p>Super secret surprise party plan</p>');
    expect(restored?.noteDate).toBe('2026-11-28');
    expect(restored?.isMeetup).toBe(false);

    // Wrong user or friend AAD fails cleanly without throwing.
    expect(await loadEncryptedNoteDraft('friend-1', null, dek, 'user-2', storage)).toBeNull();
    expect(await loadEncryptedNoteDraft('friend-2', null, dek, 'user-1', storage)).toBeNull();

    // Wrong DEK fails cleanly.
    const { dek: otherDek } = await createInitialVault('user-1', 'different phrase here', FAST_ITERATIONS);
    expect(await loadEncryptedNoteDraft('friend-1', null, otherDek, 'user-1', storage)).toBeNull();
  });

  it('ignores plaintext or corrupted drafts and clears empty drafts cleanly', async () => {
    const storage = createMemoryStorage();
    const { dek } = await createInitialVault('user-1', 'draft encryption phrase', FAST_ITERATIONS);

    // Legacy plaintext draft is never accepted by encrypted loader.
    saveNoteDraft(
      'friend-1',
      'note-1',
      { contentHtml: '<p>Plaintext draft</p>', noteDate: '2026-11-28', isMeetup: true },
      storage,
    );
    expect(await loadEncryptedNoteDraft('friend-1', 'note-1', dek, 'user-1', storage)).toBeNull();

    // Saving empty HTML clears the key.
    await saveEncryptedNoteDraft(
      'friend-1',
      'note-1',
      { contentHtml: '<p><br></p>', noteDate: '2026-11-28', isMeetup: true },
      dek,
      'user-1',
      storage,
    );
    expect(storage.getItem(getDraftStorageKey('friend-1', 'note-1'))).toBeNull();

    // Bulk clear removes encrypted drafts too.
    await saveEncryptedNoteDraft(
      'friend-1',
      null,
      { contentHtml: '<p>Encrypted draft</p>', noteDate: '2026-11-28', isMeetup: true },
      dek,
      'user-1',
      storage,
    );
    clearAllNoteDrafts(storage);
    expect(await loadEncryptedNoteDraft('friend-1', null, dek, 'user-1', storage)).toBeNull();

    // Stale async commit guard prevents writing back after discard/save clear.
    await saveEncryptedNoteDraft(
      'friend-1',
      null,
      { contentHtml: '<p>Stale in-flight draft</p>', noteDate: '2026-11-28', isMeetup: true },
      dek,
      'user-1',
      storage,
      () => false,
    );
    expect(storage.getItem(getDraftStorageKey('friend-1', null))).toBeNull();
  });
});
