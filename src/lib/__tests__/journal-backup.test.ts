/**
 * @fileoverview Unit tests for portable JSON backup export/import, deleted
 * friend restoration, atomic avatar GC, and monotonic cascade deletes.
 */

import { describe, expect, it, vi } from 'vitest';

import { exportPortableJournal, importPortableJournal } from '@/lib/data/journal-backup';
import { LocalJournalDb } from '@/lib/data/local-journal-db';
import { STAGED_AVATAR_GRACE_MS } from '@/lib/data/local-journal-idb';
import { LocalJournalRepository } from '@/lib/data/local-journal-repo';

describe('journal-backup & LocalJournalDb M4 invariants', () => {
  it('exports embedded base64 avatars and restores deleted friends/notes on import', async () => {
    const db = new LocalJournalDb('test-backup');
    const onMutation = vi.fn();
    const onImport = vi.fn();
    const repo = new LocalJournalRepository(db, onMutation, onImport);

    const avatarUrl = await repo.uploadAvatar(new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' }), 'image/webp');
    const friend = await repo.createFriend({
      firstName: 'Maya',
      lastNameOrTag: 'Design',
      pinnedContext: 'Matcha',
      avatarUrl,
    });
    const note = await repo.createNote({
      friendId: friend.id,
      contentHtml: '<p>Met at cafe</p>',
      noteDate: '2026-11-20',
      isMeetup: true,
    });

    const exported = await exportPortableJournal(db);
    const parsed = JSON.parse(exported) as { avatars?: Record<string, { mimeType: string; base64: string }> };
    expect(parsed.avatars).toBeDefined();
    expect(Object.keys(parsed.avatars ?? {})).toHaveLength(1);

    // Delete friend locally (creates tombstone), then restore from backup.
    await repo.deleteFriend(friend.id);
    expect(await repo.listFriends()).toHaveLength(0);

    await db.updateSyncMeta({ lastSyncedAt: '2026-11-25T00:00:00.000Z' });
    const seqBeforeImport = (await db.getSyncMeta()).localWriteSeq;

    const summary = await importPortableJournal(db, exported, onImport);
    expect(summary).toEqual({ friendCount: 1, noteCount: 1 });
    expect(onImport).toHaveBeenCalledTimes(1);

    const restoredFriends = await repo.listFriends();
    const restoredNotes = await repo.listAllNotes();
    expect(restoredFriends).toHaveLength(1);
    expect(restoredFriends[0].id).toBe(friend.id);
    expect(restoredNotes).toHaveLength(1);
    expect(restoredNotes[0].id).toBe(note.id);

    const metaAfter = await db.getSyncMeta();
    expect(metaAfter.lastSyncedAt).toBeNull();
    expect(metaAfter.dirty).toBe(true);
    expect(metaAfter.localWriteSeq).toBe(seqBeforeImport + 1);
  });

  it('spares staged dirty avatars within STAGED_AVATAR_GRACE_MS during gcUnreferencedAvatars', async () => {
    const db = new LocalJournalDb('test-gc');
    const nowMs = 1_700_000_000_000;
    await db.putAvatar({
      key: 'fresh.webp',
      blob: new Blob(['a'], { type: 'image/webp' }),
      mimeType: 'image/webp',
      driveFileId: null,
      dirty: true,
      stagedAtMs: nowMs - 60 * 60 * 1000,
    });
    await db.putAvatar({
      key: 'stale.webp',
      blob: new Blob(['b'], { type: 'image/webp' }),
      mimeType: 'image/webp',
      driveFileId: null,
      dirty: true,
      stagedAtMs: nowMs - STAGED_AVATAR_GRACE_MS - 1,
    });

    const removed = await db.gcUnreferencedAvatars(nowMs);
    expect(removed).toEqual(['stale.webp']);
    expect(await db.getAvatar('fresh.webp')).not.toBeNull();
    expect(await db.getAvatar('stale.webp')).toBeNull();
  });

  it('advances deleteFriendCascade tombstone strictly past future updatedAt', async () => {
    const db = new LocalJournalDb('test-monotonic-delete');
    const futureIso = '2099-01-01T00:00:00.000Z';
    await db.putFriend({
      id: 'f-future',
      firstName: 'Future',
      lastNameOrTag: null,
      pinnedContext: '',
      avatarKey: null,
      avatarDriveFileId: null,
      avatarMimeType: null,
      createdAt: futureIso,
      updatedAt: futureIso,
    });

    await db.deleteFriendCascade('f-future', '2026-01-01T00:00:00.000Z');
    const snapshot = await db.readSnapshot();
    expect(snapshot.tombstones).toHaveLength(1);
    expect(Date.parse(snapshot.tombstones[0].deletedAt)).toBeGreaterThan(Date.parse(futureIso));
  });
});
