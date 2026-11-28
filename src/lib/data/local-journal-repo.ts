/**
 * @fileoverview Local-first IndexedDB implementation of `KithRepository` with
 * instant offline CRUD, `blob:` URL avatar hydration, deletion tombstones, and
 * background Google Drive sync triggers.
 */

import type { LocalJournalDb } from '@/lib/data/local-journal-db';
import {
  assertAllowedAvatarUpload,
  assertValidNoteDate,
  extensionFromAvatarMimeType,
  generateId,
  prepareSanitizedNoteContent,
} from '@/lib/data/repo-helpers';
import type { KithRepository } from '@/lib/data/repository';
import { clearFriendNoteDrafts, clearNoteDraft } from '@/lib/drafts';
import { LOCAL_OWNER_ID, toDomainFriend } from '@/lib/drive/journal-types';
import type { StoredFriend } from '@/lib/drive/journal-types';
import { sortNotesChronologically } from '@/lib/friends-logic';
import type { Friend, Note, UpsertFriendInput, UpsertNoteInput } from '@/lib/types';
import { validateFirstName, validateLastNameOrTag, validatePinnedContext } from '@/lib/validation';

interface AvatarUrlMeta {
  key: string;
  mimeType: string;
}

function createBlobUrl(blob: Blob): string {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob);
  }
  return `blob:kith-local/${generateId()}`;
}

function revokeBlobUrl(url: string): void {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revocation failures in non-browser runtimes.
    }
  }
}

/** Local-first repository backed by IndexedDB and optional Google Drive sync. */
export class LocalJournalRepository implements KithRepository {
  private readonly db: LocalJournalDb;
  private readonly onLocalMutation: () => void;
  private readonly urlByAvatarKey = new Map<string, string>();
  private readonly metaByAvatarUrl = new Map<string, AvatarUrlMeta>();

  constructor(db: LocalJournalDb, onLocalMutation: () => void = () => {}) {
    this.db = db;
    this.onLocalMutation = onLocalMutation;
  }

  private async resolveAvatarUrl(avatarKey: string | null): Promise<string | null> {
    if (avatarKey === null || avatarKey.length === 0) {
      return null;
    }
    const cached = this.urlByAvatarKey.get(avatarKey);
    if (cached !== undefined) {
      return cached;
    }
    const stored = await this.db.getAvatar(avatarKey);
    if (stored === null) {
      return null;
    }
    const blobUrl = createBlobUrl(stored.blob);
    this.urlByAvatarKey.set(avatarKey, blobUrl);
    this.metaByAvatarUrl.set(blobUrl, { key: stored.key, mimeType: stored.mimeType });
    return blobUrl;
  }

  private async hydrateFriend(stored: StoredFriend): Promise<Friend> {
    const avatarUrl = await this.resolveAvatarUrl(stored.avatarKey);
    return toDomainFriend(stored, avatarUrl);
  }

  private async evictAvatar(avatarKey: string | null): Promise<void> {
    if (avatarKey === null) {
      return;
    }
    const existingUrl = this.urlByAvatarKey.get(avatarKey);
    if (existingUrl !== undefined) {
      this.urlByAvatarKey.delete(avatarKey);
      this.metaByAvatarUrl.delete(existingUrl);
      revokeBlobUrl(existingUrl);
    }
    await this.db.deleteAvatar(avatarKey);
  }

  private resolveAvatarInputMeta(
    avatarUrl: string | null | undefined,
  ): AvatarUrlMeta | null {
    if (avatarUrl === null || avatarUrl === undefined || avatarUrl.trim().length === 0) {
      return null;
    }
    const meta = this.metaByAvatarUrl.get(avatarUrl);
    if (meta === undefined) {
      throw new Error('Invalid avatar URL.');
    }
    return meta;
  }

  /** Lists all friends ordered by creation time descending with hydrated `blob:` avatars. */
  async listFriends(): Promise<Friend[]> {
    const snapshot = await this.db.readSnapshot();
    const sorted = [...snapshot.friends].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
    return Promise.all(sorted.map((friend) => this.hydrateFriend(friend)));
  }

