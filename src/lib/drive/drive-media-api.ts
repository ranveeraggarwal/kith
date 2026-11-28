/**
 * @fileoverview Google Drive REST v3 helpers for AES-256-GCM wrapped avatar
 * binaries, journal revisions, resumable uploads, `appDataFolder` cleanup,
 * and corrupted-file quarantine.
 */

import { assertAllowedAvatarUpload } from '@/lib/data/repo-helpers';
import {
  openAvatarEnvelope,
  openJournalEnvelope,
  sealAvatarEnvelope,
} from '@/lib/drive/drive-envelope';
import {
  buildMultipartBody,
  DRIVE_FILES_URL,
  DRIVE_UPLOAD_URL,
  driveFetch,
  DriveNotFoundError,
  isDriveFileSummary,
} from '@/lib/drive/drive-http';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

const UPLOAD_TIMEOUT_MS = 30_000;
const JOURNAL_FILE_NAME = 'journal.json';
const APP_DATA_PARENT = 'appDataFolder';

function parseVersionNum(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'string' && raw.length > 0) {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Uploads `journal.json` via Google Drive resumable upload protocol (for payloads >2 MB). */
export async function uploadJournalResumable(
  accessToken: string,
  folderId: string,
  existingFileId: string | null,
  jsonBytes: Uint8Array,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<{ fileId: string; version: number | null; headRevisionId: string | null }> {
  const isUpdate = existingFileId !== null;
  const initUrl = isUpdate
    ? `${DRIVE_UPLOAD_URL}/${encodeURIComponent(existingFileId)}?uploadType=resumable&fields=id,version,headRevisionId`
    : `${DRIVE_UPLOAD_URL}?uploadType=resumable&fields=id,version,headRevisionId`;
  const metadata = isUpdate
    ? {}
    : {
        name: JOURNAL_FILE_NAME,
        parents: [folderId],
        mimeType: 'application/json',
        appProperties: { kithRole: 'journal' },
      };

  const initRes = await driveFetch(
    initUrl,
    accessToken,
    {
      method: isUpdate ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/json',
        'X-Upload-Content-Length': String(jsonBytes.byteLength),
      },
      body: JSON.stringify(metadata),
      timeoutMs: UPLOAD_TIMEOUT_MS,
      signal,
    },
    fetchImpl,
  );
  if (initRes.status === 404) {
    throw new DriveNotFoundError('Google Drive journal file was deleted before upload.');
  }
  const uploadUrl = initRes.headers.get('Location');
  if (!initRes.ok || uploadUrl === null) {
    throw new Error(`Could not initiate resumable Google Drive upload (${initRes.status}).`);
  }

  const bodyBuffer = new ArrayBuffer(jsonBytes.byteLength);
  new Uint8Array(bodyBuffer).set(jsonBytes);
  const putRes = await driveFetch(
    uploadUrl,
    accessToken,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: new Blob([bodyBuffer], { type: 'application/json' }),
      timeoutMs: UPLOAD_TIMEOUT_MS,
      signal,
    },
    fetchImpl,
  );
  if (!putRes.ok) {
    throw new Error(`Could not finish resumable Google Drive upload (${putRes.status}).`);
  }
  const json: unknown = await putRes.json().catch(() => null);
  return {
    fileId: isDriveFileSummary(json) ? json.id : (existingFileId ?? ''),
    version: isDriveFileSummary(json) ? parseVersionNum(json.version) : null,
    headRevisionId: isDriveFileSummary(json) ? (json.headRevisionId ?? null) : null,
  };
}

