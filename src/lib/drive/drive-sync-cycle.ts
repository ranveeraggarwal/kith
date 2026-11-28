/**
 * @fileoverview Single atomic bidirectional Google Drive sync cycle executor:
 * canonical folder/file deduplication, targeted avatar upload linking,
 * single-transaction merge, revision-jump recovery, and delayed Trash cleanup.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import {
  downloadDriveJournal,
  ensureKithDriveFolders,
  findDriveJournalFiles,
  uploadDriveJournal,
} from '@/lib/drive/drive-api';
import { DriveNotFoundError } from '@/lib/drive/drive-http';
import { trashDriveFileBestEffort } from '@/lib/drive/drive-media-api';
import {
  downloadMissingAvatarsBounded,
  reconcileSkippedRevisions,
  uploadAndLinkDirtyAvatars,
} from '@/lib/drive/drive-sync-helpers';

const MAX_REVISION_RECONCILE_RETRIES = 2;

/** Options controlling callbacks and cancellation during a sync cycle. */
export interface DriveSyncCycleOptions {
  signal?: AbortSignal;
  /** Invoked immediately once `journal.json` merges into IndexedDB (before avatar downloads). */
  onJournalMerged?: (activeAvatarKeys: ReadonlySet<string>) => void;
}

/** Outcome returned after completing one bidirectional Drive sync cycle. */
export interface DriveSyncCycleResult {
  syncedAt: string;
  remoteDataArrived: boolean;
  stillDirty: boolean;
  activeAvatarKeys: ReadonlySet<string>;
}