  /** Lists all notes across all friends ordered newest-first. */
  async listAllNotes(): Promise<Note[]> {
    const snapshot = await this.db.readSnapshot();
    return sortNotesChronologically(snapshot.notes, 'desc');
  }

  /** Fetches a single friend by ID, or returns `null` if not found. */
  async getFriendById(friendId: string): Promise<Friend | null> {
    const snapshot = await this.db.readSnapshot();
    const match = snapshot.friends.find((friend) => friend.id === friendId) ?? null;
    return match !== null ? this.hydrateFriend(match) : null;
  }

  /** Lists notes for a specific friend ordered newest-first. */
  async listNotesForFriend(friendId: string): Promise<Note[]> {
    const snapshot = await this.db.readSnapshot();
    const matching = snapshot.notes.filter((note) => note.friendId === friendId);
    return sortNotesChronologically(matching, 'desc');
  }

  /** Creates and persists a new friend locally and schedules Drive sync. */
  async createFriend(input: UpsertFriendInput): Promise<Friend> {
    const firstName = validateFirstName(input.firstName);
    const lastNameOrTag = validateLastNameOrTag(input.lastNameOrTag);
    const pinnedContext = validatePinnedContext(input.pinnedContext);
    const avatarMeta = this.resolveAvatarInputMeta(input.avatarUrl);
    const nowIso = new Date().toISOString();

    const stored: StoredFriend = {
      id: generateId(),
      firstName,
      lastNameOrTag,
      pinnedContext,
      avatarKey: avatarMeta?.key ?? null,
      avatarDriveFileId: null,
      avatarMimeType: avatarMeta?.mimeType ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await this.db.putFriend(stored);
    this.onLocalMutation();
    return this.hydrateFriend(stored);
  }

  /** Updates a friend profile locally, cleaning up replaced avatars and scheduling Drive sync. */
  async updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend> {
    const snapshot = await this.db.readSnapshot();
    const current = snapshot.friends.find((friend) => friend.id === friendId);
    if (current === undefined) {
      throw new Error('Friend not found.');
    }

    const nextFirstName =
      input.firstName !== undefined ? validateFirstName(input.firstName) : current.firstName;
    const nextTag =
      input.lastNameOrTag !== undefined
        ? validateLastNameOrTag(input.lastNameOrTag)
        : current.lastNameOrTag;
    const nextPinned =
      input.pinnedContext !== undefined
        ? validatePinnedContext(input.pinnedContext)
        : current.pinnedContext;

    let nextAvatarKey = current.avatarKey;
    let nextAvatarDriveFileId = current.avatarDriveFileId;
    let nextAvatarMimeType = current.avatarMimeType;
    if (input.avatarUrl !== undefined) {
      const resolvedMeta = this.resolveAvatarInputMeta(input.avatarUrl);
      if (resolvedMeta === null) {
        nextAvatarKey = null;
        nextAvatarDriveFileId = null;
        nextAvatarMimeType = null;
      } else if (resolvedMeta.key !== current.avatarKey) {
        nextAvatarKey = resolvedMeta.key;
        nextAvatarDriveFileId = null;
        nextAvatarMimeType = resolvedMeta.mimeType;
      }
    }

    const updated: StoredFriend = {
      ...current,
      firstName: nextFirstName,
      lastNameOrTag: nextTag,
      pinnedContext: nextPinned,
      avatarKey: nextAvatarKey,
      avatarDriveFileId: nextAvatarDriveFileId,
      avatarMimeType: nextAvatarMimeType,
      updatedAt: new Date().toISOString(),
    };
    await this.db.putFriend(updated);
    if (current.avatarKey !== null && current.avatarKey !== nextAvatarKey) {
      await this.evictAvatar(current.avatarKey);
    }
    this.onLocalMutation();
    return this.hydrateFriend(updated);
  }

  /** Deletes a friend, cascades notes + tombstones + drafts, and schedules Drive sync. */
  async deleteFriend(friendId: string): Promise<void> {
    const deleted = await this.db.deleteFriendCascade(friendId, new Date().toISOString());
    if (deleted !== null && deleted.avatarKey !== null) {
      await this.evictAvatar(deleted.avatarKey);
    }
    clearFriendNoteDrafts(friendId);
    this.onLocalMutation();
  }

  /** Validates and stores a resized avatar image in IndexedDB, returning a local `blob:` URL. */
  async uploadAvatar(fileBlob: Blob, mimeType: string): Promise<string> {
    const safeMime = assertAllowedAvatarUpload(fileBlob, mimeType);
    const rawBlobMime = fileBlob.type.trim().toLowerCase();
    const normalizedBlobMime = rawBlobMime === 'image/jpg' ? 'image/jpeg' : rawBlobMime;
    if (normalizedBlobMime.length > 0 && normalizedBlobMime !== safeMime) {
      throw new Error('Avatar image format does not match the uploaded file type.');
    }
    const typedBlob =
      fileBlob.type === safeMime ? fileBlob : new Blob([fileBlob], { type: safeMime });
    const key = `${generateId()}.${extensionFromAvatarMimeType(safeMime)}`;
    await this.db.putAvatar({
      key,
      blob: typedBlob,
      mimeType: safeMime,
      driveFileId: null,
      dirty: true,
    });
    const blobUrl = createBlobUrl(typedBlob);
    this.urlByAvatarKey.set(key, blobUrl);
    this.metaByAvatarUrl.set(blobUrl, { key, mimeType: safeMime });
    return blobUrl;
  }

  /** Creates a validated, sanitized rich-text note locally and schedules Drive sync. */
  async createNote(input: UpsertNoteInput): Promise<Note> {
    assertValidNoteDate(input.noteDate);
    const { contentHtml, contentText } = prepareSanitizedNoteContent(input.contentHtml);
    const snapshot = await this.db.readSnapshot();
    if (!snapshot.friends.some((friend) => friend.id === input.friendId)) {
      throw new Error('Friend not found.');
    }
    const nowIso = new Date().toISOString();
    const created: Note = {
      id: generateId(),
      userId: LOCAL_OWNER_ID,
      friendId: input.friendId,
      contentHtml,
      contentText,
      noteDate: input.noteDate,
      isMeetup: input.isMeetup,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await this.db.putNote(created);
    this.onLocalMutation();
    return created;
  }

  /** Updates an existing note locally, re-sanitizing modified fields, and schedules Drive sync. */
  async updateNote(
    noteId: string,
    input: Partial<Omit<UpsertNoteInput, 'friendId'>>,
  ): Promise<Note> {
    const snapshot = await this.db.readSnapshot();
    const current = snapshot.notes.find((note) => note.id === noteId);
    if (current === undefined) {
      throw new Error('Note not found.');
    }
    if (input.noteDate !== undefined) {
      assertValidNoteDate(input.noteDate);
    }
    const prepared =
      input.contentHtml !== undefined ? prepareSanitizedNoteContent(input.contentHtml) : null;
    const updated: Note = {
      ...current,
      contentHtml: prepared?.contentHtml ?? current.contentHtml,
      contentText: prepared?.contentText ?? current.contentText,
      noteDate: input.noteDate ?? current.noteDate,
      isMeetup: input.isMeetup ?? current.isMeetup,
      updatedAt: new Date().toISOString(),
    };
    await this.db.putNote(updated);
    this.onLocalMutation();
    return updated;
  }

  /** Deletes a note locally, records a deletion tombstone, clears its draft, and schedules sync. */
  async deleteNote(noteId: string): Promise<void> {
    const deleted = await this.db.deleteNote(noteId, new Date().toISOString());
    if (deleted !== null) {
      clearNoteDraft(deleted.friendId, noteId);
    }
    this.onLocalMutation();
  }
}
