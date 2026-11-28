/**
 * @fileoverview Google Drive REST v3 helpers for avatar binaries, journal
 * revisions, Trash cleanup, and corrupted-file quarantine.
 */

import { assertAllowedAvatarUpload } from '@/lib/data/repo-helpers';
import {
  buildMultipartBody,
  DRIVE_FILES_URL,
  DRIVE_UPLOAD_URL,
  driveFetch,
  DriveNotFoundError,
  isDriveFileSummary,
} from '@/lib/drive/drive-http';
import { parseJournalSnapshot } from '@/lib/drive/journal-types';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

const UPLOAD_TIMEOUT_MS = 30_000;
const JOURNAL_FILE_NAME = 'journal.json';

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

/** Downloads a specific Drive revision of `journal.json` for concurrent-write reconciliation. */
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
    return parseJournalSnapshot(await response.json());
  } catch {
    return null;
  }
}

/** Uploads a friend avatar image into `Kith Journal/avatars/` and returns its Drive file ID. */
export async function uploadDriveAvatar(
  accessToken: string,
  avatarsFolderId: string,
  fileName: string,
  blob: Blob,
  mimeType: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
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

/** Downloads and validates a friend avatar image Blob (MIME allowlist + size cap) from Drive. */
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
  const candidateMime =
    rawBlob.type.trim().length > 0 ? rawBlob.type : (expectedMimeType ?? 'image/webp');
  const safeMime = assertAllowedAvatarUpload(rawBlob, candidateMime);
  const safeBlob = rawBlob.type === safeMime ? rawBlob : new Blob([rawBlob], { type: safeMime });
  return { blob: safeBlob, mimeType: safeMime };
}

/** Moves an orphaned or duplicate Drive file to Google Drive Trash (reversible) best-effort. */
export async function trashDriveFileBestEffort(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await driveFetch(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`,
      accessToken,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
        signal,
      },
      fetchImpl,
    );
  } catch {
    // Best-effort Drive cleanup should never fail sync.
  }
}

/** Renames a corrupted `journal.json` to preserve it and detaches `kithRole='journal'`. */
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