/** Runs one complete atomic pull-merge-push cycle against `Kith Journal/` in Google Drive. */
export async function runDriveSyncCycle(
  db: LocalJournalDb,
  accessToken: string,
  fetchImpl: typeof fetch,
  options: DriveSyncCycleOptions = {},
): Promise<DriveSyncCycleResult> {
  const { signal, onJournalMerged } = options;
  const initialMeta = await db.getSyncMeta();

  // 1. Always discover canonical oldest folders so concurrent setup never split-brains.
  const folders = await ensureKithDriveFolders(accessToken, fetchImpl, signal);
  await db.updateSyncMeta({ folderId: folders.folderId, avatarsFolderId: folders.avatarsFolderId });

  if (folders.createdAvatarsFolder && initialMeta.avatarsFolderId !== null) {
    await db.resetAvatarDriveLinks();
  }

  // 2. Upload referenced dirty local avatars and atomically patch friend.avatarDriveFileId.
  const linkedAvatars = await uploadAndLinkDirtyAvatars(
    db,
    accessToken,
    folders.avatarsFolderId,
    fetchImpl,
    signal,
  );

  // 3. Discover canonical journal.json (and any duplicate journal files across duplicate folders).
  const allRootIds = [folders.folderId, ...folders.duplicateFolderIds];
  const journalFiles = await findDriveJournalFiles(accessToken, allRootIds, fetchImpl, signal);

  let nextJournalFileId = journalFiles.primaryFileId;
  let remoteDataArrived = false;
  let avatarIdsReadyToTrash: string[] = [];
  // Read initial local snapshot and writeSeq in a single transaction (closes first-upload race).
  const initialRead = await db.readSnapshotWithSeq();
  let finalSnapshot = initialRead.snapshot;
  let syncWriteSeq = initialRead.writeSeq;
  let serverDateIso = new Date().toISOString();
  const syncLocalIso = new Date().toISOString();
  let mustUpload = initialMeta.dirty || linkedAvatars;

  for (const dupId of journalFiles.duplicateFileIds) {
    try {
      const dupDownloaded = await downloadDriveJournal(accessToken, dupId, fetchImpl, signal);
      const atomicDup = await db.mergeRemoteSnapshotAtomic(
        dupDownloaded.snapshot,
        dupDownloaded.serverDateIso,
        initialMeta.lastSyncedAt,
        initialMeta.lastSyncedLocalAt,
      );
      finalSnapshot = atomicDup.result.merged;
      syncWriteSeq = atomicDup.writeSeq;
      if (atomicDup.result.localChanged) {
        remoteDataArrived = true;
      }
      mustUpload = true;
    } catch {
      // Skip unreadable duplicates rather than blocking canonical sync.
    }
  }

  let fetchedVersion: number | null = null;
  let fetchedHeadRevisionId: string | null = null;

  if (nextJournalFileId !== null) {
    try {
      const remote = await downloadDriveJournal(accessToken, nextJournalFileId, fetchImpl, signal);
      serverDateIso = remote.serverDateIso;
      fetchedVersion = remote.version;
      fetchedHeadRevisionId = remote.headRevisionId;
      const atomic = await db.mergeRemoteSnapshotAtomic(
        remote.snapshot,
        serverDateIso,
        initialMeta.lastSyncedAt,
        initialMeta.lastSyncedLocalAt,
      );
      finalSnapshot = atomic.result.merged;
      syncWriteSeq = atomic.writeSeq;
      avatarIdsReadyToTrash = atomic.result.avatarDriveIdsReadyToTrash;
      if (atomic.result.localChanged) {
        remoteDataArrived = true;
      }
      if (atomic.result.remoteChanged) {
        mustUpload = true;
      }
    } catch (error: unknown) {
      if (error instanceof DriveNotFoundError) {
        nextJournalFileId = null;
        mustUpload = true;
      } else {
        throw error;
      }
    }
  } else {
    mustUpload = true;
  }

  if (mustUpload) {
    let uploadAttempt = 0;
    while (uploadAttempt <= MAX_REVISION_RECONCILE_RETRIES) {
      uploadAttempt += 1;
      try {
        const uploaded = await uploadDriveJournal(
          accessToken,
          folders.folderId,
          nextJournalFileId,
          finalSnapshot,
          fetchImpl,
          signal,
        );
        nextJournalFileId = uploaded.fileId;
        const versionJumped =
          fetchedVersion !== null &&
          uploaded.version !== null &&
          uploaded.version > fetchedVersion + 1;
        if (!versionJumped) {
          break;
        }
        const reconciled = await reconcileSkippedRevisions(
          db,
          accessToken,
          nextJournalFileId,
          fetchedHeadRevisionId,
          uploaded.headRevisionId,
          serverDateIso,
          initialMeta.lastSyncedAt,
          initialMeta.lastSyncedLocalAt,
          fetchImpl,
          signal,
        );
        fetchedVersion = uploaded.version;
        fetchedHeadRevisionId = uploaded.headRevisionId;
        if (reconciled === null || !reconciled.localChanged) {
          break;
        }
        finalSnapshot = reconciled.merged;
        syncWriteSeq = reconciled.writeSeq;
        remoteDataArrived = true;
      } catch (error: unknown) {
        if (error instanceof DriveNotFoundError && nextJournalFileId !== null) {
          nextJournalFileId = null;
          fetchedVersion = null;
          fetchedHeadRevisionId = null;
          continue;
        }
        throw error;
      }
    }
  }

  for (const dupId of [
    ...journalFiles.duplicateFileIds,
    ...folders.duplicateAvatarsFolderIds,
    ...folders.duplicateFolderIds,
  ]) {
    await trashDriveFileBestEffort(accessToken, dupId, fetchImpl, signal);
  }

  const activeAvatarKeys = new Set(
    finalSnapshot.friends
      .map((friend) => friend.avatarKey)
      .filter((key): key is string => key !== null),
  );
  await db.gcUnreferencedAvatars(activeAvatarKeys);
  if (remoteDataArrived) {
    onJournalMerged?.(activeAvatarKeys);
  }

  const knownMissing = new Set(initialMeta.missingAvatarDriveIds);
  const { downloadedAny, newlyMissingIds } = await downloadMissingAvatarsBounded(
    db,
    accessToken,
    finalSnapshot,
    knownMissing,
    fetchImpl,
    signal,
  );
  if (downloadedAny) {
    remoteDataArrived = true;
  }

  for (const trashId of avatarIdsReadyToTrash) {
    await trashDriveFileBestEffort(accessToken, trashId, fetchImpl, signal);
  }

  const syncedAt = serverDateIso;
  const nextMissingIds = Array.from(new Set([...knownMissing, ...newlyMissingIds]));
  const finalMeta = await db.clearDirtyIfSeqEquals(syncWriteSeq, {
    folderId: folders.folderId,
    avatarsFolderId: folders.avatarsFolderId,
    journalFileId: nextJournalFileId,
    lastSyncedAt: syncedAt,
    lastSyncedLocalAt: syncLocalIso,
    missingAvatarDriveIds: nextMissingIds,
  });

  return {
    syncedAt,
    remoteDataArrived,
    stillDirty: finalMeta.dirty,
    activeAvatarKeys,
  };
}
