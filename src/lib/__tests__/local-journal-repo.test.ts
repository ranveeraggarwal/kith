/**
 * @fileoverview Unit tests for LocalJournalRepository covering local-first
 * friend/note CRUD, field length validation, HTML sanitization, avatar blob
 * lifecycle, deletion tombstones, and sync scheduling callbacks.
 */

import { describe, expect, it, vi } from 'vitest';

import { LocalJournalDb } from '@/lib/data/local-journal-db';
import { LocalJournalRepository } from '@/lib/data/local-journal-repo';
import {
  MAX_FRIEND_NAME_LENGTH,
  MAX_FRIEND_TAG_LENGTH,
  MAX_NOTE_HTML_LENGTH,
  MAX_PINNED_CONTEXT_LENGTH,
} from '@/lib/validation';

describe('LocalJournalRepository CRUD, validation, and sync triggers', () => {
  it('performs full friend and note CRUD, enforces length limits, sanitizes HTML, and records tombstones', async () => {
    const db = new LocalJournalDb('test-repo-crud');
    const onMutate = vi.fn();
    const repo = new LocalJournalRepository(db, onMutate);

    expect(await repo.listFriends()).toEqual([]);
    expect(await repo.listAllNotes()).toEqual([]);

    // Length bounds enforced
    await expect(repo.createFriend({ firstName: 'a'.repeat(MAX_FRIEND_NAME_LENGTH + 1) })).rejects.toThrow('100 characters');
    await expect(repo.createFriend({ firstName: 'Ok', lastNameOrTag: 'b'.repeat(MAX_FRIEND_TAG_LENGTH + 1) })).rejects.toThrow('100 characters');
    await expect(repo.createFriend({ firstName: 'Ok', pinnedContext: 'c'.repeat(MAX_PINNED_CONTEXT_LENGTH + 1) })).rejects.toThrow('5,000 characters');
    expect(onMutate).not.toHaveBeenCalled();

    // Upload avatar and create friend
    const avatarUrl = await repo.uploadAvatar(new Blob(['webp'], { type: 'image/webp' }), 'image/webp');
    expect(avatarUrl).toMatch(/^blob:/);

    const maya = await repo.createFriend({
      firstName: 'Maya',
      lastNameOrTag: 'Design studio',
      pinnedContext: 'Partner: Sam',
      avatarUrl,
    });
    expect(maya.firstName).toBe('Maya');
    expect(maya.avatarUrl).toBe(avatarUrl);
    expect(onMutate).toHaveBeenCalledTimes(1);

    // Non-avatar edit preserves avatar
    const updatedMaya = await repo.updateFriend(maya.id, { pinnedContext: 'Partner: Sam · Brooklyn' });
    expect(updatedMaya.avatarUrl).toBe(avatarUrl);
    expect(updatedMaya.pinnedContext).toBe('Partner: Sam · Brooklyn');

    // Create notes, sanitize XSS, sort chronologically
    await expect(
      repo.createNote({ friendId: maya.id, contentHtml: `<p>${'n'.repeat(MAX_NOTE_HTML_LENGTH)}</p>`, noteDate: '2026-11-27', isMeetup: true }),
    ).rejects.toThrow('100,000 characters');

    const olderNote = await repo.createNote({
      friendId: maya.id,
      contentHtml: '<p>Earlier coffee</p><script>alert(1)</script>',
      noteDate: '2026-11-10',
      isMeetup: true,
    });
    expect(olderNote.contentHtml).toBe('<p>Earlier coffee</p>');

    const newerNote = await repo.createNote({
      friendId: maya.id,
      contentHtml: '<p>Gift idea</p>',
      noteDate: '2026-11-25',
      isMeetup: false,
    });

    const notes = await repo.listNotesForFriend(maya.id);
    expect(notes.map((n) => n.id)).toEqual([newerNote.id, olderNote.id]);

    // Deleting friend cascades notes and records tombstones for multi-device sync
    await repo.deleteFriend(maya.id);
    expect(await repo.getFriendById(maya.id)).toBeNull();
    expect(await repo.listAllNotes()).toEqual([]);

    const snapshot = await db.readSnapshot();
    expect(snapshot.tombstones.some((t) => t.kind === 'friend' && t.id === maya.id)).toBe(true);
    expect(snapshot.tombstones.filter((t) => t.kind === 'note')).toHaveLength(2);
    expect(await db.listAvatars()).toEqual([]);
  });
});
