/**
 * @fileoverview Unit tests for deterministic multi-device journal merging:
 * timestamp LWW resolution, deletion tombstones, friend->note cascading,
 * avatar Drive ID preservation, orphan detection, and 90-day tombstone pruning.
 */

import { describe, expect, it } from 'vitest';

import { mergeJournalSnapshots } from '@/lib/drive/journal-merge';
import { JOURNAL_SCHEMA_VERSION, LOCAL_OWNER_ID } from '@/lib/drive/journal-types';
import type { JournalSnapshot, StoredFriend } from '@/lib/drive/journal-types';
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
    ...overrides,
  };
}

describe('mergeJournalSnapshots', () => {
  it('combines disjoint friends and notes from local and remote devices', () => {
    const local = makeSnapshot({
      friends: [makeFriend({ id: 'f-local', firstName: 'Maya' })],
      notes: [makeNote({ id: 'n-local', friendId: 'f-local' })],
    });
    const remote = makeSnapshot({
      friends: [makeFriend({ id: 'f-remote', firstName: 'Devon' })],
      notes: [makeNote({ id: 'n-remote', friendId: 'f-remote' })],
    });

    const result = mergeJournalSnapshots(local, remote, '2026-11-28T10:00:00.000Z');
    expect(result.localChanged).toBe(true);
    expect(result.remoteChanged).toBe(true);
    expect(result.merged.friends.map((f) => f.id).sort()).toEqual(['f-local', 'f-remote']);
    expect(result.merged.notes.map((n) => n.id).sort()).toEqual(['n-local', 'n-remote']);
  });

  it('picks newest updatedAt per record and preserves avatarDriveFileId on matching avatarKey', () => {
    const local = makeSnapshot({
      friends: [
        makeFriend({
          id: 'f-1',
          pinnedContext: 'Newer local context',
          avatarKey: 'pic-1.webp',
          avatarDriveFileId: null,
          updatedAt: '2026-11-25T12:00:00.000Z',
        }),
      ],
      notes: [
        makeNote({ id: 'n-1', contentText: 'Older local', updatedAt: '2026-11-24T10:00:00.000Z' }),
      ],
    });
    const remote = makeSnapshot({
      friends: [
        makeFriend({
          id: 'f-1',
          pinnedContext: 'Older remote context',
          avatarKey: 'pic-1.webp',
          avatarDriveFileId: 'drive-file-99',
          updatedAt: '2026-11-24T12:00:00.000Z',
        }),
      ],
      notes: [
        makeNote({ id: 'n-1', contentText: 'Newer remote', updatedAt: '2026-11-26T10:00:00.000Z' }),
      ],
    });

    const result = mergeJournalSnapshots(local, remote, '2026-11-28T10:00:00.000Z');
    expect(result.merged.friends[0].pinnedContext).toBe('Newer local context');
    expect(result.merged.friends[0].avatarDriveFileId).toBe('drive-file-99');
    expect(result.merged.notes[0].contentText).toBe('Newer remote');
  });

  it('propagates tombstones, cascades deleted friends to notes, flags orphaned Drive avatars, and prunes old tombstones', () => {
    const local = makeSnapshot({
      friends: [makeFriend({ id: 'f-keep', avatarKey: 'new.webp', avatarDriveFileId: 'drive-new', updatedAt: '2026-11-27T10:00:00.000Z' })],
      notes: [],
      tombstones: [
        { id: 'f-deleted', kind: 'friend', deletedAt: '2026-11-27T12:00:00.000Z' },
        { id: 'old-tomb', kind: 'note', deletedAt: '2026-01-01T00:00:00.000Z' },
      ],
    });
    const remote = makeSnapshot({
      friends: [
        makeFriend({ id: 'f-keep', avatarKey: 'old.webp', avatarDriveFileId: 'drive-old', updatedAt: '2026-11-20T10:00:00.000Z' }),
        makeFriend({ id: 'f-deleted', avatarKey: 'gone.webp', avatarDriveFileId: 'drive-gone', updatedAt: '2026-11-26T10:00:00.000Z' }),
      ],
      notes: [makeNote({ id: 'n-orphan', friendId: 'f-deleted' })],
      tombstones: [],
    });

    const result = mergeJournalSnapshots(local, remote, '2026-11-28T10:00:00.000Z');
    expect(result.merged.friends.map((f) => f.id)).toEqual(['f-keep']);
    expect(result.merged.notes).toEqual([]);
    expect(result.orphanedAvatarDriveIds.sort()).toEqual(['drive-gone', 'drive-old']);
    expect(result.merged.tombstones.map((t) => t.id)).toEqual(['f-deleted']);
  });
});
