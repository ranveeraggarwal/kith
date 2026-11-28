/**
 * @fileoverview Direct browser-to-Google-Drive REST v3 API client scoped to
 * `drive.appdata` (`appDataFolder`), storing `journal.json` wrapped in a
 * fresh AES-256-GCM random-key-in-file envelope (with resumable upload >2 MB).
 */

import {
  openJournalEnvelope,
  sealJournalEnvelope,
} from '@/lib/drive/drive-envelope';
import {
  buildMultipartBody,
  DRIVE_FILES_URL,
  DRIVE_UPLOAD_URL,
  driveFetch,
  DriveNotFoundError,
  DriveUnauthorizedError,
  isDriveFileSummary,
  queryMatchingFiles,
} from '@/lib/drive/drive-http';
import { uploadJournalResumable } from '@/lib/drive/drive-media-api';
import { JournalCorruptedError } from '@/lib/drive/journal-types';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

export { DriveUnauthorizedError };

/** Built-in Google Drive parent alias for the hidden app-private folder. */
export const APP_DATA_FOLDER_ID = 'appDataFolder';

const JOURNAL_FILE_NAME = 'journal.json';
const UPLOAD_TIMEOUT_MS = 30_000;
const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 2 * 1024 * 1024;

/** Resolved canonical `journal.json` file ID in `appDataFolder` plus any duplicates. */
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

/** Locates all Kith `journal.json` files inside hidden `appDataFolder`, picking the oldest. */
export async function findDriveJournalFiles(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<DriveJournalFileResolution> {
  const matches = await queryMatchingFiles(
    accessToken,
    `trashed = false and appProperties has { key='kithRole' and value='journal' }`,
    fetchImpl,
    signal,
  );
  if (matches.length === 0) {
    return { primaryFileId: null, duplicateFileIds: [] };
  }
  const primary = matches[0];
  return {
    primaryFileId: primary.id,
    duplicateFileIds: matches.slice(1).map((file) => file.id),
  };
}

/** Downloads `journal.json` from `appDataFolder`, decrypting and validating its envelope. */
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
        throw new DriveNotFoundError('Google Drive journal file is unavailable.');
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
    snapshot: await openJournalEnvelope(raw),
    version,
    headRevisionId,
    serverDateIso: parseServerDateIso(mediaRes),
  };
}

/**
 * Encrypts `snapshot` into an AES-256-GCM envelope and creates or updates
 * `journal.json` inside `appDataFolder` (resumable upload >2 MB).
 */
export async function uploadDriveJournal(
  accessToken: string,
  existingFileId: string | null,
  snapshot: JournalSnapshot,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<UploadedDriveJournalResult> {
  const envelope = await sealJournalEnvelope(snapshot);
  const jsonText = JSON.stringify(envelope);
  const encoded = new TextEncoder().encode(jsonText);
  if (encoded.byteLength > RESUMABLE_UPLOAD_THRESHOLD_BYTES) {
    return uploadJournalResumable(
      accessToken,
      APP_DATA_FOLDER_ID,
      existingFileId,
      encoded,
      fetchImpl,
      signal,
    );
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
      parents: [APP_DATA_FOLDER_ID],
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
