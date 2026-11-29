/**
 * @fileoverview Portable JSON backup export and import helpers for Kith,
 * embedding base64 avatar binaries and safely restoring deleted records.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import { assertAllowedAvatarUpload } from '@/lib/data/repo-helpers';
import { withDriveSyncLock } from '@/lib/drive/cross-tab';
import { openJournalEnvelope } from '@/lib/drive/drive-envelope';
import { nextMonotonicIso } from '@/lib/drive/journal-merge';
import type { JournalSnapshot, StoredAvatarRecord } from '@/lib/drive/journal-types';

/** Embedded avatar payload inside a portable JSON backup file. */
export interface PortableAvatarEntry {
  mimeType: string;
  base64: string;
}

/** Portable journal backup extending `JournalSnapshot` with embedded avatars. */
export interface PortableJournalBackup extends JournalSnapshot {
  avatars?: Record<string, PortableAvatarEntry>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array | null {
  if (base64.length === 0 || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
    return null;
  }
  try {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function parseEmbeddedAvatars(raw: unknown): Map<string, StoredAvatarRecord> {
  const result = new Map<string, StoredAvatarRecord>();
  if (typeof raw !== 'object' || raw === null || !('avatars' in raw)) {
    return result;
  }
  const rawAvatars = (raw as { avatars?: unknown }).avatars;
  if (typeof rawAvatars !== 'object' || rawAvatars === null || Array.isArray(rawAvatars)) {
    return result;
  }
  for (const [key, entry] of Object.entries(rawAvatars)) {
    if (
      key.length === 0 ||
      typeof entry !== 'object' ||
      entry === null ||
      !('mimeType' in entry) ||
      !('base64' in entry) ||
      typeof entry.mimeType !== 'string' ||
      typeof entry.base64 !== 'string'
    ) {
      continue;
    }
    const bytes = base64ToBytes(entry.base64);
    if (bytes === null) {
      continue;
    }
    const copy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(copy).set(bytes);
    const blob = new Blob([copy], { type: entry.mimeType });
    try {
      const safeMime = assertAllowedAvatarUpload(blob, entry.mimeType);
      result.set(key, {
        key,
        blob: blob.type === safeMime ? blob : new Blob([blob], { type: safeMime }),
        mimeType: safeMime,
        driveFileId: null,
        dirty: true,
      });
    } catch {
      // Skip invalid or oversized embedded avatar entries.
    }
  }
  return result;
}

function prepareSnapshotForRestore(
  incoming: JournalSnapshot,
  local: JournalSnapshot,
): JournalSnapshot {
  const localFriendTombstones = new Map<string, string>();
  const localNoteTombstones = new Map<string, string>();
  for (const t of local.tombstones) {
    if (t.kind === 'friend') {
      localFriendTombstones.set(t.id, t.deletedAt);
    } else {
      localNoteTombstones.set(t.id, t.deletedAt);
    }
  }

  const friends = incoming.friends.map((friend) => {
    const deletedAt = localFriendTombstones.get(friend.id);
    if (deletedAt === undefined) {
      return { ...friend, avatarDriveFileId: null };
    }
    const restoredAt = nextMonotonicIso(deletedAt);
    const updatedAt = nextMonotonicIso(
      Date.parse(friend.updatedAt) >= Date.parse(restoredAt) ? friend.updatedAt : restoredAt,
    );
    return { ...friend, avatarDriveFileId: null, restoredAt, updatedAt };
  });

  const notes = incoming.notes.map((note) => {
    const deletedAt = localNoteTombstones.get(note.id);
    if (deletedAt === undefined) {
      return note;
    }
    const updatedAt = nextMonotonicIso(
      Date.parse(note.updatedAt) >= Date.parse(deletedAt) ? note.updatedAt : deletedAt,
    );
    return { ...note, updatedAt };
  });

  return { ...incoming, friends, notes };
}

/** Exports the local journal snapshot and embedded base64 avatars as JSON. */
export async function exportPortableJournal(db: LocalJournalDb): Promise<string> {
  const snapshot = await db.readSnapshot();
  const avatarKeys = snapshot.friends
    .map((friend) => friend.avatarKey)
    .filter((key): key is string => key !== null);
  const avatarRecords = await db.getAvatarsByKeys(avatarKeys);
  const avatars: Record<string, PortableAvatarEntry> = {};

  for (const [key, record] of avatarRecords.entries()) {
    const buffer = await record.blob.arrayBuffer();
    avatars[key] = {
      mimeType: record.mimeType,
      base64: bytesToBase64(new Uint8Array(buffer)),
    };
  }

  const payload: PortableJournalBackup = {
    ...snapshot,
    ...(Object.keys(avatars).length > 0 ? { avatars } : {}),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Validates, merges, and restores a portable JSON backup (and embedded avatars)
 * inside `withDriveSyncLock`, bumping `localWriteSeq` and resetting `lastSyncedAt`.
 */
export async function importPortableJournal(
  db: LocalJournalDb,
  rawJson: string,
  onLocalImport: (activeAvatarKeys: string[]) => void = () => {},
): Promise<{ friendCount: number; noteCount: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson) as unknown;
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }
  const incoming = await openJournalEnvelope(parsed);
  const embeddedAvatars = parseEmbeddedAvatars(parsed);

  const activeAvatarKeys = await withDriveSyncLock(async () => {
    const local = await db.readSnapshot();
    const prepared = prepareSnapshotForRestore(incoming, local);
    const { result } = await db.mergeRemoteSnapshotAtomic(
      prepared,
      new Date().toISOString(),
      null,
    );
    const activeKeys = result.merged.friends
      .map((friend) => friend.avatarKey)
      .filter((key): key is string => key !== null);

    for (const key of activeKeys) {
      const avatar = embeddedAvatars.get(key);
      if (avatar !== undefined) {
        await db.putAvatar(avatar);
      }
    }

    const meta = await db.getSyncMeta();
    await db.updateSyncMeta({
      dirty: true,
      lastSyncedAt: null,
      lastSyncedLocalAt: null,
      localWriteSeq: meta.localWriteSeq + 1,
    });
    return {
      friendCount: result.merged.friends.length,
      noteCount: result.merged.notes.length,
      activeKeys,
    };
  });

  onLocalImport(activeAvatarKeys.activeKeys);
  return {
    friendCount: activeAvatarKeys.friendCount,
    noteCount: activeAvatarKeys.noteCount,
  };
}
