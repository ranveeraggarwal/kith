/**
 * @fileoverview Direct browser-to-Google-Drive REST v3 API client scoped to
 * `drive.file`, managing canonical `Kith Journal/` folders and version-aware
 * `journal.json` download/upload (with automatic resumable upload >2 MB).
 */

import {
  buildMultipartBody,
  createDriveFolder,
  DRIVE_FILES_URL,
  DRIVE_UPLOAD_URL,
  driveFetch,
  DriveNotFoundError,
  DriveUnauthorizedError,
  FOLDER_MIME,
  isDriveFileSummary,
  queryMatchingFiles,
} from '@/lib/drive/drive-http';
import { uploadJournalResumable } from '@/lib/drive/drive-media-api';
import { JournalCorruptedError, parseJournalSnapshot } from '@/lib/drive/journal-types';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

export { DriveUnauthorizedError };

const ROOT_FOLDER_NAME = 'Kith Journal';
const AVATARS_FOLDER_NAME = 'avatars';
const JOURNAL_FILE_NAME = 'journal.json';
const UPLOAD_TIMEOUT_MS = 30_000;
const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 2 * 1024 * 1024;

/** Resolved canonical Google Drive folder IDs plus any concurrent duplicates found. */
export interface DriveFolderResolution {
  folderId: string;
  avatarsFolderId: string;
  duplicateFolderIds: string[];
  duplicateAvatarsFolderIds: string[];
  createdAvatarsFolder: boolean;
}

/** Resolved canonical `journal.json` file ID plus any duplicate copies. */
export interface DriveJournalFileResolution {
  primaryFileId: string | null;
  duplicateFileIds: string[];
}

/** Downloaded `journal.json` snapshot paired with Drive version and server clock. */
export interface DownloadedDriveJournal {
  snapshot: JournalSnapshot;
  version: number | null;
  headRevisionId: string | null;
  serverDateIso: string;
}

/** Drive metadata returned after creating or updating `journal.json`. */
export interface UploadedDriveJournalResult {
  fileId: string;
  version: number | null;
  headRevisionId: string | null;
}

function parseVersionNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'string' && raw.length > 0) {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseServerDateIso(response: Response): string {
  const header = response.headers.get('Date');
  if (header !== null) {
    const parsed = Date.parse(header);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

/** Finds or creates canonical oldest `Kith Journal/` and `avatars/` folders in Drive. */
export async function ensureKithDriveFolders(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<DriveFolderResolution> {
  const rootMatches = await queryMatchingFiles(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='kithRole' and value='root' }`,
    fetchImpl,
    signal,
  );
  const folderId =
    rootMatches.length > 0
      ? rootMatches[0].id
      : await createDriveFolder(accessToken, ROOT_FOLDER_NAME, 'root', undefined, fetchImpl, signal);
  const duplicateFolderIds = rootMatches.slice(1).map((file) => file.id);

  const avatarMatches = await queryMatchingFiles(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and '${folderId}' in parents and appProperties has { key='kithRole' and value='avatars' }`,
    fetchImpl,
    signal,
  );
  const createdAvatarsFolder = avatarMatches.length === 0;
  const avatarsFolderId =
    avatarMatches.length > 0
      ? avatarMatches[0].id
      : await createDriveFolder(
          accessToken,
          AVATARS_FOLDER_NAME,
          'avatars',
          folderId,
          fetchImpl,
          signal,
        );
  const duplicateAvatarsFolderIds = avatarMatches.slice(1).map((file) => file.id);

  return {
    folderId,
    avatarsFolderId,
    duplicateFolderIds,
    duplicateAvatarsFolderIds,
    createdAvatarsFolder,
  };
}

/** Locates all non-trashed `journal.json` files across canonical and duplicate folders. */
export async function findDriveJournalFiles(
  accessToken: string,
  folderIds: readonly string[],
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<DriveJournalFileResolution> {
  const parentClause = folderIds.map((id) => `'${id}' in parents`).join(' or ');
  const matches = await queryMatchingFiles(
    accessToken,
    `trashed = false and (${parentClause}) and appProperties has { key='kithRole' and value='journal' }`,
    fetchImpl,
    signal,
  );
  if (matches.length === 0) {
    return { primaryFileId: null, duplicateFileIds: [] };
  }
  const canonicalFolderId = folderIds[0];
  const inCanonical = matches.filter((file) => file.parents?.includes(canonicalFolderId) ?? true);
  const primary = inCanonical[0] ?? matches[0];
  return {
    primaryFileId: primary.id,
    duplicateFileIds: matches.filter((file) => file.id !== primary.id).map((file) => file.id),
  };
}

/** Downloads `journal.json` metadata (`version`, `headRevisionId`) and validated JSON snapshot. */
export async function downloadDriveJournal(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<DownloadedDriveJournal> {
  const [metaRes, mediaRes] = await Promise.all([
    driveFetch(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?fields=id,version,headRevisionId,trashed`,
      accessToken,
      { signal },
      fetchImpl,
    ),
    driveFetch(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`,
      accessToken,
      { signal },
      fetchImpl,
    ),
  ]);

  if (metaRes.status === 404 || mediaRes.status === 404) {
    throw new DriveNotFoundError('Google Drive journal file was deleted or moved.');
  }
  if (!mediaRes.ok) {
    throw new Error(`Could not download journal from Google Drive (${mediaRes.status}).`);
  }

  let version: number | null = null;
  let headRevisionId: string | null = null;
  if (metaRes.ok) {
    const metaJson: unknown = await metaRes.json().catch(() => null);
    if (isDriveFileSummary(metaJson)) {
      if (metaJson.trashed === true) {
        throw new DriveNotFoundError('Google Drive journal file is in Trash.');
      }
      version = parseVersionNumber(metaJson.version);
      headRevisionId = typeof metaJson.headRevisionId === 'string' ? metaJson.headRevisionId : null;
    }
  }

  let raw: unknown;
  try {
    raw = await mediaRes.json();
  } catch {
    throw new JournalCorruptedError('Google Drive journal.json contains invalid JSON syntax.');
  }
  return {
    snapshot: parseJournalSnapshot(raw),
    version,
    headRevisionId,
    serverDateIso: parseServerDateIso(mediaRes),
  };
}

/** Creates or updates `Kith Journal/journal.json` (resumable >2 MB) and returns version metadata. */
export async function uploadDriveJournal(
  accessToken: string,
  folderId: string,
  existingFileId: string | null,
  snapshot: JournalSnapshot,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<UploadedDriveJournalResult> {
  const jsonText = JSON.stringify(snapshot);
  const encoded = new TextEncoder().encode(jsonText);
  if (encoded.byteLength > RESUMABLE_UPLOAD_THRESHOLD_BYTES) {
    return uploadJournalResumable(accessToken, folderId, existingFileId, encoded, fetchImpl, signal);
  }

  if (existingFileId !== null) {
    const response = await driveFetch(
      `${DRIVE_UPLOAD_URL}/${encodeURIComponent(existingFileId)}?uploadType=media&fields=id,version,headRevisionId`,
      accessToken,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: jsonText,
        timeoutMs: UPLOAD_TIMEOUT_MS,
        signal,
      },
      fetchImpl,
    );
    if (response.status === 404) {
      throw new DriveNotFoundError('Google Drive journal file was deleted before update.');
    }
    if (!response.ok) {
      throw new Error(`Could not update journal in Google Drive (${response.status}).`);
    }
    const json: unknown = await response.json().catch(() => null);
    return {
      fileId: isDriveFileSummary(json) ? json.id : existingFileId,
      version: isDriveFileSummary(json) ? parseVersionNumber(json.version) : null,
      headRevisionId: isDriveFileSummary(json) ? (json.headRevisionId ?? null) : null,
    };
  }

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
    `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,version,headRevisionId`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
      timeoutMs: UPLOAD_TIMEOUT_MS,
      signal,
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
  return {
    fileId: json.id,
    version: parseVersionNumber(json.version),
    headRevisionId: json.headRevisionId ?? null,
  };
}
