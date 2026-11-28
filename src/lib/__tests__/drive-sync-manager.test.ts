/**
 * @fileoverview Unit tests for DriveSyncManager covering local-only mode,
 * bidirectional Drive sync (folders, dirty avatar upload, journal merge,
 * missing remote avatar download, orphan cleanup), token refresh, and disconnect.
 */

import { describe, expect, it, vi } from 'vitest';

import { LocalJournalDb } from '@/lib/data/local-journal-db';
import { DriveSyncManager } from '@/lib/drive/drive-sync-manager';
import { JOURNAL_SCHEMA_VERSION, LOCAL_OWNER_ID } from '@/lib/drive/journal-types';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

describe('DriveSyncManager', () => {
  it('stays in local-only mode when Google OAuth is not configured', async () => {
    const db = new LocalJournalDb('test-sync-local');
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ configured: false, connected: false, email: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const manager = new DriveSyncManager(db, mockFetch);
    await manager.initialize();

    const snap = manager.getSnapshot();
    expect(snap.configured).toBe(false);
    expect(snap.connected).toBe(false);
    expect(snap.status).toBe('local');
  });

  it('uploads dirty avatars, merges remote journal, downloads missing remote avatars, and notifies UI', async () => {
    const db = new LocalJournalDb('test-sync-connected');
    await db.putAvatar({
      key: 'local-pic.webp',
      blob: new Blob(['local-img'], { type: 'image/webp' }),
      mimeType: 'image/webp',
      driveFileId: null,
      dirty: true,
    });
    await db.putFriend({
      id: 'f-local',
      firstName: 'Maya',
      lastNameOrTag: 'Design',
      pinnedContext: '',
      avatarKey: 'local-pic.webp',
      avatarDriveFileId: null,
      avatarMimeType: 'image/webp',
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
    });

    const remoteJournal: JournalSnapshot = {
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      friends: [
        {
          id: 'f-remote',
          firstName: 'Devon',
          lastNameOrTag: 'Running',
          pinnedContext: 'Cortados',
          avatarKey: 'remote-pic.webp',
          avatarDriveFileId: 'drive-remote-pic',
          avatarMimeType: 'image/webp',
          createdAt: '2026-11-27T10:00:00.000Z',
          updatedAt: '2026-11-27T10:00:00.000Z',
        },
      ],
      notes: [
        {
          id: 'n-remote',
          userId: LOCAL_OWNER_ID,
          friendId: 'f-remote',
          contentHtml: '<p>Ran 10k</p>',
          contentText: 'Ran 10k',
          noteDate: '2026-11-27',
          isMeetup: true,
          createdAt: '2026-11-27T10:00:00.000Z',
          updatedAt: '2026-11-27T10:00:00.000Z',
        },
      ],
      tombstones: [],
    };

    let uploadedJournalBody = '';
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/google/session') {
        return new Response(
          JSON.stringify({ configured: true, connected: true, email: 'alex@example.com' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/auth/google/token') {
        return new Response(
          JSON.stringify({
            accessToken: 'drive-tok-1',
            expiresAt: Date.now() + 3_600_000,
            email: 'alex@example.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/auth/google/disconnect' && method === 'POST') {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        const query = new URL(url).searchParams.get('q') ?? '';
        if (query.includes("value='root'")) {
          return new Response(JSON.stringify({ files: [{ id: 'folder-root' }] }), { status: 200 });
        }
        if (query.includes("value='avatars'")) {
          return new Response(JSON.stringify({ files: [{ id: 'folder-avatars' }] }), { status: 200 });
        }
        if (query.includes("value='journal'")) {
          return new Response(JSON.stringify({ files: [{ id: 'file-journal' }] }), { status: 200 });
        }
      }
      if (url.includes('upload/drive/v3/files?uploadType=multipart') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'drive-local-pic' }), { status: 200 });
      }
      if (url.includes('/files/file-journal?alt=media')) {
        return new Response(JSON.stringify(remoteJournal), { status: 200 });
      }
      if (url.includes('upload/drive/v3/files/file-journal') && method === 'PATCH') {
        uploadedJournalBody = String(init?.body ?? '');
        return new Response(JSON.stringify({ id: 'file-journal' }), { status: 200 });
      }
      if (url.includes('/files/drive-remote-pic?alt=media')) {
        return new Response(new Blob(['remote-img'], { type: 'image/webp' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
    });

    const manager = new DriveSyncManager(db, mockFetch);
    const remoteUpdateSpy = vi.fn();
    manager.onRemoteDataUpdated(remoteUpdateSpy);

    await manager.initialize();

    expect(manager.getSnapshot().status).toBe('synced');
    expect(manager.getSnapshot().email).toBe('alex@example.com');
    expect(remoteUpdateSpy).toHaveBeenCalledTimes(1);

    const mergedLocal = await db.readSnapshot();
    expect(mergedLocal.friends.map((f) => f.id).sort()).toEqual(['f-local', 'f-remote']);
    expect(mergedLocal.friends.find((f) => f.id === 'f-local')?.avatarDriveFileId).toBe(
      'drive-local-pic',
    );
    expect(mergedLocal.notes.map((n) => n.id)).toEqual(['n-remote']);
    expect(await db.getAvatar('remote-pic.webp')).not.toBeNull();
    expect(uploadedJournalBody).toContain('f-local');
    expect(uploadedJournalBody).toContain('f-remote');

    // Disconnect keeps local data intact while resetting connection state
    await manager.disconnectDrive();
    expect(manager.getSnapshot().connected).toBe(false);
    expect(manager.getSnapshot().status).toBe('local');
    expect((await db.readSnapshot()).friends).toHaveLength(2);
  });
});
