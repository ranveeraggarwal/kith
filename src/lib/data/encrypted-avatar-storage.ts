/**
 * @fileoverview Client-side AES-256-GCM avatar encryption, private Supabase
 * Storage upload/download, and lifecycle-managed `blob:` URL caching.
 */

import {
  buildAvatarAad,
  decryptBinaryPayload,
  encryptBinaryPayload,
} from '@/lib/crypto/payload-crypto';
import { toArrayBuffer } from '@/lib/crypto/encoding';
import { AVATAR_BUCKET_ID } from '@/lib/data/avatar-storage';
import type { DecryptedFriendRecord } from '@/lib/data/encrypted-payloads';
import { assertAllowedAvatarUpload, generateId, requireOk } from '@/lib/data/repo-helpers';
import type { Friend } from '@/lib/types';

const ENCRYPTED_AVATAR_MIME = 'application/octet-stream';
const ENCRYPTED_FILENAME_PATTERN = /^[a-zA-Z0-9._-]+\.enc$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const ALLOWED_RENDER_MIMES: ReadonlySet<string> = new Set([
  'image/webp',
  'image/jpeg',
  'image/png',
]);

/** Storage path + original image MIME type tracked for a decrypted avatar URL. */
export interface EncryptedAvatarMeta {
  objectPath: string;
  mimeType: string;
}

/** Narrow Storage bucket surface required for encrypted avatar operations. */
export interface EncryptedAvatarBucketLike {
  upload(
    path: string,
    body: Blob,
    options: { contentType: string; upsert: boolean },
  ): Promise<{ error: { message: string } | null }>;
  download(path: string): Promise<{ data: Blob | null; error: { message: string } | null }>;
  remove(paths: string[]): Promise<{ data: unknown; error: { message: string } | null }>;
}

/** Narrow Supabase client surface required for encrypted avatar operations. */
export interface EncryptedAvatarClientLike {
  storage: { from(bucketId: string): EncryptedAvatarBucketLike };
}

function revokeObjectUrlSafely(url: string): void {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revocation failures in non-browser test environments.
    }
  }
}

function createObjectUrlForBlob(blob: Blob): string {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob);
  }
  return `blob:kith-test/${generateId()}`;
}

/** Validates that `objectPath` is a safe owner-scoped `{userId}/{file}.enc` path. */
export function isValidEncryptedAvatarPath(
  objectPath: string | null | undefined,
  userId: string,
): objectPath is string {
  if (
    typeof objectPath !== 'string' ||
    typeof userId !== 'string' ||
    objectPath.length === 0 ||
    userId.length === 0 ||
    CONTROL_CHAR_PATTERN.test(objectPath) ||
    objectPath.includes('%') ||
    objectPath.includes('\\') ||
    objectPath.includes('..')
  ) {
    return false;
  }
  const segments = objectPath.split('/');
  if (segments.length !== 2) {
    return false;
  }
  const [folder, fileName] = segments;
  return folder === userId && ENCRYPTED_FILENAME_PATTERN.test(fileName);
}

/** In-memory cache mapping encrypted Storage paths to decrypted `blob:` URLs. */
export class EncryptedAvatarCache {
  private readonly urlByPath = new Map<string, string>();
  private readonly metaByUrl = new Map<string, EncryptedAvatarMeta>();

  /** Returns the cached `blob:` URL for an encrypted avatar path, or `null`. */
  getUrlByPath(objectPath: string): string | null {
    return this.urlByPath.get(objectPath) ?? null;
  }

  /** Resolves a `blob:` URL back to its Storage path and original MIME type. */
  getMetaByUrl(blobUrl: string): EncryptedAvatarMeta | null {
    return this.metaByUrl.get(blobUrl) ?? null;
  }

  /** Registers a decrypted `blob:` URL and its Storage metadata. */
  set(objectPath: string, blobUrl: string, mimeType: string): void {
    const previousUrl = this.urlByPath.get(objectPath);
    if (previousUrl !== undefined && previousUrl !== blobUrl) {
      this.metaByUrl.delete(previousUrl);
      revokeObjectUrlSafely(previousUrl);
    }
    this.urlByPath.set(objectPath, blobUrl);
    this.metaByUrl.set(blobUrl, { objectPath, mimeType });
  }

