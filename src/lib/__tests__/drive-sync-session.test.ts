/**
 * @fileoverview Unit tests for corrupted-journal recovery: readable duplicate
 * journals are merged, and only unreadable files are quarantined.
 */

import { describe, expect, it, vi } from 'vitest';

import { LocalJournalDb } from '@/lib/data/local-journal-db';
import { quarantineAllJournalFiles } from '@/lib/drive/drive-sync-session';

describe('quarantineAllJournalFiles', () => {
  it('merges a readable duplicate and quarantines only the corrupted primary', async () => {
    const db = new LocalJournalDb('test-quarantine-merge');
    const patchedIds: string[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        return new Response(
          JSON.stringify({
            files: [
              { id: 'journal-main', createdTime: '2026-11-01T00:00:00Z' },
              { id: 'journal-dup', createdTime: '2026-11-02T00:00:00Z' },
            ],
          }),
          { status: 200 },
        );
      }
      if (method === 'PATCH') {
        patchedIds.push(url.split('/').pop() ?? '');
        return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
      }
      if (url.includes('?fields=')) {
        return new Response(JSON.stringify({ id: 'x', version: '1', headRevisionId: 'r1' }), { status: 200 });
      }
      if (url.includes('/files/journal-main?alt=media')) {
        return new Response('{not json', { status: 200 });
      }
      if (url.includes('/files/journal-dup?alt=media')) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            friends: [{ id: 'f-dup', firstName: 'FromOtherDevice', lastNameOrTag: null, pinnedContext: '', avatarKey: null, avatarDriveFileId: null, avatarMimeType: null, createdAt: '2026-11-27T00:00:00Z', updatedAt: '2026-11-27T00:00:00Z' }],
            notes: [],
            tombstones: [],
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    });

    const merged = await quarantineAllJournalFiles(db, 'tok', null, mockFetch);

    expect(patchedIds).toEqual(['journal-main']);
    expect(merged).not.toBeNull();
    const snapshot = await db.readSnapshot();
    expect(snapshot.friends.map((friend) => friend.id)).toEqual(['f-dup']);
  });
});
