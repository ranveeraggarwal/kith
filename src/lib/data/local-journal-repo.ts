/**
 * @fileoverview Local-first IndexedDB implementation of `KithRepository` with
 * atomic offline CRUD, batched `blob:` avatar hydration, JSON backup
 * export/import, and Google Drive sync triggers.
 */

import { AvatarBlobUrlCache } from '@/lib/data/avatar-url-cache';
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
import { openJournalEnvelope } from '@/lib/drive/drive-envelope';
import { nextMonotonicIso } from '@/lib/drive/journal-merge';
import {
  LOCAL_OWNER_ID,
  toDomainFriend,
} from '@/lib/drive/journal-types';
import type { StoredAvatarRecord, StoredFriend } from '@/lib/drive/journal-types';
import { sortNotesChronologically } from '@/lib/friends-logic';
import type { Friend, Note, UpsertFriendInput, UpsertNoteInput } from '@/lib/types';
import { validateFirstName, validateLastNameOrTag, validatePinnedContext } from '@/lib/validation';

/** Local-first repository backed by IndexedDB and optional Google Drive sync. */
export class LocalJournalRepository implements KithRepository {
  private readonly db: LocalJournalDb;
  private readonly onLocalMutation: () => void;
  private readonly avatarUrls: AvatarBlobUrlCache;

  constructor(db: LocalJournalDb, onLocalMutation: () => void = () => {}) {
    this.db = db;
    this.onLocalMutation = onLocalMutation;
    this.avatarUrls = new AvatarBlobUrlCache(db);
  }

  private async hydrateFriend(stored: StoredFriend): Promise<Friend> {
    const avatarUrl = await this.avatarUrls.resolve(stored.avatarKey);
    return toDomainFriend(stored, avatarUrl);
  }

  /** Revokes and prunes cached `blob:` URLs for avatar keys removed by remote sync. */
  reconcileAvatarUrlCache(activeKeys: ReadonlySet<string>): void {
    this.avatarUrls.reconcile(activeKeys);
  }

  /** Evicts a newly staged avatar URL if form submission fails and is cancelled. */
  async discardStagedAvatarUrl(avatarUrl: string): Promise<void> {
    await this.avatarUrls.discardUrl(avatarUrl);
  }

