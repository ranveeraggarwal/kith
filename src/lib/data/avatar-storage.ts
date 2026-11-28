/**
 * @fileoverview Private Supabase avatar Storage path normalization, short-lived
 * signed URL caching, and batched signed URL resolution for Kith friends.
 */

import { getSupabaseCredentials } from '@/lib/supabase/config';
import type { Friend } from '@/lib/types';

/** Supabase Storage bucket ID storing private friend avatar images. */
export const AVATAR_BUCKET_ID = 'avatars';
/** Signed URL lifetime in seconds (1 hour). */
export const AVATAR_SIGNED_URL_TTL_SECONDS = 3600;
/** Refresh margin in milliseconds (5 minutes before expiry). */
export const AVATAR_SIGNED_URL_REFRESH_MARGIN_MS = 300_000;

const AVATAR_SIGNED_PREFIX = '/storage/v1/object/sign/avatars/';
const AVATAR_PUBLIC_PREFIX = '/storage/v1/object/public/avatars/';
const AVATAR_FILENAME_PATTERN = /^[a-zA-Z0-9._-]+$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const ENCODED_TRAVERSAL_PATTERN = /%(?:2e|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/i;

/** Cached signed URL entry stored with its absolute expiration timestamp. */
export interface CachedSignedUrlEntry {
  signedUrl: string;
  expiresAtMs: number;
}

/** Narrow Storage bucket surface required for avatar signing helpers. */
export interface AvatarStorageBucketLike {
  createSignedUrl(path: string, expiresIn: number): Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
  createSignedUrls(paths: string[], expiresIn: number): Promise<{
    data: Array<{ error: string | null; path: string | null; signedUrl: string | null }> | null;
    error: { message: string } | null;
  }>;
}

/** Narrow Supabase client surface required for avatar signing helpers. */
export interface AvatarSigningClientLike {
  storage: { from(bucketId: string): AvatarStorageBucketLike };
}

/** Options controlling signed URL resolution, caching, and origin checks. */
export interface ResolveAvatarOptions {
  cache?: AvatarSignedUrlCache;
  expectedOrigin?: string;
  ttlSeconds?: number;
  now?: () => number;
}

/** Per-repository in-memory cache for short-lived private avatar signed URLs. */
export class AvatarSignedUrlCache {
  private readonly entries = new Map<string, CachedSignedUrlEntry>();
  private readonly refreshMarginMs: number;

  constructor(refreshMarginMs: number = AVATAR_SIGNED_URL_REFRESH_MARGIN_MS) {
    this.refreshMarginMs = refreshMarginMs;
  }

  /** Returns a cached signed URL if outside the refresh window, else `null`. */
  get(objectPath: string, nowMs: number = Date.now()): string | null {
    const entry = this.entries.get(objectPath);
    if (entry === undefined) {
      return null;
    }
    if (entry.expiresAtMs - nowMs <= this.refreshMarginMs) {
      this.entries.delete(objectPath);
      return null;
    }
    return entry.signedUrl;
  }

  /** Stores a signed URL for `objectPath` with the given TTL in seconds. */
  set(objectPath: string, signedUrl: string, ttlSeconds: number = AVATAR_SIGNED_URL_TTL_SECONDS, nowMs: number = Date.now()): void {
    this.entries.set(objectPath, { signedUrl, expiresAtMs: nowMs + ttlSeconds * 1000 });
  }

  /** Removes a single object path from the signed URL cache. */
  invalidate(objectPath: string): void {
    this.entries.delete(objectPath);
  }

  /** Clears all cached signed URLs (for example on sign-out). */
  clear(): void {
    this.entries.clear();
  }
}

/** Returns the configured Supabase project origin, or `undefined` if unavailable. */
export function getConfiguredSupabaseOrigin(): string | undefined {
  const credentials = getSupabaseCredentials();
  if (credentials === null) {
    return undefined;
  }
  try {
    return new URL(credentials.url).origin;
  } catch {
    return undefined;
  }
}

function validateCanonicalSegments(candidate: string, userId: string): string | null {
  if (candidate.length === 0 || candidate.includes('%') || candidate.includes('\\') || candidate.includes('..') || CONTROL_CHAR_PATTERN.test(candidate)) {
    return null;
  }
  const segments = candidate.split('/');
  if (segments.length !== 2) {
    return null;
  }
  const [folder, fileName] = segments;
  if (folder !== userId || fileName.length === 0 || fileName === '.' || fileName === '..' || fileName.includes('..') || !AVATAR_FILENAME_PATTERN.test(fileName)) {
    return null;
  }
  return `${folder}/${fileName}`;
}

function extractPathFromUrl(rawUrl: string, userId: string, expectedOrigin?: string): string | null {
  const pathBeforeQuery = rawUrl.split(/[?#]/, 1)[0] ?? '';
  if (pathBeforeQuery.includes('\\') || pathBeforeQuery.includes('..') || ENCODED_TRAVERSAL_PATTERN.test(pathBeforeQuery) || pathBeforeQuery.split('/').some((seg) => seg === '.' || seg === '..')) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (expectedOrigin !== undefined) {
      const expected = new URL(expectedOrigin);
      if ((expected.protocol !== 'http:' && expected.protocol !== 'https:') || parsed.origin !== expected.origin) {
        return null;
      }
    }
    let remainder: string | null = null;
    if (parsed.pathname.startsWith(AVATAR_SIGNED_PREFIX)) {
      remainder = parsed.pathname.slice(AVATAR_SIGNED_PREFIX.length);
    } else if (parsed.pathname.startsWith(AVATAR_PUBLIC_PREFIX)) {
      remainder = parsed.pathname.slice(AVATAR_PUBLIC_PREFIX.length);
    }
    if (remainder === null || ENCODED_TRAVERSAL_PATTERN.test(remainder)) {
      return null;
    }
    return validateCanonicalSegments(decodeURIComponent(remainder), userId);
  } catch {
    return null;
  }
}

/** Normalizes a canonical path, signed URL, or legacy public URL into `{userId}/{file}`. */
export function normalizeAvatarPathForStorage(value: string | null | undefined, userId: string, expectedOrigin?: string): string | null {
  if (
    typeof value !== 'string' || typeof userId !== 'string' || value.trim().length === 0 || userId.length === 0 ||
    CONTROL_CHAR_PATTERN.test(value) || CONTROL_CHAR_PATTERN.test(userId) ||
    userId.includes('/') || userId.includes('\\') || userId.includes('..')
  ) {
    return null;
  }
  if (value.includes(':')) {
    return extractPathFromUrl(value, userId, expectedOrigin);
  }
  if (value.includes('?') || value.includes('#') || value !== value.trim()) {
    return null;
  }
  return validateCanonicalSegments(value, userId);
}

/** Resolves a single avatar path or legacy URL into a signed URL, or `null` on failure. */
export async function resolveSignedAvatarUrl(
  client: AvatarSigningClientLike, avatarValue: string | null | undefined,
  userId: string, options: ResolveAvatarOptions = {},
): Promise<string | null> {
  const objectPath = normalizeAvatarPathForStorage(avatarValue, userId, options.expectedOrigin);
  if (objectPath === null) {
    return null;
  }
  const nowMs = (options.now ?? Date.now)();
  const cached = options.cache?.get(objectPath, nowMs) ?? null;
  if (cached !== null) {
    return cached;
  }
  const ttlSeconds = options.ttlSeconds ?? AVATAR_SIGNED_URL_TTL_SECONDS;
  try {
    const { data, error } = await client.storage.from(AVATAR_BUCKET_ID).createSignedUrl(objectPath, ttlSeconds);
    if (error !== null || data === null || data.signedUrl.length === 0) {
      return null;
    }
    options.cache?.set(objectPath, data.signedUrl, ttlSeconds, nowMs);
    return data.signedUrl;
  } catch {
    return null;
  }
}

async function fetchBatchSignedUrls(
  client: AvatarSigningClientLike, paths: string[], ttlSeconds: number,
  nowMs: number, signedByPath: Map<string, string>, cache?: AvatarSignedUrlCache,
): Promise<void> {
  try {
    const { data, error } = await client.storage.from(AVATAR_BUCKET_ID).createSignedUrls(paths, ttlSeconds);
    if (error !== null || data === null) {
      return;
    }
    for (const item of data) {
      if (item.error === null && typeof item.path === 'string' && typeof item.signedUrl === 'string' && item.signedUrl.length > 0) {
        signedByPath.set(item.path, item.signedUrl);
        cache?.set(item.path, item.signedUrl, ttlSeconds, nowMs);
      }
    }
  } catch {
    // Fall back to initials when Storage signing is temporarily unavailable.
  }
}

/** Batch-resolves friend avatar URLs using at most one `createSignedUrls` call. */
export async function resolveFriendAvatarUrls(
  client: AvatarSigningClientLike, friends: readonly Friend[],
  userId: string, options: ResolveAvatarOptions = {},
): Promise<Friend[]> {
  if (friends.length === 0) {
    return [];
  }
  const nowMs = (options.now ?? Date.now)();
  const ttlSeconds = options.ttlSeconds ?? AVATAR_SIGNED_URL_TTL_SECONDS;
  const resolvedPaths: Array<string | null> = [];
  const signedByPath = new Map<string, string>();
  const uncachedPaths: string[] = [];
  const seenUncached = new Set<string>();
  for (const friend of friends) {
    const objectPath = normalizeAvatarPathForStorage(friend.avatarUrl, userId, options.expectedOrigin);
    resolvedPaths.push(objectPath);
    if (objectPath === null) {
      continue;
    }
    const cached = options.cache?.get(objectPath, nowMs) ?? null;
    if (cached !== null) {
      signedByPath.set(objectPath, cached);
    } else if (!seenUncached.has(objectPath)) {
      seenUncached.add(objectPath);
      uncachedPaths.push(objectPath);
    }
  }
  if (uncachedPaths.length > 0) {
    await fetchBatchSignedUrls(client, uncachedPaths, ttlSeconds, nowMs, signedByPath, options.cache);
  }
  return friends.map((friend, index) => {
    const objectPath = resolvedPaths[index];
    return { ...friend, avatarUrl: objectPath !== null ? signedByPath.get(objectPath) ?? null : null };
  });
}
