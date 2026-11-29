/**
 * @fileoverview Single atomic bidirectional Google Drive (`appDataFolder`)
 * sync cycle executor: seamless migration from legacy visible folders,
 * AES-GCM wrapped avatar/journal sync, primary-first duplicate reconciliation,
 * revision-jump recovery, and confirmed 30-day delayed cleanup.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import {
  downloadDriveJournal,
  findDriveJournalFiles,
  uploadDriveJournal,
} from '@/lib/drive/drive-api';
import { APP_DATA_FOLDER_ID, DriveNotFoundError } from '@/lib/drive/drive-http';
import { deleteAppDataFileConfirmed } from '@/lib/drive/drive-media-api';
import {
  downloadMissingAvatarsBounded,
  reconcileSkippedRevisions,
  uploadAndLinkDirtyAvatars,
} from '@/lib/drive/drive-sync-helpers';
import { AVATAR_DELETE_GRACE_MS } from '@/lib/drive/journal-merge-helpers';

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

/** Runs one complete atomic pull-merge-push cycle against Google Drive's hidden `appDataFolder`. */
export async function runDriveSyncCycle(
  db: LocalJournalDb,
  accessToken: string,
  fetchImpl: typeof fetch,
  options: DriveSyncCycleOptions = {},
): Promise<DriveSyncCycleResult> {
  const { signal, onJournalMerged } = options;
  const initialMeta = await db.getSyncMeta();

  // 1. Discover canonical journal.json (and any concurrent duplicates) inside appDataFolder first.
  //    Running this before local migration/avatar uploads ensures an expired or legacy drive.file
  //    token fails fast (401/403) without mutating IndexedDB.
  const journalFiles = await findDriveJournalFiles(accessToken, fetchImpl, signal);

  // Seamless migration: if previously synced to a visible Drive folder, re-upload avatars into appDataFolder.
  const migratedFromVisibleFolder =
    initialMeta.folderId !== null && initialMeta.folderId !== APP_DATA_FOLDER_ID;
  if (migratedFromVisibleFolder) {
    await db.resetAvatarDriveLinks();
    await db.updateSyncMeta({
      folderId: APP_DATA_FOLDER_ID,
      avatarsFolderId: APP_DATA_FOLDER_ID,
      journalFileId: null,
      dirty: true,
    });
  }

  // 2. Upload referenced dirty local avatars (AES-GCM wrapped) and atomically link Drive IDs.
  const linkedAvatars = await uploadAndLinkDirtyAvatars(db, accessToken, fetchImpl, signal);

  let nextJournalFileId = journalFiles.primaryFileId;
  let remoteDataArrived = false;
  let avatarIdsReadyToDelete: string[] = [];
  const initialRead = await db.readSnapshotWithSeq();
  let finalSnapshot = initialRead.snapshot;
  let syncWriteSeq = initialRead.writeSeq;
  let serverDateIso = new Date().toISOString();
  const syncLocalIso = new Date().toISOString();
  let mustUpload = initialMeta.dirty || linkedAvatars || migratedFromVisibleFolder;
  let fetchedVersion: number | null = null;
  let fetchedHeadRevisionId: string | null = null;

  // 3. Merge primaryFileId BEFORE duplicateFileIds so the canonical file anchors state first.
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
      avatarIdsReadyToDelete = atomic.result.avatarDriveIdsReadyToTrash;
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

  const mergedDuplicateFileIds: string[] = [];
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
      if (atomicDup.result.avatarDriveIdsReadyToTrash.length > 0) {
        avatarIdsReadyToDelete = Array.from(
          new Set([...avatarIdsReadyToDelete, ...atomicDup.result.avatarDriveIdsReadyToTrash]),
        );
      }
      if (atomicDup.result.localChanged) {
        remoteDataArrived = true;
      }
      mustUpload = true;
      mergedDuplicateFileIds.push(dupId);
    } catch {
      // Preserve unreadable/failed duplicates untouched so no edits are permanently lost.
    }
  }

  let hasUnuploadedReconciledChanges = false;
  if (mustUpload) {
    let uploadAttempt = 0;
    while (uploadAttempt <= MAX_REVISION_RECONCILE_RETRIES) {
      uploadAttempt += 1;
      try {
        const uploaded = await uploadDriveJournal(
          accessToken,
          nextJournalFileId,
          finalSnapshot,
          fetchImpl,
          signal,
        );
        hasUnuploadedReconciledChanges = false;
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
        hasUnuploadedReconciledChanges = true;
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

  for (const dupId of mergedDuplicateFileIds) {
    await deleteAppDataFileConfirmed(accessToken, dupId, fetchImpl, signal);
  }

  const activeAvatarKeys = new Set(
    finalSnapshot.friends
      .map((friend) => friend.avatarKey)
      .filter((key): key is string => key !== null),
  );
  await db.gcUnreferencedAvatars();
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

  // Delete orphaned avatars past the 30-day grace window in appDataFolder.
  const failedAvatarDeletes: string[] = [];
  for (const deleteId of avatarIdsReadyToDelete) {
    const confirmed = await deleteAppDataFileConfirmed(accessToken, deleteId, fetchImpl, signal);
    if (!confirmed) {
      failedAvatarDeletes.push(deleteId);
    }
  }
  const retryOrphanedAt = new Date(
    Date.parse(serverDateIso) - AVATAR_DELETE_GRACE_MS,
  ).toISOString();
  const retainedPendingDeletes = [
    ...(finalSnapshot.pendingAvatarDeletes ?? []),
    // Already past grace: backdate so the next sync retries instead of waiting another 30 days.
    ...failedAvatarDeletes.map((fileId) => ({ fileId, orphanedAt: retryOrphanedAt })),
  ];

  const syncedAt = serverDateIso;
  const nextMissingIds = Array.from(new Set([...knownMissing, ...newlyMissingIds]));
  const metaPatch = {
    folderId: APP_DATA_FOLDER_ID,
    avatarsFolderId: APP_DATA_FOLDER_ID,
    journalFileId: nextJournalFileId,
    lastSyncedAt: syncedAt,
    lastSyncedLocalAt: syncLocalIso,
    missingAvatarDriveIds: nextMissingIds,
    pendingAvatarDeletes: retainedPendingDeletes,
  };
  const finalMeta = hasUnuploadedReconciledChanges
    ? await db.updateSyncMeta({ ...metaPatch, dirty: true })
    : await db.clearDirtyIfSeqEquals(syncWriteSeq, metaPatch);

  return {
    syncedAt,
    remoteDataArrived,
    stillDirty: finalMeta.dirty,
    activeAvatarKeys,
  };
}
