/**
 * @fileoverview Low-level HTTP, retry/backoff, timeout, query, folder, and
 * multipart upload primitives for Google Drive REST v3 API calls.
 */

export const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
export const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RETRY_ATTEMPTS = 3;
const MAX_BACKOFF_MS = 5_000;

/** Error thrown when Google Drive returns HTTP 401 (expired/revoked access token). */
export class DriveUnauthorizedError extends Error {
  constructor(message: string = 'Google Drive authorization expired.') {
    super(message);
    this.name = 'DriveUnauthorizedError';
  }
}

/** Error thrown when Google Drive reports `storageQuotaExceeded`. */
export class DriveQuotaExceededError extends Error {
  constructor() {
    super('Your Google Drive storage is full. Free up Drive space to resume syncing.');
    this.name = 'DriveQuotaExceededError';
  }
}

/** Error thrown when Google Drive reports `insufficientPermissions` (`drive.file` unchecked). */
export class DriveInsufficientScopeError extends Error {
  constructor() {
    super('Google Drive permission is missing. Reconnect and allow Google Drive file access.');
    this.name = 'DriveInsufficientScopeError';
  }
}

/** Error thrown when a referenced Google Drive file no longer exists (HTTP 404). */
export class DriveNotFoundError extends Error {
  constructor(message: string = 'Google Drive file was not found.') {
    super(message);
    this.name = 'DriveNotFoundError';
  }
}

/** Minimal Drive file metadata payload returned by `files.list` / `files.create`. */
export interface DriveFileSummary {
  id: string;
  name?: string;
  createdTime?: string;
  version?: string;
  headRevisionId?: string;
  parents?: string[];
  trashed?: boolean;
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

/** Parses Google Drive error JSON (`error.errors[0].reason`) if present. */
export async function parseDriveErrorReason(response: Response): Promise<string | null> {
  try {
    const json: unknown = await response.clone().json();
    if (typeof json !== 'object' || json === null || !('error' in json)) {
      return null;
    }
    const err = (json as { error?: { errors?: Array<{ reason?: unknown }> } }).error;
    const reason = err?.errors?.[0]?.reason;
    return typeof reason === 'string' ? reason : null;
  } catch {
    return null;
  }
}

function isRetryableStatus(status: number, reason: string | null): boolean {
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  return (
    status === 403 &&
    (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded' || reason === 'backendError')
  );
}

function computeBackoffMs(attempt: number, retryAfterHeader: string | null): number {
  if (retryAfterHeader !== null) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, MAX_BACKOFF_MS);
    }
  }
  const base = Math.min(400 * 2 ** attempt, MAX_BACKOFF_MS);
  return Math.floor(base * (0.7 + Math.random() * 0.3));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Sync cancelled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Sync cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (externalSignal === undefined) {
    return timeoutSignal;
  }
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  return externalSignal;
}

/** Options extending `RequestInit` with timeout controls for Google Drive requests. */
export interface DriveRequestOptions extends RequestInit {
  timeoutMs?: number;
}

/**
 * Executes an authenticated `fetch` against Google Drive with timeout,
 * bounded exponential backoff on 429/rate-limit-403/5xx, and typed errors.
 */
export async function driveFetch(
  url: string,
  accessToken: string,
  options: DriveRequestOptions = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: rawSignal, ...init } = options;
  const externalSignal = rawSignal ?? undefined;
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);

  for (let attempt = 0; attempt < MAX_RETRY_ATTEMPTS; attempt += 1) {
    const response = await fetchImpl(url, {
      ...init,
      headers,
      cache: 'no-store',
      signal: combineSignals(timeoutMs, externalSignal),
    });

    if (response.status === 401) {
      throw new DriveUnauthorizedError();
    }
    if (response.ok || response.status === 404 || response.status === 308) {
      return response;
    }

    const reason = await parseDriveErrorReason(response);
    if (response.status === 403 && reason === 'storageQuotaExceeded') {
      throw new DriveQuotaExceededError();
    }
    if (response.status === 403 && reason === 'insufficientPermissions') {
      throw new DriveInsufficientScopeError();
    }
    if (attempt < MAX_RETRY_ATTEMPTS - 1 && isRetryableStatus(response.status, reason)) {
      await sleep(computeBackoffMs(attempt, response.headers.get('Retry-After')), externalSignal);
      continue;
    }
    return response;
  }

  throw new Error('Google Drive request failed after retries.');
}

/**
 * Runs a Drive v3 `files.list` query ordered by `createdTime asc`, returning
 * up to 20 matches deterministically sorted by `(createdTime, id)`.
 */
export async function queryMatchingFiles(
  accessToken: string,
  q: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<DriveFileSummary[]> {
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name,createdTime,parents)',
    orderBy: 'createdTime asc',
    pageSize: '20',
    spaces: 'drive',
  });
  const response = await driveFetch(
    `${DRIVE_FILES_URL}?${params.toString()}`,
    accessToken,
    { signal },
    fetchImpl,
  );
  if (!response.ok) {
    throw new Error(`Google Drive query failed (${response.status}).`);
  }
  const json: unknown = await response.json();
  if (typeof json !== 'object' || json === null || !('files' in json) || !Array.isArray(json.files)) {
    return [];
  }
  return json.files
    .filter(isDriveFileSummary)
    .sort((a, b) => {
      const timeCmp = (a.createdTime ?? '').localeCompare(b.createdTime ?? '');
      return timeCmp !== 0 ? timeCmp : a.id.localeCompare(b.id);
    });
}

/** Creates a Google Drive folder tagged with `appProperties.kithRole`. */
export async function createDriveFolder(
  accessToken: string,
  name: string,
  role: 'root' | 'avatars',
  parentId?: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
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
      signal,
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

/** Returns `true` when a Drive file exists, is not trashed, and matches optional parent. */
export async function driveFileExists(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
  expectedParentId?: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const response = await driveFetch(
    `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?fields=id,trashed,parents`,
    accessToken,
    { signal },
    fetchImpl,
  );
  if (response.status === 404) {
    return false;
  }
  if (!response.ok) {
    throw new Error(`Could not check Google Drive file (${response.status}).`);
  }
  const json: unknown = await response.json();
  if (!isDriveFileSummary(json) || json.trashed === true) {
    return false;
  }
  if (expectedParentId !== undefined && Array.isArray(json.parents)) {
    return json.parents.includes(expectedParentId);
  }
  return true;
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
