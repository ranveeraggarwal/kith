/**
 * @fileoverview Avatar upload/download batching and skipped-revision
 * reconciliation helpers used by `runDriveSyncCycle`.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import {
  downloadDriveAvatar,
  downloadDriveJournalRevision,
  listDriveJournalRevisionIds,
  uploadDriveAvatar,
} from '@/lib/drive/drive-media-api';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

const AVATAR_DOWNLOAD_CONCURRENCY = 4;

/** Uploads referenced dirty local avatars and atomically links each friend's Drive ID. */
export async function uploadAndLinkDirtyAvatars(
  db: LocalJournalDb,
  accessToken: string,
  avatarsFolderId: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<boolean> {
  const [snapshot, avatars] = await Promise.all([db.readSnapshot(), db.listAvatars()]);
  const referencedKeys = new Set(
    snapshot.friends.map((friend) => friend.avatarKey).filter((key): key is string => key !== null),
  );
  const avatarByKey = new Map(avatars.map((item) => [item.key, item]));

  // Reconcile any friends whose avatar was already uploaded in an earlier partial run.
  const backfillMap = new Map<string, string>();
  for (const friend of snapshot.friends) {
    if (friend.avatarKey !== null && friend.avatarDriveFileId === null) {
      const cached = avatarByKey.get(friend.avatarKey);
      if (cached !== undefined && cached.driveFileId !== null && !cached.dirty) {
        backfillMap.set(friend.avatarKey, cached.driveFileId);
      }
    }
  }
  let linkedAny = await db.patchFriendAvatarDriveIds(backfillMap);

  const dirtyAvatars = avatars.filter(
    (item) => referencedKeys.has(item.key) && (item.dirty || item.driveFileId === null),
  );
  for (const avatar of dirtyAvatars) {
    const fileId = await uploadDriveAvatar(
      accessToken,
      avatarsFolderId,
      avatar.key,
      avatar.blob,
      avatar.mimeType,
      fetchImpl,
      signal,
    );
    await db.putAvatar({ ...avatar, driveFileId: fileId, dirty: false });
    const patched = await db.patchFriendAvatarDriveIds(new Map([[avatar.key, fileId]]));
    if (patched) {
      linkedAny = true;
    }
  }
  return linkedAny;
}

/** Downloads missing remote avatars in bounded parallel batches, skipping known 404 IDs. */
export async function downloadMissingAvatarsBounded(
  db: LocalJournalDb,
  accessToken: string,
  snapshot: JournalSnapshot,
  knownMissingIds: ReadonlySet<string>,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<{ downloadedAny: boolean; newlyMissingIds: string[] }> {
  const candidates = snapshot.friends.filter(
    (friend) =>
      friend.avatarKey !== null &&
      friend.avatarDriveFileId !== null &&
      !knownMissingIds.has(friend.avatarDriveFileId),
  );
  if (candidates.length === 0) {
    return { downloadedAny: false, newlyMissingIds: [] };
  }

  const cachedMap = await db.getAvatarsByKeys(
    candidates.map((friend) => friend.avatarKey).filter((key): key is string => key !== null),
  );
  const toDownload = candidates.filter(
    (friend) => friend.avatarKey !== null && !cachedMap.has(friend.avatarKey),
  );

  let downloadedAny = false;
  const newlyMissingIds: string[] = [];
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < toDownload.length) {
      const friend = toDownload[cursor];
      cursor += 1;
      if (friend.avatarKey === null || friend.avatarDriveFileId === null) {
        continue;
      }
      try {
        const downloaded = await downloadDriveAvatar(
          accessToken,
          friend.avatarDriveFileId,
          friend.avatarMimeType,
          fetchImpl,
          signal,
        );
        if (downloaded === null) {
          newlyMissingIds.push(friend.avatarDriveFileId);
        } else {
          await db.putAvatar({
            key: friend.avatarKey,
            blob: downloaded.blob,
            mimeType: downloaded.mimeType,
            driveFileId: friend.avatarDriveFileId,
            dirty: false,
          });
          downloadedAny = true;
        }
      } catch (error: unknown) {
        if (signal?.aborted) {
          throw error;
        }
      }
    }
  };

  const workerCount = Math.min(AVATAR_DOWNLOAD_CONCURRENCY, toDownload.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return { downloadedAny, newlyMissingIds };
}

/** Downloads and merges intervening Drive revisions when a concurrent PATCH bumped `version`. */
export async function reconcileSkippedRevisions(
  db: LocalJournalDb,
  accessToken: string,
  fileId: string,
  previousHeadRevisionId: string | null,
  newHeadRevisionId: string | null,
  serverDateIso: string,
  lastSyncedAt: string | null,
  lastSyncedLocalAt: string | null,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<{ merged: JournalSnapshot; writeSeq: number; localChanged: boolean } | null> {
  const revisionIds = await listDriveJournalRevisionIds(accessToken, fileId, fetchImpl, signal);
  if (revisionIds.length < 2) {
    return null;
  }
  const startIdx = previousHeadRevisionId !== null ? revisionIds.indexOf(previousHeadRevisionId) : -1;
  const endIdx = newHeadRevisionId !== null ? revisionIds.indexOf(newHeadRevisionId) : revisionIds.length - 1;
  if (startIdx >= 0 && endIdx >= 0 && endIdx <= startIdx + 1) {
    // No intervening content revision exists (Drive incremented `version` for internal metadata only).
    return null;
  }
  const skippedIds =
    startIdx >= 0 && endIdx > startIdx + 1
      ? revisionIds.slice(startIdx + 1, endIdx)
      : revisionIds.slice(-3, -1);
  if (skippedIds.length === 0) {
    return null;
  }

  let mergedSnapshot: JournalSnapshot | null = null;
  let latestWriteSeq = (await db.getSyncMeta()).localWriteSeq;
  let anyLocalChange = false;

  for (const revId of skippedIds) {
    const revSnapshot = await downloadDriveJournalRevision(accessToken, fileId, revId, fetchImpl, signal);
    if (revSnapshot !== null) {
      const atomic = await db.mergeRemoteSnapshotAtomic(
        revSnapshot,
        serverDateIso,
        lastSyncedAt,
        lastSyncedLocalAt,
      );
      mergedSnapshot = atomic.result.merged;
      latestWriteSeq = atomic.writeSeq;
      if (atomic.result.localChanged) {
        anyLocalChange = true;
      }
    }
  }
  return mergedSnapshot !== null
    ? { merged: mergedSnapshot, writeSeq: latestWriteSeq, localChanged: anyLocalChange }
    : null;
}
