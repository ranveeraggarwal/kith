/**
 * @fileoverview Deduplicated `blob:` URL cache with deferred revocation for
 * friend avatar binaries stored in IndexedDB.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import { generateId } from '@/lib/data/repo-helpers';
import type { StoredAvatarRecord } from '@/lib/drive/journal-types';

/** Metadata linking a local `blob:` URL back to its IndexedDB avatar key. */
export interface AvatarUrlMeta {
  key: string;
  mimeType: string;
}

function createBlobUrl(blob: Blob): string {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob);
  }
  return `blob:kith-local/${generateId()}`;
}

function revokeBlobUrlDeferred(url: string): void {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') {
    return;
  }
  const revoke = (): void => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revocation failures in non-browser runtimes.
    }
  };
  if (typeof setTimeout === 'function') {
    setTimeout(revoke, 100);
  } else {
    revoke();
  }
}

/** Manages local `blob:` object URLs without leaks or premature revocation. */
export class AvatarBlobUrlCache {
  private readonly db: LocalJournalDb;
  private readonly urlByKey = new Map<string, string>();
  private readonly metaByUrl = new Map<string, AvatarUrlMeta>();
  private readonly pendingByKey = new Map<string, Promise<string | null>>();
  private readonly epochByKey = new Map<string, number>();

  constructor(db: LocalJournalDb) {
    this.db = db;
  }

  private bumpEpoch(key: string): void {
    this.epochByKey.set(key, (this.epochByKey.get(key) ?? 0) + 1);
  }

  /** Registers an already-loaded avatar record and returns its stable `blob:` URL. */
  register(record: StoredAvatarRecord): string {
    const existing = this.urlByKey.get(record.key);
    if (existing !== undefined) {
      return existing;
    }
    const blobUrl = createBlobUrl(record.blob);
    this.urlByKey.set(record.key, blobUrl);
    this.metaByUrl.set(blobUrl, { key: record.key, mimeType: record.mimeType });
    return blobUrl;
  }

  /** Returns the cached `blob:` URL for `key` if already hydrated. */
  getCachedUrl(key: string): string | null {
    return this.urlByKey.get(key) ?? null;
  }

  /** Resolves a `blob:` URL for `avatarKey`, deduplicating concurrent IndexedDB reads. */
  async resolve(avatarKey: string | null): Promise<string | null> {
    if (avatarKey === null || avatarKey.length === 0) {
      return null;
    }
    const cached = this.urlByKey.get(avatarKey);
    if (cached !== undefined) {
      return cached;
    }
    const inFlight = this.pendingByKey.get(avatarKey);
    if (inFlight !== undefined) {
      return inFlight;
    }
    const startedEpoch = this.epochByKey.get(avatarKey) ?? 0;
    const task = this.db
      .getAvatar(avatarKey)
      .then((stored) => {
        if (stored === null || (this.epochByKey.get(avatarKey) ?? 0) !== startedEpoch) {
          return null;
        }
        return this.register(stored);
      })
      .finally(() => {
        if (this.pendingByKey.get(avatarKey) === task) {
          this.pendingByKey.delete(avatarKey);
        }
      });
    this.pendingByKey.set(avatarKey, task);
    return task;
  }

  /** Hydrates all uncached keys in a single batched IndexedDB read. */
  async hydrateBatch(keys: ReadonlyArray<string | null>): Promise<void> {
    const missingKeys = keys.filter(
      (key): key is string => key !== null && !this.urlByKey.has(key),
    );
    if (missingKeys.length === 0) {
      return;
    }
    const epochAtStart = new Map<string, number>();
    for (const key of missingKeys) {
      epochAtStart.set(key, this.epochByKey.get(key) ?? 0);
    }
    const fetched = await this.db.getAvatarsByKeys(missingKeys);
    for (const record of fetched.values()) {
      if ((this.epochByKey.get(record.key) ?? 0) === epochAtStart.get(record.key)) {
        this.register(record);
      }
    }
  }

  /** Resolves avatar metadata for a caller-supplied `blob:` URL, throwing if unknown. */
  resolveInputMeta(avatarUrl: string | null | undefined): AvatarUrlMeta | null {
    if (avatarUrl === null || avatarUrl === undefined || avatarUrl.trim().length === 0) {
      return null;
    }
    const meta = this.metaByUrl.get(avatarUrl);
    if (meta === undefined) {
      throw new Error('Invalid avatar URL.');
    }
    return meta;
  }

  /** Evicts an avatar key from memory (deferred revoke) and IndexedDB. */
  async evict(avatarKey: string | null): Promise<void> {
    if (avatarKey === null) {
      return;
    }
    this.bumpEpoch(avatarKey);
    this.pendingByKey.delete(avatarKey);
    const existingUrl = this.urlByKey.get(avatarKey);
    if (existingUrl !== undefined) {
      this.urlByKey.delete(avatarKey);
      this.metaByUrl.delete(existingUrl);
      revokeBlobUrlDeferred(existingUrl);
    }
    await this.db.deleteAvatar(avatarKey);
  }

  /** Discards a newly staged avatar URL if form submission fails and is cancelled. */
  async discardUrl(avatarUrl: string): Promise<void> {
    const meta = this.metaByUrl.get(avatarUrl);
    if (meta !== undefined) {
      await this.evict(meta.key);
    }
  }

  /** Revokes and prunes cached `blob:` URLs for avatar keys removed by remote sync. */
  reconcile(activeKeys: ReadonlySet<string>): void {
    for (const [key, url] of Array.from(this.urlByKey.entries())) {
      if (!activeKeys.has(key)) {
        this.bumpEpoch(key);
        this.pendingByKey.delete(key);
        this.urlByKey.delete(key);
        this.metaByUrl.delete(url);
        revokeBlobUrlDeferred(url);
      }
    }
  }
}
