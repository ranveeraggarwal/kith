/**
 * @fileoverview Google Drive REST v3 helpers for AES-256-GCM wrapped avatar
 * binaries, resumable uploads, `appDataFolder` cleanup, and corrupted-file
 * quarantine.
 */

import { assertAllowedAvatarUpload, MAX_AVATAR_UPLOAD_BYTES } from '@/lib/data/repo-helpers';
import {
  AvatarCorruptedError,
  openAvatarEnvelope,
  sealAvatarEnvelope,
} from '@/lib/drive/drive-envelope';
import {
  APP_DATA_FOLDER_ID,
  buildMultipartBody,
  DRIVE_FILES_URL,
  DRIVE_UPLOAD_URL,
  driveFetch,
  DriveNotFoundError,
  DriveUnauthorizedError,
  isDriveFileSummary,
} from '@/lib/drive/drive-http';

const UPLOAD_TIMEOUT_MS = 30_000;
const JOURNAL_FILE_NAME = 'journal.json';
const MAX_SEALED_AVATAR_DOWNLOAD_BYTES = MAX_AVATAR_UPLOAD_BYTES + 1024;

function detectImageMimeType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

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

function isValidUploadLocation(rawLocation: string | null): rawLocation is string {
  if (rawLocation === null || rawLocation.length === 0) {
    return false;
  }
  try {
    const parsed = new URL(rawLocation);
    const expectedOrigin = new URL(DRIVE_UPLOAD_URL).origin;
    return parsed.origin === expectedOrigin;
  } catch {
    return false;
  }
}

async function readResponseBytesBounded(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | null> {
  if (response.body === null) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    return buffer.byteLength <= maxBytes ? buffer : null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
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
  if (!initRes.ok || !isValidUploadLocation(uploadUrl)) {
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

/** Encrypts and uploads a friend avatar binary into hidden `appDataFolder`, returning its file ID. */
export async function uploadDriveAvatar(
  accessToken: string,
  fileKey: string,
  blob: Blob,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string> {
  const rawBytes = new Uint8Array(await blob.arrayBuffer());
  const sealedBytes = await sealAvatarEnvelope(rawBytes, fileKey);
  const opaqueName = `${fileKey.replace(/\.[^.]+$/, '')}.bin`;
  const { body, contentType } = buildMultipartBody(
    {
      name: opaqueName,
      parents: [APP_DATA_FOLDER_ID],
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

/**
 * Downloads, decrypts, and validates a friend avatar image Blob from `appDataFolder`.
 * Returns `null` when missing (404), oversized (>2 MB), or corrupted/non-image.
 */
export async function downloadDriveAvatar(
  accessToken: string,
  fileId: string,
  avatarKey: string,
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
  const encryptedBytes = await readResponseBytesBounded(response, MAX_SEALED_AVATAR_DOWNLOAD_BYTES);
  if (encryptedBytes === null) {
    return null;
  }
  let decryptedBytes: Uint8Array;
  try {
    decryptedBytes = await openAvatarEnvelope(encryptedBytes, avatarKey);
  } catch (error: unknown) {
    if (error instanceof AvatarCorruptedError) {
      return null;
    }
    throw error;
  }
  const detectedMime = detectImageMimeType(decryptedBytes);
  if (detectedMime === null) {
    return null;
  }
  const copy = new ArrayBuffer(decryptedBytes.byteLength);
  new Uint8Array(copy).set(decryptedBytes);
  const candidateBlob = new Blob([copy], { type: detectedMime });
  try {
    const safeMime = assertAllowedAvatarUpload(candidateBlob, detectedMime);
    const safeBlob =
      candidateBlob.type === safeMime ? candidateBlob : new Blob([copy], { type: safeMime });
    return { blob: safeBlob, mimeType: safeMime };
  } catch {
    return null;
  }
}

/**
 * Deletes a file in `appDataFolder`, returning `true` when Drive confirms
 * `2xx` or `404` (already deleted) and rethrowing `DriveUnauthorizedError`.
 */
export async function deleteAppDataFileConfirmed(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const response = await driveFetch(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`,
      accessToken,
      { method: 'DELETE', signal },
      fetchImpl,
    );
    return response.ok || response.status === 404;
  } catch (error: unknown) {
    if (error instanceof DriveUnauthorizedError) {
      throw error;
    }
    return false;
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
