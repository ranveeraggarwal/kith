/**
 * @fileoverview Unit tests for AES-256-GCM random-key-in-file envelope sealing
 * and opening for Google Drive `appDataFolder` journal snapshots and avatars.
 */

import { describe, expect, it } from 'vitest';

import {
  AvatarCorruptedError,
  openAvatarEnvelope,
  openJournalEnvelope,
  sealAvatarEnvelope,
  sealJournalEnvelope,
} from '@/lib/drive/drive-envelope';
import { downloadDriveAvatar } from '@/lib/drive/drive-media-api';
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

  it('rejects tampered envelopes, malformed base64url, and future versions while supporting legacy plaintext fallback', async () => {
    const sealed = await sealJournalEnvelope(SAMPLE_SNAPSHOT);
    await expect(openJournalEnvelope({ ...sealed, ct: `${sealed.ct}A` })).rejects.toThrow(
      JournalCorruptedError,
    );
    // Regression: base64url lengths mod 4 === 1 must throw JournalCorruptedError, not DOMException
    await expect(
      openJournalEnvelope({ format: 'kith-envelope', v: 1, k: 'a', iv: 'abcde', ct: 'x' }),
    ).rejects.toBeInstanceOf(JournalCorruptedError);
    await expect(openJournalEnvelope({ ...sealed, v: 99 })).rejects.toThrow(
      SchemaVersionTooNewError,
    );

    const legacyOpened = await openJournalEnvelope(SAMPLE_SNAPSHOT);
    expect(legacyOpened.friends[0].firstName).toBe('SecretFriendName');
  });

  it('wraps avatar binaries in a KTH1 AES-256-GCM envelope and detects PNG/JPEG MIME on download', async () => {
    const rawPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const sealedPng = await sealAvatarEnvelope(rawPng);

    expect(new TextDecoder().decode(sealedPng.subarray(0, 4))).toBe('KTH1');
    expect(sealedPng.length).toBeGreaterThan(rawPng.length + 4 + 32 + 12);

    const opened = await openAvatarEnvelope(sealedPng);
    expect(Array.from(opened)).toEqual(Array.from(rawPng));

    // Tampered ciphertext throws typed AvatarCorruptedError
    const tampered = new Uint8Array(sealedPng);
    tampered[tampered.length - 1] ^= 0xff;
    await expect(openAvatarEnvelope(tampered)).rejects.toBeInstanceOf(AvatarCorruptedError);

    // Legacy raw image bytes without KTH1 magic pass through unchanged
    const legacy = await openAvatarEnvelope(rawPng);
    expect(Array.from(legacy)).toEqual(Array.from(rawPng));

    // Downloading sealed PNG/JPEG preserves true MIME from magic bytes
    const rawJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const sealedJpegV2 = await sealAvatarEnvelope(rawJpeg, 'av-jpg.jpg');
    await expect(openAvatarEnvelope(sealedJpegV2, 'wrong-key.jpg')).rejects.toBeInstanceOf(
      AvatarCorruptedError,
    );
    const pngRes = await downloadDriveAvatar('tok', 'av-png', 'av-png.png', async () =>
      new Response(new Uint8Array(sealedPng), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
    expect(pngRes?.mimeType).toBe('image/png');
    const jpegRes = await downloadDriveAvatar('tok', 'av-jpg', 'av-jpg.jpg', async () =>
      new Response(new Uint8Array(sealedJpegV2), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
    expect(jpegRes?.mimeType).toBe('image/jpeg');
  });
});
