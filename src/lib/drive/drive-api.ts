/**
 * @fileoverview Direct browser-to-Google-Drive REST v3 API client scoped to
 * `drive.file`, managing the visible `Kith Journal/` folder, `journal.json`,
 * and `avatars/` image binaries.
 */

import {
  buildMultipartBody,
  createDriveFolder,
  DRIVE_FILES_URL,
  DRIVE_UPLOAD_URL,
  driveFetch,
  driveFileExists,
  DriveUnauthorizedError,
  FOLDER_MIME,
  isDriveFileSummary,
  queryFirstFileId,
} from '@/lib/drive/drive-http';
import { parseJournalSnapshot } from '@/lib/drive/journal-types';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

export { DriveUnauthorizedError };

const ROOT_FOLDER_NAME = 'Kith Journal';
const AVATARS_FOLDER_NAME = 'avatars';
const JOURNAL_FILE_NAME = 'journal.json';

/** Resolved Google Drive IDs for `Kith Journal/` and its `avatars/` subfolder. */
export interface DriveFolderIds {
  folderId: string;
  avatarsFolderId: string;
}

/** Finds or creates `Kith Journal/` and `Kith Journal/avatars/` in the user's Drive. */
export async function ensureKithDriveFolders(
  accessToken: string,
  cached: { folderId: string | null; avatarsFolderId: string | null },
  fetchImpl: typeof fetch = fetch,
): Promise<DriveFolderIds> {
  let folderId = cached.folderId;
  if (folderId === null || !(await driveFileExists(accessToken, folderId, fetchImpl))) {
    folderId = await queryFirstFileId(
      accessToken,
      `mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='kithRole' and value='root' }`,
      fetchImpl,
    );
    if (folderId === null) {
      folderId = await createDriveFolder(accessToken, ROOT_FOLDER_NAME, 'root', undefined, fetchImpl);
    }
  }

  let avatarsFolderId = cached.avatarsFolderId;
  if (avatarsFolderId === null || !(await driveFileExists(accessToken, avatarsFolderId, fetchImpl))) {
    avatarsFolderId = await queryFirstFileId(
      accessToken,
      `mimeType = '${FOLDER_MIME}' and trashed = false and '${folderId}' in parents and appProperties has { key='kithRole' and value='avatars' }`,
      fetchImpl,
    );
    if (avatarsFolderId === null) {
      avatarsFolderId = await createDriveFolder(
        accessToken,
        AVATARS_FOLDER_NAME,
        'avatars',
        folderId,
        fetchImpl,
      );
    }
  }

  return { folderId, avatarsFolderId };
}

/** Locates `journal.json` inside `Kith Journal/`, returning its Drive file ID or `null`. */
export async function findDriveJournalFileId(
  accessToken: string,
  folderId: string,
  cachedFileId: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  if (cachedFileId !== null && (await driveFileExists(accessToken, cachedFileId, fetchImpl))) {
    return cachedFileId;
  }
  return queryFirstFileId(
    accessToken,
    `trashed = false and '${folderId}' in parents and appProperties has { key='kithRole' and value='journal' }`,
    fetchImpl,
  );
}

/** Downloads and validates `Kith Journal/journal.json` from Google Drive. */
export async function downloadDriveJournal(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<JournalSnapshot> {
  const response = await driveFetch(
    `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
    {},
    fetchImpl,
  );
  if (!response.ok) {
    throw new Error(`Could not download journal from Google Drive (${response.status}).`);
  }
  const raw: unknown = await response.json();
  return parseJournalSnapshot(raw);
}

/** Creates or updates `Kith Journal/journal.json` in Google Drive and returns its file ID. */
export async function uploadDriveJournal(
  accessToken: string,
  folderId: string,
  existingFileId: string | null,
  snapshot: JournalSnapshot,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const jsonText = JSON.stringify(snapshot, null, 2);
  if (existingFileId !== null) {
    const response = await driveFetch(
      `${DRIVE_UPLOAD_URL}/${encodeURIComponent(existingFileId)}?uploadType=media&fields=id`,
      accessToken,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: jsonText,
      },
      fetchImpl,
    );
    if (!response.ok) {
      throw new Error(`Could not update journal in Google Drive (${response.status}).`);
    }
    const json: unknown = await response.json();
    return isDriveFileSummary(json) ? json.id : existingFileId;
  }

  const encoded = new TextEncoder().encode(jsonText);
  const { body, contentType } = buildMultipartBody(
    {
      name: JOURNAL_FILE_NAME,
      parents: [folderId],
      mimeType: 'application/json',
      appProperties: { kithRole: 'journal' },
    },
    encoded,
    'application/json; charset=UTF-8',
  );
  const response = await driveFetch(
    `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
    },
    fetchImpl,
  );
  if (!response.ok) {
    throw new Error(`Could not create journal in Google Drive (${response.status}).`);
  }
  const json: unknown = await response.json();
  if (!isDriveFileSummary(json)) {
    throw new Error('Google Drive did not return a journal file ID.');
  }
  return json.id;
}

/** Uploads a friend avatar image into `Kith Journal/avatars/` and returns its Drive file ID. */
export async function uploadDriveAvatar(
  accessToken: string,
  avatarsFolderId: string,
  fileName: string,
  blob: Blob,
  mimeType: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const rawBytes = new Uint8Array(await blob.arrayBuffer());
  const { body, contentType } = buildMultipartBody(
    {
      name: fileName,
      parents: [avatarsFolderId],
      mimeType,
      appProperties: { kithRole: 'avatar' },
    },
    rawBytes,
    mimeType,
  );
  const response = await driveFetch(
    `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
    },
    fetchImpl,
  );
  if (!response.ok) {
    throw new Error(`Could not upload avatar to Google Drive (${response.status}).`);
  }
  const json: unknown = await response.json();
  if (!isDriveFileSummary(json)) {
    throw new Error('Google Drive did not return an avatar file ID.');
  }
  return json.id;
}

/** Downloads a friend avatar image Blob from Google Drive by file ID. */
export async function downloadDriveAvatar(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Blob | null> {
  const response = await driveFetch(
    `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
    {},
    fetchImpl,
  );
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Could not download avatar from Google Drive (${response.status}).`);
  }
  return response.blob();
}

/** Best-effort deletes a replaced or orphaned Drive file. */
export async function deleteDriveFileBestEffort(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    await driveFetch(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`,
      accessToken,
      { method: 'DELETE' },
      fetchImpl,
    );
  } catch {
    // Best-effort Drive cleanup should never fail sync.
  }
}
