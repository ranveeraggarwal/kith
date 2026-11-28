/**
 * @fileoverview Single bidirectional Google Drive sync cycle executor:
 * ensures Drive folders, uploads dirty local avatars, merges `journal.json`,
 * downloads missing remote avatars, and cleans up orphaned Drive avatar files.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import {
  deleteDriveFileBestEffort,
  downloadDriveAvatar,
  downloadDriveJournal,
  ensureKithDriveFolders,
  findDriveJournalFileId,
  uploadDriveAvatar,
  uploadDriveJournal,
} from '@/lib/drive/drive-api';
import { mergeJournalSnapshots } from '@/lib/drive/journal-merge';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

/** Outcome returned after completing one bidirectional Drive sync cycle. */
export interface DriveSyncCycleResult {
  syncedAt: string;
  remoteDataArrived: boolean;
}

async function uploadDirtyAvatars(
  db: LocalJournalDb,
  accessToken: string,
  avatarsFolderId: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const avatars = await db.listAvatars();
  const dirtyAvatars = avatars.filter((item) => item.dirty || item.driveFileId === null);
  if (dirtyAvatars.length === 0) {
    return;
  }
  const snapshot = await db.readSnapshot();
  const uploadedByKey = new Map<string, string>();

  for (const avatar of dirtyAvatars) {
    const fileId = await uploadDriveAvatar(
      accessToken,
      avatarsFolderId,
      avatar.key,
      avatar.blob,
      avatar.mimeType,
      fetchImpl,
    );
    await db.putAvatar({ ...avatar, driveFileId: fileId, dirty: false });
    uploadedByKey.set(avatar.key, fileId);
  }

  let updatedFriendRecord = false;
  const nextFriends = snapshot.friends.map((friend) => {
    if (friend.avatarKey !== null && uploadedByKey.has(friend.avatarKey)) {
      updatedFriendRecord = true;
      return { ...friend, avatarDriveFileId: uploadedByKey.get(friend.avatarKey) ?? null };
    }
    return friend;
  });
  if (updatedFriendRecord) {
    await db.replaceSnapshot({ ...snapshot, friends: nextFriends });
  }
}

async function downloadMissingAvatars(
  db: LocalJournalDb,
  accessToken: string,
  snapshot: JournalSnapshot,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  let downloadedAny = false;
  for (const friend of snapshot.friends) {
    if (friend.avatarKey === null || friend.avatarDriveFileId === null) {
      continue;
    }
    const cached = await db.getAvatar(friend.avatarKey);
    if (cached !== null) {
      continue;
    }
    const blob = await downloadDriveAvatar(accessToken, friend.avatarDriveFileId, fetchImpl);
    if (blob !== null) {
      await db.putAvatar({
        key: friend.avatarKey,
        blob,
        mimeType: friend.avatarMimeType ?? (blob.type || 'image/webp'),
        driveFileId: friend.avatarDriveFileId,
        dirty: false,
      });
      downloadedAny = true;
    }
  }
  return downloadedAny;
}

/** Runs one complete pull-merge-push cycle against `Kith Journal/` in Google Drive. */
export async function runDriveSyncCycle(
  db: LocalJournalDb,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<DriveSyncCycleResult> {
  const meta = await db.getSyncMeta();
  const { folderId, avatarsFolderId } = await ensureKithDriveFolders(
    accessToken,
    { folderId: meta.folderId, avatarsFolderId: meta.avatarsFolderId },
    fetchImpl,
  );

  // 1. Upload any dirty local avatars so friend records carry real Drive file IDs.
  await uploadDirtyAvatars(db, accessToken, avatarsFolderId, fetchImpl);

  // 2. Read local snapshot and remote journal.json, then merge deterministically.
  const localSnapshot = await db.readSnapshot();
  const existingJournalId = await findDriveJournalFileId(
    accessToken,
    folderId,
    meta.journalFileId,
    fetchImpl,
  );

  let nextJournalFileId = existingJournalId;
  let remoteDataArrived = false;
  let orphansToDelete: string[] = [];
  let finalSnapshot: JournalSnapshot = localSnapshot;

  if (existingJournalId === null) {
    nextJournalFileId = await uploadDriveJournal(
      accessToken,
      folderId,
      null,
      localSnapshot,
      fetchImpl,
    );
  } else {
    const remoteSnapshot = await downloadDriveJournal(accessToken, existingJournalId, fetchImpl);
    const result = mergeJournalSnapshots(localSnapshot, remoteSnapshot);
    finalSnapshot = result.merged;
    orphansToDelete = result.orphanedAvatarDriveIds;
    if (result.localChanged) {
      await db.replaceSnapshot(result.merged);
      remoteDataArrived = true;
    }
    if (result.remoteChanged || meta.dirty) {
      nextJournalFileId = await uploadDriveJournal(
        accessToken,
        folderId,
        existingJournalId,
        result.merged,
        fetchImpl,
      );
    }
  }

  // 3. Download any remote avatars missing from local IndexedDB cache.
  if (await downloadMissingAvatars(db, accessToken, finalSnapshot, fetchImpl)) {
    remoteDataArrived = true;
  }

  // 4. Clean up orphaned Drive avatar files best-effort.
  for (const orphanId of orphansToDelete) {
    await deleteDriveFileBestEffort(accessToken, orphanId, fetchImpl);
  }

  const syncedAt = new Date().toISOString();
  await db.updateSyncMeta({
    folderId,
    avatarsFolderId,
    journalFileId: nextJournalFileId,
    lastSyncedAt: syncedAt,
    dirty: false,
  });

  return { syncedAt, remoteDataArrived };
}
