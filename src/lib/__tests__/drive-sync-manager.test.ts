/**
 * @fileoverview Unit tests for DriveSyncManager and runDriveSyncCycle covering
 * local-only mode, in-flight mutation survival (PR #17 repro), duplicate folder
 * & journal reconciliation, version-jump revision recovery, 401 forceRefresh,
 * account-switch protection, and disconnect/wipe.
 */

import { describe, expect, it, vi } from 'vitest';

import { LocalJournalDb } from '@/lib/data/local-journal-db';
import { runDriveSyncCycle } from '@/lib/drive/drive-sync-cycle';
import { DriveSyncManager } from '@/lib/drive/drive-sync-manager';
import { JOURNAL_SCHEMA_VERSION, LOCAL_OWNER_ID } from '@/lib/drive/journal-types';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

function makePngBlob(label: string = 'img'): Blob {
  return new Blob([label], { type: 'image/webp' });
}

describe('DriveSyncManager & runDriveSyncCycle hardening', () => {
  it('stays in local-only mode when Google OAuth is not configured', async () => {
    const db = new LocalJournalDb('test-sync-local');
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ configured: false, connected: false, email: null, sub: null }), {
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

  it('preserves local notes written DURING avatar upload AND during journal.json download (PR #17 repro)', async () => {
    const db = new LocalJournalDb('test-inflight-mutations');
    await db.putAvatar({
      key: 'a.webp',
      blob: makePngBlob('avatar-bytes'),
      mimeType: 'image/webp',
      driveFileId: null,
      dirty: true,
    });
    await db.putFriend({
      id: 'f1',
      firstName: 'Maya',
      lastNameOrTag: null,
      pinnedContext: '',
      avatarKey: 'a.webp',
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
          lastNameOrTag: null,
          pinnedContext: '',
          avatarKey: null,
          avatarDriveFileId: null,
          avatarMimeType: null,
          createdAt: '2026-11-28T09:00:00.000Z',
          updatedAt: '2026-11-28T09:00:00.000Z',
        },
      ],
      notes: [],
      tombstones: [],
    };

    let uploadedJournalPayload = '';
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        const params = new URL(url).searchParams;
        expect(params.get('spaces')).toBe('appDataFolder');
        const q = params.get('q') ?? '';
        if (q.includes("value='journal'")) {
          return new Response(
            JSON.stringify({ files: [{ id: 'file-journal', createdTime: '2026-11-01T00:00:00Z' }] }),
            { status: 200 },
          );
        }
      }
      if (url.includes('upload/drive/v3/files?uploadType=multipart') && method === 'POST') {
        // Simulate user saving note n1 WHILE avatar upload is in flight!
        await db.putNote({
          id: 'n1',
          userId: LOCAL_OWNER_ID,
          friendId: 'f1',
          contentHtml: '<p>Saved during avatar upload</p>',
          contentText: 'Saved during avatar upload',
          noteDate: '2026-11-28',
          isMeetup: true,
          createdAt: '2026-11-28T10:01:00.000Z',
          updatedAt: '2026-11-28T10:01:00.000Z',
        });
        return new Response(JSON.stringify({ id: 'drive-avatar-1' }), { status: 200 });
      }
      if (url.includes('/files/file-journal?fields=')) {
        return new Response(JSON.stringify({ id: 'file-journal', version: '2', headRevisionId: 'rev-2' }), { status: 200 });
      }
      if (url.includes('/files/file-journal?alt=media')) {
        // Simulate user saving note n2 WHILE journal.json download is in flight!
        await db.putNote({
          id: 'n2',
          userId: LOCAL_OWNER_ID,
          friendId: 'f1',
          contentHtml: '<p>Saved during journal download</p>',
          contentText: 'Saved during journal download',
          noteDate: '2026-11-28',
          isMeetup: true,
          createdAt: '2026-11-28T10:02:00.000Z',
          updatedAt: '2026-11-28T10:02:00.000Z',
        });
        return new Response(JSON.stringify(remoteJournal), { status: 200 });
      }
      if (url.includes('upload/drive/v3/files/file-journal') && method === 'PATCH') {
        uploadedJournalPayload = String(init?.body ?? '');
        return new Response(JSON.stringify({ id: 'file-journal', version: '3', headRevisionId: 'rev-3' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
    });

    await runDriveSyncCycle(db, 'tok', mockFetch);
    const snap = await db.readSnapshot();
    expect(snap.friends.map((f) => f.id).sort()).toEqual(['f-remote', 'f1']);
    expect(snap.friends.find((f) => f.id === 'f1')?.avatarDriveFileId).toBe('drive-avatar-1');
    expect(snap.notes.map((n) => n.id).sort()).toEqual(['n1', 'n2']);
    // Uploaded payload must be an AES-256-GCM envelope with zero plaintext friend/note text!
    expect(uploadedJournalPayload).toContain('"format":"kith-envelope"');
    expect(uploadedJournalPayload).not.toContain('Maya');
    expect(uploadedJournalPayload).not.toContain('Saved during');
  });

  it('merges duplicate journals in appDataFolder, reconciles concurrent PATCH version jumps, and deletes duplicates', async () => {
    const db = new LocalJournalDb('test-dedup-and-revisions');
    await db.putFriend({
      id: 'f-local',
      firstName: 'Local',
      lastNameOrTag: null,
      pinnedContext: '',
      avatarKey: null,
      avatarDriveFileId: null,
      avatarMimeType: null,
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
    });

    const deletedIds: string[] = [];
    let patchCount = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        const q = new URL(url).searchParams.get('q') ?? '';
        if (q.includes("value='journal'")) {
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
      }
      if (url.includes('/files/journal-dup?fields=')) {
        return new Response(JSON.stringify({ id: 'journal-dup', version: '1', headRevisionId: 'r1' }), { status: 200 });
      }
      if (url.includes('/files/journal-dup?alt=media')) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            friends: [{ id: 'f-from-dup', firstName: 'FromDup', lastNameOrTag: null, pinnedContext: '', avatarKey: null, avatarDriveFileId: null, avatarMimeType: null, createdAt: '2026-11-27T00:00:00Z', updatedAt: '2026-11-27T00:00:00Z' }],
            notes: [],
            tombstones: [],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/files/journal-main?fields=')) {
        return new Response(JSON.stringify({ id: 'journal-main', version: '5', headRevisionId: 'rev-5' }), { status: 200 });
      }
      if (url.includes('/files/journal-main?alt=media')) {
        return new Response(JSON.stringify({ schemaVersion: 1, friends: [], notes: [], tombstones: [] }), { status: 200 });
      }
      if (url.includes('upload/drive/v3/files/journal-main') && method === 'PATCH') {
        patchCount += 1;
        if (patchCount === 1) {
          return new Response(JSON.stringify({ id: 'journal-main', version: '7', headRevisionId: 'rev-7' }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: 'journal-main', version: '8', headRevisionId: 'rev-8' }), { status: 200 });
      }
      if (url.includes('/files/journal-main/revisions?')) {
        return new Response(JSON.stringify({ revisions: [{ id: 'rev-5' }, { id: 'rev-6' }, { id: 'rev-7' }] }), { status: 200 });
      }
      if (url.includes('/files/journal-main/revisions/rev-6?alt=media')) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            friends: [{ id: 'f-from-rev6', firstName: 'ConcurrentDevice', lastNameOrTag: null, pinnedContext: '', avatarKey: null, avatarDriveFileId: null, avatarMimeType: null, createdAt: '2026-11-28T09:00:00Z', updatedAt: '2026-11-28T09:00:00Z' }],
            notes: [],
            tombstones: [],
          }),
          { status: 200 },
        );
      }
      if (method === 'DELETE' && url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
        const id = url.split('/').pop() ?? '';
        deletedIds.push(id);
        return new Response('', { status: 204 });
      }
      return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
    });

    await runDriveSyncCycle(db, 'tok', mockFetch);
    const snap = await db.readSnapshot();
    expect(snap.friends.map((f) => f.id).sort()).toEqual(['f-from-dup', 'f-from-rev6', 'f-local']);
    expect(patchCount).toBe(2);
    expect(deletedIds).toEqual(['journal-dup']);
  });

  it('pauses on account switch to avoid cross-account leak and supports disconnect with wipeLocal', async () => {
    const db = new LocalJournalDb('test-account-switch');
    await db.updateSyncMeta({ lastAccountSub: 'sub-account-A', lastAccountEmail: 'a@example.com' });
    await db.putFriend({
      id: 'f-a',
      firstName: 'PrivateFriend',
      lastNameOrTag: null,
      pinnedContext: '',
      avatarKey: null,
      avatarDriveFileId: null,
      avatarMimeType: null,
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
    });

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/auth/google/session') {
        return new Response(
          JSON.stringify({ configured: true, connected: true, email: 'b@example.com', sub: 'sub-account-B' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/auth/google/disconnect') {
        return new Response(JSON.stringify({ ok: true, revoked: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    });

    const manager = new DriveSyncManager(db, mockFetch);
    await manager.initialize();

    expect(manager.getSnapshot().status).toBe('account-conflict');
    expect(manager.getSnapshot().accountConflict?.previousEmail).toBe('a@example.com');
    expect(manager.getSnapshot().accountConflict?.newEmail).toBe('b@example.com');

    await manager.disconnectDrive({ wipeLocal: true });
    expect(manager.getSnapshot().connected).toBe(false);
    expect((await db.readSnapshot()).friends).toHaveLength(0);
  });

  it('skips extra downloads and re-PATCH when Drive version jumps by +2 with adjacent headRevisionId', async () => {
    const db = new LocalJournalDb('test-adjacent-revisions');
    await db.putFriend({
      id: 'f-1',
      firstName: 'Maya',
      lastNameOrTag: null,
      pinnedContext: '',
      avatarKey: null,
      avatarDriveFileId: null,
      avatarMimeType: null,
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
    });

    let patchCount = 0;
    let revDownloadCount = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        const q = new URL(url).searchParams.get('q') ?? '';
        if (q.includes("value='journal'")) {
          return new Response(JSON.stringify({ files: [{ id: 'j1', createdTime: '2026-11-01T00:00:00Z' }] }), { status: 200 });
        }
      }
      if (url.includes('/files/j1?fields=')) {
        return new Response(JSON.stringify({ id: 'j1', version: '5', headRevisionId: 'rev-5' }), { status: 200 });
      }
      if (url.includes('/files/j1?alt=media')) {
        return new Response(JSON.stringify({ schemaVersion: 1, friends: [], notes: [], tombstones: [] }), { status: 200 });
      }
      if (url.includes('upload/drive/v3/files/j1') && method === 'PATCH') {
        patchCount += 1;
        return new Response(JSON.stringify({ id: 'j1', version: '7', headRevisionId: 'rev-6' }), { status: 200 });
      }
      if (url.includes('/files/j1/revisions?')) {
        return new Response(JSON.stringify({ revisions: [{ id: 'rev-5' }, { id: 'rev-6' }] }), { status: 200 });
      }
      if (url.includes('/files/j1/revisions/')) {
        revDownloadCount += 1;
      }
      return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
    });

    await runDriveSyncCycle(db, 'tok', mockFetch);
    expect(patchCount).toBe(1);
    expect(revDownloadCount).toBe(0);
  });

  it('never permanently deletes a duplicate journal.json that failed to read or merge', async () => {
    const db = new LocalJournalDb('test-preserve-unmerged-dup');
    const deletedIds: string[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        return new Response(
          JSON.stringify({
            files: [
              { id: 'journal-main', createdTime: '2026-11-01T00:00:00Z' },
              { id: 'journal-dup-unreadable', createdTime: '2026-11-02T00:00:00Z' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/files/journal-dup-unreadable?fields=')) {
        return new Response(JSON.stringify({ id: 'journal-dup-unreadable', version: '1' }), { status: 200 });
      }
      if (url.includes('/files/journal-dup-unreadable?alt=media')) {
        return new Response('{corrupted json', { status: 200 });
      }
      if (url.includes('/files/journal-main?fields=')) {
        return new Response(JSON.stringify({ id: 'journal-main', version: '1' }), { status: 200 });
      }
      if (url.includes('/files/journal-main?alt=media')) {
        return new Response(JSON.stringify({ schemaVersion: 1, friends: [], notes: [], tombstones: [] }), { status: 200 });
      }
      if (method === 'DELETE' && url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
        deletedIds.push(url.split('/').pop() ?? '');
        return new Response('', { status: 204 });
      }
      return new Response(JSON.stringify({ id: 'journal-main', version: '2' }), { status: 200 });
    });

    await runDriveSyncCycle(db, 'tok', mockFetch);
    expect(deletedIds).toEqual([]);
  });

  it('marks an undecryptable remote avatar as missing so subsequent syncs stop re-downloading it', async () => {
    const db = new LocalJournalDb('test-corrupted-avatar-missing');
    let avatarFetchCount = 0;
    const corruptedKth1 = new Uint8Array(4 + 32 + 12 + 20);
    corruptedKth1.set([0x4b, 0x54, 0x48, 0x31], 0); // "KTH1" magic with invalid ciphertext

    const remoteSnapshot: JournalSnapshot = {
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      friends: [
        {
          id: 'f-bad-avatar',
          firstName: 'Sam',
          lastNameOrTag: null,
          pinnedContext: '',
          avatarKey: 'bad.webp',
          avatarDriveFileId: 'drive-bad-avatar',
          avatarMimeType: 'image/webp',
          createdAt: '2026-11-28T10:00:00.000Z',
          updatedAt: '2026-11-28T10:00:00.000Z',
        },
      ],
      notes: [],
      tombstones: [],
    };

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        return new Response(
          JSON.stringify({ files: [{ id: 'j-avatar', createdTime: '2026-11-01T00:00:00Z' }] }),
          { status: 200 },
        );
      }
      if (url.includes('/files/j-avatar?fields=')) {
        return new Response(JSON.stringify({ id: 'j-avatar', version: '1' }), { status: 200 });
      }
      if (url.includes('/files/j-avatar?alt=media')) {
        return new Response(JSON.stringify(remoteSnapshot), { status: 200 });
      }
      if (url.includes('/files/drive-bad-avatar?alt=media')) {
        avatarFetchCount += 1;
        return new Response(corruptedKth1, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }
      return new Response(JSON.stringify({ id: 'j-avatar', version: '1' }), { status: 200 });
    });

    await runDriveSyncCycle(db, 'tok', mockFetch);
    await runDriveSyncCycle(db, 'tok', mockFetch);
    expect(avatarFetchCount).toBe(1);
    expect((await db.getSyncMeta()).missingAvatarDriveIds).toContain('drive-bad-avatar');
  });
});
