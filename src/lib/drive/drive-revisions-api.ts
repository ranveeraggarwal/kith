/**
 * @fileoverview Paginated Google Drive v3 Revisions API helpers for listing and
 * downloading intervening `journal.json` revisions during concurrent edits.
 */

import { openJournalEnvelope } from '@/lib/drive/drive-envelope';
import {
  DRIVE_FILES_URL,
  driveFetch,
  isDriveFileSummary,
} from '@/lib/drive/drive-http';
import type { JournalSnapshot } from '@/lib/drive/journal-types';

const MAX_REVISION_PAGES = 20;

/**
 * Lists all Drive revision IDs for `journal.json` by paginating `nextPageToken`
 * through the final page.
 */
export async function listDriveJournalRevisionIds(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string[]> {
  const allIds: string[] = [];
  let pageToken: string | null = null;

  for (let page = 0; page < MAX_REVISION_PAGES; page += 1) {
    const params = new URLSearchParams({
      fields: 'nextPageToken,revisions(id)',
      pageSize: '1000',
    });
    if (pageToken !== null) {
      params.set('pageToken', pageToken);
    }
    const response = await driveFetch(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}/revisions?${params.toString()}`,
      accessToken,
      { signal },
      fetchImpl,
    );
    if (!response.ok) {
      return allIds;
    }
    const json: unknown = await response.json().catch(() => null);
    if (typeof json !== 'object' || json === null) {
      return allIds;
    }
    if ('revisions' in json && Array.isArray(json.revisions)) {
      for (const rev of json.revisions.filter(isDriveFileSummary)) {
        allIds.push(rev.id);
      }
    }
    const nextToken =
      'nextPageToken' in json && typeof json.nextPageToken === 'string' && json.nextPageToken.length > 0
        ? json.nextPageToken
        : null;
    if (nextToken === null) {
      break;
    }
    pageToken = nextToken;
  }

  return allIds;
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