/** Lists recent Drive revision IDs for `journal.json` (used to reconcile concurrent PATCHes). */
export async function listDriveJournalRevisionIds(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string[]> {
  const response = await driveFetch(
    `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}/revisions?fields=revisions(id)&pageSize=20`,
    accessToken,
    { signal },
    fetchImpl,
  );
  if (!response.ok) {
    return [];
  }
  const json: unknown = await response.json().catch(() => null);
  if (typeof json !== 'object' || json === null || !('revisions' in json) || !Array.isArray(json.revisions)) {
    return [];
  }
  return json.revisions.filter(isDriveFileSummary).map((rev) => rev.id);
}

/** Downloads and opens a specific Drive revision of `journal.json` for reconciliation. */
export async function downloadDriveJournalRevision(
  accessToken: string,
  fileId: string,
  revisionId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<JournalSnapshot | null> {
  const response = await driveFetch(
    `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}?alt=media`,
    accessToken,
    { signal },
    fetchImpl,
  );
  if (!response.ok) {
    return null;
  }
  try {
    return await openJournalEnvelope(await response.json());
  } catch {
    return null;
  }
}

/** Encrypts and uploads a friend avatar binary into hidden `appDataFolder`, returning its file ID. */
export async function uploadDriveAvatar(
  accessToken: string,
  fileKey: string,
  blob: Blob,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string> {
  const rawBytes = new Uint8Array(await blob.arrayBuffer());
  const sealedBytes = await sealAvatarEnvelope(rawBytes);
  const opaqueName = `${fileKey.replace(/\.[^.]+$/, '')}.bin`;
  const { body, contentType } = buildMultipartBody(
    {
      name: opaqueName,
      parents: [APP_DATA_PARENT],
      mimeType: 'application/octet-stream',
      appProperties: { kithRole: 'avatar' },
    },
    sealedBytes,
    'application/octet-stream',
  );
  const response = await driveFetch(
    `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id`,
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
    throw new Error(`Could not upload avatar to Google Drive (${response.status}).`);
  }
  const json: unknown = await response.json();
  if (!isDriveFileSummary(json)) {
    throw new Error('Google Drive did not return an avatar file ID.');
  }
  return json.id;
}

/** Downloads, decrypts, and validates a friend avatar image Blob from `appDataFolder`. */
export async function downloadDriveAvatar(
  accessToken: string,
  fileId: string,
  expectedMimeType: string | null,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<{ blob: Blob; mimeType: string } | null> {
  const response = await driveFetch(
    `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
    { signal },
    fetchImpl,
  );
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Could not download avatar from Google Drive (${response.status}).`);
  }
  const rawBlob = await response.blob();
  const encryptedBytes = new Uint8Array(await rawBlob.arrayBuffer());
  const decryptedBytes = await openAvatarEnvelope(encryptedBytes);
  const copy = new ArrayBuffer(decryptedBytes.byteLength);
  new Uint8Array(copy).set(decryptedBytes);
  const candidateMime = expectedMimeType ?? (rawBlob.type.startsWith('image/') ? rawBlob.type : 'image/webp');
  const candidateBlob = new Blob([copy], { type: candidateMime });
  const safeMime = assertAllowedAvatarUpload(candidateBlob, candidateMime);
  const safeBlob =
    candidateBlob.type === safeMime ? candidateBlob : new Blob([copy], { type: safeMime });
  return { blob: safeBlob, mimeType: safeMime };
}

/**
 * Best-effort deletes an expired orphaned avatar or merged duplicate file in
 * `appDataFolder` (Google Drive's `appDataFolder` does not support Trash).
 */
export async function deleteAppDataFileBestEffort(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await driveFetch(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`,
      accessToken,
      { method: 'DELETE', signal },
      fetchImpl,
    );
  } catch {
    // Best-effort cleanup should never fail sync.
  }
}

/** Renames a corrupted `journal.json` in `appDataFolder` and detaches `kithRole='journal'`. */
export async function quarantineCorruptedJournal(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const response = await driveFetch(
    `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`,
    accessToken,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `journal.corrupted.${stamp}.json`,
        appProperties: { kithRole: 'corrupted' },
      }),
      signal,
    },
    fetchImpl,
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`Could not quarantine corrupted journal file (${response.status}).`);
  }
}
