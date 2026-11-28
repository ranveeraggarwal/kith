/**
 * @fileoverview Low-level HTTP, query, folder, and multipart upload primitives
 * for Google Drive REST v3 API calls.
 */

export const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
export const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** Error thrown when Google Drive returns HTTP 401 (expired/revoked access token). */
export class DriveUnauthorizedError extends Error {
  constructor(message: string = 'Google Drive authorization expired.') {
    super(message);
    this.name = 'DriveUnauthorizedError';
  }
}

/** Minimal Drive file metadata payload returned by `fields=id`. */
export interface DriveFileSummary {
  id: string;
  name?: string;
}

/** Type guard for Drive file summary objects containing a non-empty `id`. */
export function isDriveFileSummary(value: unknown): value is DriveFileSummary {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.length > 0
  );
}

/** Executes an authenticated `fetch` against Google Drive, throwing on HTTP 401. */
export async function driveFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  const response = await fetchImpl(url, { ...init, headers, cache: 'no-store' });
  if (response.status === 401) {
    throw new DriveUnauthorizedError();
  }
  return response;
}

/** Runs a Drive v3 `files.list` query and returns the first matching file ID or `null`. */
export async function queryFirstFileId(
  accessToken: string,
  q: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name)',
    pageSize: '1',
    spaces: 'drive',
  });
  const response = await driveFetch(
    `${DRIVE_FILES_URL}?${params.toString()}`,
    accessToken,
    {},
    fetchImpl,
  );
  if (!response.ok) {
    throw new Error(`Google Drive query failed (${response.status}).`);
  }
  const json: unknown = await response.json();
  if (typeof json !== 'object' || json === null || !('files' in json) || !Array.isArray(json.files)) {
    return null;
  }
  const first = json.files[0];
  return isDriveFileSummary(first) ? first.id : null;
}

/** Creates a Google Drive folder tagged with `appProperties.kithRole`. */
export async function createDriveFolder(
  accessToken: string,
  name: string,
  role: 'root' | 'avatars',
  parentId?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: FOLDER_MIME,
    appProperties: { kithRole: role },
  };
  if (parentId !== undefined) {
    metadata.parents = [parentId];
  }
  const response = await driveFetch(
    `${DRIVE_FILES_URL}?fields=id`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    },
    fetchImpl,
  );
  if (!response.ok) {
    throw new Error(`Could not create Google Drive folder (${response.status}).`);
  }
  const json: unknown = await response.json();
  if (!isDriveFileSummary(json)) {
    throw new Error('Google Drive did not return a folder ID.');
  }
  return json.id;
}

/** Returns `true` when a Google Drive file or folder exists and is not trashed. */
export async function driveFileExists(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const response = await driveFetch(
    `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?fields=id,trashed`,
    accessToken,
    {},
    fetchImpl,
  );
  if (response.status === 404) {
    return false;
  }
  if (!response.ok) {
    throw new Error(`Could not check Google Drive file (${response.status}).`);
  }
  const json: unknown = await response.json();
  if (typeof json === 'object' && json !== null && 'trashed' in json && json.trashed === true) {
    return false;
  }
  return isDriveFileSummary(json);
}

/** Builds a `multipart/related` request body combining JSON metadata and binary content. */
export function buildMultipartBody(
  metadata: Record<string, unknown>,
  mediaBytes: Uint8Array,
  mediaMimeType: string,
): { body: Blob; contentType: string } {
  const boundary = `kith-boundary-${Date.now().toString(16)}`;
  const preamble =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mediaMimeType}\r\n\r\n`;
  const epilogue = `\r\n--${boundary}--`;
  const bytesCopy = new ArrayBuffer(mediaBytes.byteLength);
  new Uint8Array(bytesCopy).set(mediaBytes);
  return {
    body: new Blob([preamble, bytesCopy, epilogue]),
    contentType: `multipart/related; boundary=${boundary}`,
  };
}