  /** Lists all friends ordered newest-first with batch-hydrated `blob:` avatars. */
  async listFriends(): Promise<Friend[]> {
    const snapshot = await this.db.readSnapshot();
    const sorted = [...snapshot.friends].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
    await this.avatarUrls.hydrateBatch(sorted.map((friend) => friend.avatarKey));
    return sorted.map((friend) =>
      toDomainFriend(
        friend,
        friend.avatarKey !== null ? this.avatarUrls.getCachedUrl(friend.avatarKey) : null,
      ),
    );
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
    const avatarMeta = this.avatarUrls.resolveInputMeta(input.avatarUrl);
    const nowIso = nextMonotonicIso();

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

  /** Atomically updates a friend profile locally and schedules Drive sync. */
  async updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend> {
    const validatedFirst =
      input.firstName !== undefined ? validateFirstName(input.firstName) : undefined;
    const validatedTag =
      input.lastNameOrTag !== undefined ? validateLastNameOrTag(input.lastNameOrTag) : undefined;
    const validatedPinned =
      input.pinnedContext !== undefined ? validatePinnedContext(input.pinnedContext) : undefined;
    const resolvedMeta =
      input.avatarUrl !== undefined ? this.avatarUrls.resolveInputMeta(input.avatarUrl) : undefined;

    const { previous, updated } = await this.db.patchFriend(friendId, (current) => {
      let nextAvatarKey = current.avatarKey;
      let nextAvatarDriveFileId = current.avatarDriveFileId;
      let nextAvatarMimeType = current.avatarMimeType;
      if (resolvedMeta !== undefined) {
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
      return {
        ...current,
        firstName: validatedFirst ?? current.firstName,
        lastNameOrTag: validatedTag !== undefined ? validatedTag : current.lastNameOrTag,
        pinnedContext: validatedPinned ?? current.pinnedContext,
        avatarKey: nextAvatarKey,
        avatarDriveFileId: nextAvatarDriveFileId,
        avatarMimeType: nextAvatarMimeType,
        updatedAt: nextMonotonicIso(current.updatedAt),
      };
    });

    if (previous.avatarKey !== null && previous.avatarKey !== updated.avatarKey) {
      await this.avatarUrls.evict(previous.avatarKey);
    }
    this.onLocalMutation();
    return this.hydrateFriend(updated);
  }

  /** Deletes a friend, cascades notes + tombstones + drafts, and schedules Drive sync. */
  async deleteFriend(friendId: string): Promise<void> {
    const deleted = await this.db.deleteFriendCascade(friendId, nextMonotonicIso());
    if (deleted !== null && deleted.avatarKey !== null) {
      await this.avatarUrls.evict(deleted.avatarKey);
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
    const record: StoredAvatarRecord = {
      key,
      blob: typedBlob,
      mimeType: safeMime,
      driveFileId: null,
      dirty: true,
    };
    await this.db.putAvatar(record);
    return this.avatarUrls.register(record);
  }

  /** Creates a validated, sanitized rich-text note atomically and schedules Drive sync. */
  async createNote(input: UpsertNoteInput): Promise<Note> {
    assertValidNoteDate(input.noteDate);
    const { contentHtml, contentText } = prepareSanitizedNoteContent(input.contentHtml);
    const nowIso = nextMonotonicIso();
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
    await this.db.putNote(created, true);
    this.onLocalMutation();
    return created;
  }

  /** Atomically updates an existing note locally and schedules Drive sync. */
  async updateNote(
    noteId: string,
    input: Partial<Omit<UpsertNoteInput, 'friendId'>>,
  ): Promise<Note> {
    if (input.noteDate !== undefined) {
      assertValidNoteDate(input.noteDate);
    }
    const prepared =
      input.contentHtml !== undefined ? prepareSanitizedNoteContent(input.contentHtml) : null;
    const updated = await this.db.patchNote(noteId, (current) => ({
      ...current,
      contentHtml: prepared?.contentHtml ?? current.contentHtml,
      contentText: prepared?.contentText ?? current.contentText,
      noteDate: input.noteDate ?? current.noteDate,
      isMeetup: input.isMeetup ?? current.isMeetup,
      updatedAt: nextMonotonicIso(current.updatedAt),
    }));
    this.onLocalMutation();
    return updated;
  }

  /** Deletes a note atomically, records a tombstone, clears its draft, and schedules sync. */
  async deleteNote(noteId: string): Promise<void> {
    const deleted = await this.db.deleteNote(noteId, nextMonotonicIso());
    if (deleted !== null) {
      clearNoteDraft(deleted.friendId, noteId);
    }
    this.onLocalMutation();
  }

  /** Exports the current local journal snapshot as portable formatted JSON. */
  async exportJournalJson(): Promise<string> {
    const snapshot = await this.db.readSnapshot();
    return JSON.stringify(snapshot, null, 2);
  }

  /** Validates and merges a user-selected JSON backup file into the local journal. */
  async importJournalJson(rawJson: string): Promise<{ friendCount: number; noteCount: number }> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson) as unknown;
    } catch {
      throw new Error('Selected file is not valid JSON.');
    }
    const incoming = await openJournalEnvelope(parsed);
    const { result } = await this.db.mergeRemoteSnapshotAtomic(
      incoming,
      new Date().toISOString(),
      null,
    );
    await this.db.updateSyncMeta({ dirty: true });
    this.onLocalMutation();
    return {
      friendCount: result.merged.friends.length,
      noteCount: result.merged.notes.length,
    };
  }
}