  /** Invalidates and revokes the cached `blob:` URL for a single Storage path. */
  invalidate(objectPath: string): void {
    const existingUrl = this.urlByPath.get(objectPath);
    if (existingUrl !== undefined) {
      this.urlByPath.delete(objectPath);
      this.metaByUrl.delete(existingUrl);
      revokeObjectUrlSafely(existingUrl);
    }
  }

  /** Revokes and clears every cached `blob:` URL (on lock or sign-out). */
  clear(): void {
    for (const url of this.urlByPath.values()) {
      revokeObjectUrlSafely(url);
    }
    this.urlByPath.clear();
    this.metaByUrl.clear();
  }
}

/** Encrypts a resized avatar Blob with the active DEK and uploads it to private Storage. */
export async function uploadEncryptedAvatar(
  client: EncryptedAvatarClientLike,
  dek: CryptoKey,
  userId: string,
  fileBlob: Blob,
  mimeType: string,
  cache: EncryptedAvatarCache,
): Promise<string> {
  const safeMime = assertAllowedAvatarUpload(fileBlob, mimeType);
  const objectPath = `${userId}/${generateId()}.enc`;
  const rawBytes = new Uint8Array(await fileBlob.arrayBuffer());
  const encryptedBytes = await encryptBinaryPayload(
    dek,
    rawBytes,
    buildAvatarAad(userId, objectPath),
  );
  const encryptedBlob = new Blob([toArrayBuffer(encryptedBytes)], {
    type: ENCRYPTED_AVATAR_MIME,
  });
  const { error } = await client.storage.from(AVATAR_BUCKET_ID).upload(objectPath, encryptedBlob, {
    contentType: ENCRYPTED_AVATAR_MIME,
    upsert: false,
  });
  requireOk(error);

  const displayBlob = fileBlob.type === safeMime
    ? fileBlob
    : new Blob([toArrayBuffer(rawBytes)], { type: safeMime });
  const blobUrl = createObjectUrlForBlob(displayBlob);
  cache.set(objectPath, blobUrl, safeMime);
  return blobUrl;
}

/** Downloads and decrypts a single encrypted avatar blob into a cached `blob:` URL. */
export async function resolveEncryptedAvatarUrl(
  client: EncryptedAvatarClientLike,
  dek: CryptoKey,
  userId: string,
  avatarPath: string | null,
  avatarMimeType: string | null,
  cache: EncryptedAvatarCache,
): Promise<string | null> {
  if (!isValidEncryptedAvatarPath(avatarPath, userId)) {
    return null;
  }
  const cached = cache.getUrlByPath(avatarPath);
  if (cached !== null) {
    return cached;
  }
  const safeMime =
    avatarMimeType !== null && ALLOWED_RENDER_MIMES.has(avatarMimeType)
      ? avatarMimeType
      : 'image/webp';
  try {
    const { data, error } = await client.storage.from(AVATAR_BUCKET_ID).download(avatarPath);
    if (error !== null || data === null) {
      return null;
    }
    const encryptedBytes = new Uint8Array(await data.arrayBuffer());
    const decryptedBytes = await decryptBinaryPayload(
      dek,
      encryptedBytes,
      buildAvatarAad(userId, avatarPath),
    );
    const displayBlob = new Blob([toArrayBuffer(decryptedBytes)], { type: safeMime });
    const blobUrl = createObjectUrlForBlob(displayBlob);
    cache.set(avatarPath, blobUrl, safeMime);
    return blobUrl;
  } catch {
    return null;
  }
}

/** Hydrates decrypted friend records with local `blob:` URLs concurrently. */
export async function hydrateEncryptedFriendAvatars(
  client: EncryptedAvatarClientLike,
  dek: CryptoKey,
  records: readonly DecryptedFriendRecord[],
  cache: EncryptedAvatarCache,
): Promise<Friend[]> {
  if (records.length === 0) {
    return [];
  }
  const inFlightByPath = new Map<string, Promise<string | null>>();

  const hydrated = await Promise.all(
    records.map(async (record): Promise<Friend> => {
      if (record.avatarPath === null) {
        return record.friend;
      }
      let pending = inFlightByPath.get(record.avatarPath);
      if (pending === undefined) {
        pending = resolveEncryptedAvatarUrl(
          client,
          dek,
          record.friend.userId,
          record.avatarPath,
          record.avatarMimeType,
          cache,
        );
        inFlightByPath.set(record.avatarPath, pending);
      }
      const avatarUrl = await pending;
      return { ...record.friend, avatarUrl };
    }),
  );
  return hydrated;
}
