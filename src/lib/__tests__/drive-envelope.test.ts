/**
 * @fileoverview Unit tests for AES-256-GCM random-key-in-file envelope sealing
 * and opening for Google Drive `appDataFolder` journal snapshots and avatars.
 */

import { describe, expect, it } from 'vitest';

import {
  openAvatarEnvelope,
  openJournalEnvelope,
  sealAvatarEnvelope,
  sealJournalEnvelope,
} from '@/lib/drive/drive-envelope';
import {
  JOURNAL_SCHEMA_VERSION,
  JournalCorruptedError,
  LOCAL_OWNER_ID,
  SchemaVersionTooNewError,
} from '@/lib/drive/journal-types';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

const SAMPLE_SNAPSHOT: JournalSnapshot = {
  schemaVersion: JOURNAL_SCHEMA_VERSION,
  friends: [
    {
      id: 'f-1',
      firstName: 'SecretFriendName',
      lastNameOrTag: 'Running club',
      pinnedContext: 'Very private personal context',
      avatarKey: null,
      avatarDriveFileId: null,
      avatarMimeType: null,
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
    },
  ],
  notes: [
    {
      id: 'n-1',
      userId: LOCAL_OWNER_ID,
      friendId: 'f-1',
      contentHtml: '<p>Confidential coffee catch-up note</p>',
      contentText: 'Confidential coffee catch-up note',
      noteDate: '2026-11-28',
      isMeetup: true,
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
    },
  ],
  tombstones: [],
  tombstonePrunedBefore: null,
  pendingAvatarDeletes: [],
};

describe('drive-envelope AES-256-GCM sealing', () => {
  it('wraps JournalSnapshot in an opaque envelope with fresh keys per write and round-trips losslessly', async () => {
    const first = await sealJournalEnvelope(SAMPLE_SNAPSHOT);
    const second = await sealJournalEnvelope(SAMPLE_SNAPSHOT);

    expect(first.format).toBe('kith-envelope');
    expect(first.v).toBe(1);
    expect(first.k).not.toBe(second.k);
    expect(first.iv).not.toBe(second.iv);
    expect(first.ct).not.toBe(second.ct);

    const serialized = JSON.stringify(first);
    expect(serialized).not.toContain('SecretFriendName');
    expect(serialized).not.toContain('Confidential coffee');
    expect(serialized).not.toContain('Very private personal context');

    const opened = await openJournalEnvelope(first);
    expect(opened).toEqual(SAMPLE_SNAPSHOT);
  });

  it('rejects tampered envelopes and future envelope versions while supporting legacy plaintext fallback', async () => {
    const sealed = await sealJournalEnvelope(SAMPLE_SNAPSHOT);
    await expect(openJournalEnvelope({ ...sealed, ct: `${sealed.ct}A` })).rejects.toThrow(
      JournalCorruptedError,
    );
    await expect(openJournalEnvelope({ ...sealed, v: 99 })).rejects.toThrow(
      SchemaVersionTooNewError,
    );

    const legacyOpened = await openJournalEnvelope(SAMPLE_SNAPSHOT);
    expect(legacyOpened.friends[0].firstName).toBe('SecretFriendName');
  });

  it('wraps avatar binaries in a KTH1 AES-256-GCM envelope and passes legacy raw bytes through', async () => {
    const rawImage = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]);
    const sealed = await sealAvatarEnvelope(rawImage);

    expect(new TextDecoder().decode(sealed.subarray(0, 4))).toBe('KTH1');
    expect(sealed.length).toBeGreaterThan(rawImage.length + 4 + 32 + 12);

    const opened = await openAvatarEnvelope(sealed);
    expect(Array.from(opened)).toEqual(Array.from(rawImage));

    // Tampered ciphertext fails AES-GCM authentication
    const tampered = new Uint8Array(sealed);
    tampered[tampered.length - 1] ^= 0xff;
    await expect(openAvatarEnvelope(tampered)).rejects.toThrow();

    // Legacy raw image bytes without KTH1 magic pass through unchanged
    const legacy = await openAvatarEnvelope(rawImage);
    expect(Array.from(legacy)).toEqual(Array.from(rawImage));
  });
});
