/**
 * @fileoverview Unit tests for deterministic commutative journal merging:
 * LWW resolution, equal-timestamp commutativity, watermark-safe tombstone
 * pruning, 30-day delayed avatar Trash, and strict schema validation.
 */

import { describe, expect, it } from 'vitest';

import { mergeJournalSnapshots } from '@/lib/drive/journal-merge';
import {
  JOURNAL_SCHEMA_VERSION,
  JournalCorruptedError,
  LOCAL_OWNER_ID,
  SchemaVersionTooNewError,
} from '@/lib/drive/journal-types';
import type { JournalSnapshot, StoredFriend } from '@/lib/drive/journal-types';
import { parseJournalSnapshot } from '@/lib/drive/journal-validator';
import type { Note } from '@/lib/types';

function makeFriend(overrides: Partial<StoredFriend> = {}): StoredFriend {
  return {
    id: 'f-1',
    firstName: 'Maya',
    lastNameOrTag: 'Design',
    pinnedContext: 'Loves matcha',
    avatarKey: null,
    avatarDriveFileId: null,
    avatarMimeType: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 'n-1',
    userId: LOCAL_OWNER_ID,
    friendId: 'f-1',
    contentHtml: '<p>Coffee chat</p>',
    contentText: 'Coffee chat',
    noteDate: '2026-11-20',
    isMeetup: true,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<JournalSnapshot> = {}): JournalSnapshot {
  return {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    friends: [],
    notes: [],
    tombstones: [],
    tombstonePrunedBefore: null,
    pendingAvatarDeletes: [],
    ...overrides,
  };
}

describe('mergeJournalSnapshots & parseJournalSnapshot', () => {
  it('combines disjoint friends and notes and breaks equal-timestamp ties commutatively', () => {
    const a = makeSnapshot({
      friends: [makeFriend({ id: 'f-tie', firstName: 'Alpha', updatedAt: '2026-11-25T10:00:00.000Z' })],
      notes: [makeNote({ id: 'n-tie', friendId: 'f-tie', contentText: 'First', updatedAt: '2026-11-25T10:00:00.000Z' })],
    });
    const b = makeSnapshot({
      friends: [makeFriend({ id: 'f-tie', firstName: 'Zeta', updatedAt: '2026-11-25T10:00:00.000Z' })],
      notes: [makeNote({ id: 'n-tie', friendId: 'f-tie', contentText: 'Second', updatedAt: '2026-11-25T10:00:00.000Z' })],
    });

    const ab = mergeJournalSnapshots(a, b, '2026-11-28T10:00:00.000Z');
    const ba = mergeJournalSnapshots(b, a, '2026-11-28T10:00:00.000Z');
    expect(ab.merged.friends[0].firstName).toBe(ba.merged.friends[0].firstName);
    expect(ab.merged.notes[0].contentText).toBe(ba.merged.notes[0].contentText);
  });

  it('queues orphaned avatars for 30-day delayed Trash and only marks >30d entries ready', () => {
    const local = makeSnapshot({
      friends: [
        makeFriend({
          id: 'f-keep',
          avatarKey: 'new.webp',
          avatarDriveFileId: 'drive-new',
          updatedAt: '2026-11-27T10:00:00.000Z',
        }),
      ],
      pendingAvatarDeletes: [{ fileId: 'drive-aged', orphanedAt: '2026-10-01T00:00:00.000Z' }],
      tombstones: [
        { id: 'f-deleted', kind: 'friend', deletedAt: '2026-11-27T12:00:00.000Z' },
        { id: 'old-tomb', kind: 'note', deletedAt: '2026-01-01T00:00:00.000Z' },
      ],
    });
    const remote = makeSnapshot({
      friends: [
        makeFriend({
          id: 'f-keep',
          avatarKey: 'old.webp',
          avatarDriveFileId: 'drive-old',
          updatedAt: '2026-11-20T10:00:00.000Z',
        }),
        makeFriend({
          id: 'f-deleted',
          avatarKey: 'gone.webp',
          avatarDriveFileId: 'drive-gone',
          updatedAt: '2026-11-26T10:00:00.000Z',
        }),
      ],
      notes: [makeNote({ id: 'n-orphan', friendId: 'f-deleted' })],
    });

    const result = mergeJournalSnapshots(local, remote, '2026-11-28T10:00:00.000Z');
    expect(result.merged.friends.map((f) => f.id)).toEqual(['f-keep']);
    expect(result.merged.notes).toEqual([]);
    expect(result.avatarDriveIdsReadyToTrash).toEqual(['drive-aged']);
    expect(result.merged.pendingAvatarDeletes?.map((p) => p.fileId).sort()).toEqual([
      'drive-gone',
      'drive-old',
    ]);
    expect(result.merged.tombstonePrunedBefore).toBe('2026-01-01T00:00:00.000Z');
  });

  it('prevents dormant devices (>90d) from resurrecting deleted friends using separate server and local clocks', () => {
    // Device clock was 2 days ahead of server clock when it last synced, and user created f-offline after last sync.
    const dormantLocal = makeSnapshot({
      friends: [
        makeFriend({ id: 'f-ex', updatedAt: '2026-06-02T00:00:00.000Z' }),
        makeFriend({ id: 'f-offline', updatedAt: '2026-06-04T00:00:00.000Z' }),
      ],
      notes: [makeNote({ id: 'n-ex', friendId: 'f-ex', updatedAt: '2026-06-02T00:00:00.000Z' })],
    });
    const prunedRemote = makeSnapshot({
      friends: [],
      notes: [],
      tombstones: [],
      tombstonePrunedBefore: '2026-08-01T00:00:00.000Z',
    });

    const result = mergeJournalSnapshots(dormantLocal, prunedRemote, {
      nowIso: '2026-11-28T10:00:00.000Z',
      lastSyncedAt: '2026-06-01T00:00:00.000Z',
      lastSyncedLocalAt: '2026-06-03T00:00:00.000Z',
    });
    expect(result.merged.friends.map((f) => f.id)).toEqual(['f-offline']);
    expect(result.merged.notes).toEqual([]);
  });

  it('rejects future schemaVersion and corrupted entries fail-closed while sanitizing note HTML', () => {
    expect(() =>
      parseJournalSnapshot({ schemaVersion: 99, friends: [], notes: [], tombstones: [] }),
    ).toThrow(SchemaVersionTooNewError);

    expect(() =>
      parseJournalSnapshot({
        schemaVersion: 1,
        friends: [{ id: '', firstName: '' }],
        notes: [],
        tombstones: [],
      }),
    ).toThrow(JournalCorruptedError);

    const parsed = parseJournalSnapshot({
      schemaVersion: 1,
      friends: [makeFriend()],
      notes: [
        makeNote({
          contentHtml: '<p onclick="evil()">Hello</p><script>alert(1)</script>',
          contentText: 'spoofed',
        }),
      ],
      tombstones: [],
    });
    expect(parsed.notes[0].contentHtml).toBe('<p>Hello</p>');
    expect(parsed.notes[0].contentText).toBe('Hello');
  });
});
