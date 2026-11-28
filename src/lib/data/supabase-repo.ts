/**
 * @fileoverview Live Supabase implementation of `KithRepository` with
 * client-side AES-256-GCM envelope encryption for friends, notes, and private
 * avatar binaries.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import { getVaultSession, VaultLockedError } from '@/lib/crypto/vault-session';
import type { VaultSessionManager } from '@/lib/crypto/vault-session';
import { AVATAR_BUCKET_ID } from '@/lib/data/avatar-storage';
import {
  EncryptedAvatarCache, hydrateEncryptedFriendAvatars, isValidEncryptedAvatarPath,
  resolveEncryptedAvatarUrl, uploadEncryptedAvatar,
} from '@/lib/data/encrypted-avatar-storage';
import type { EncryptedAvatarMeta } from '@/lib/data/encrypted-avatar-storage';
import {
  decryptFriendRow, decryptNoteRow, decryptRowsResiliently,
  encryptFriendPayload, encryptNotePayload,
} from '@/lib/data/encrypted-payloads';
import type {
  DecryptedFriendRecord, EncryptedFriendPayload, EncryptedFriendRow,
  EncryptedNotePayload, EncryptedNoteRow,
} from '@/lib/data/encrypted-payloads';
import {
  assertValidNoteDate, generateId, normalizeValidEmail,
  prepareSanitizedNoteContent, requireOk, unwrapRow,
} from '@/lib/data/repo-helpers';
import type { KithRepository, MagicLinkResult } from '@/lib/data/repository';
import { sortNotesChronologically } from '@/lib/friends-logic';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { resolveSafeNextPath } from '@/lib/supabase/redirect';
import type { Friend, Note, SessionUser, UpsertFriendInput, UpsertNoteInput } from '@/lib/types';
import { validateFirstName, validateLastNameOrTag, validatePinnedContext } from '@/lib/validation';

const FRIEND_COLS = 'id, user_id, encrypted_payload, key_version, created_at, updated_at';
const NOTE_COLS = 'id, user_id, friend_id, encrypted_payload, key_version, created_at, updated_at';

/** Supabase-backed E2EE implementation of `KithRepository`. */
export class SupabaseRepository implements KithRepository {
  readonly isPreviewMode = false;
  private client: SupabaseClient | null = null;
  private readonly avatarCache = new EncryptedAvatarCache();
  private readonly vaultSession: VaultSessionManager;

  constructor(vaultSession: VaultSessionManager = getVaultSession()) {
    this.vaultSession = vaultSession;
    this.vaultSession.registerLockCleanup(() => {
      this.avatarCache.clear();
    });
  }

  private getClient(): SupabaseClient {
    if (this.client === null) {
      this.client = createSupabaseBrowserClient();
    }
    return this.client;
  }

  private async requireUnlocked(): Promise<{ userId: string; dek: CryptoKey; keyVersion: number }> {
    const snap = this.vaultSession.getSnapshot();
    if (snap.status === 'unlocked' && snap.userId !== null) {
      const active = this.vaultSession.getActiveDekIfUnlocked(snap.userId);
      if (active !== null) {
        return { userId: snap.userId, dek: active.dek, keyVersion: active.keyVersion };
      }
    }
    const user = await this.getCurrentUser();
    if (user === null) {
      throw new VaultLockedError('You must be signed in to access your journal.');
    }
    const active = this.vaultSession.requireActiveDek(user.id);
    return { userId: user.id, dek: active.dek, keyVersion: active.keyVersion };
  }

  private resolveAvatarInput(
    avatarUrl: string | null | undefined,
    userId: string,
    fallbackMimeType: string | null = null,
  ): EncryptedAvatarMeta | null {
    if (avatarUrl === null || avatarUrl === undefined || avatarUrl.trim().length === 0) {
      return null;
    }
    const cachedMeta = this.avatarCache.getMetaByUrl(avatarUrl);
    if (cachedMeta !== null && isValidEncryptedAvatarPath(cachedMeta.objectPath, userId)) {
      return cachedMeta;
    }
    if (isValidEncryptedAvatarPath(avatarUrl, userId)) {
      return { objectPath: avatarUrl, mimeType: fallbackMimeType ?? 'image/webp' };
    }
    throw new Error('Invalid avatar URL.');
  }

  private async hydrateFriendRecord(dek: CryptoKey, record: DecryptedFriendRecord): Promise<Friend> {
    const avatarUrl = await resolveEncryptedAvatarUrl(
      this.getClient(), dek, record.friend.userId, record.avatarPath, record.avatarMimeType, this.avatarCache,
    );
    return { ...record.friend, avatarUrl };
  }

  private async removeAvatarBestEffort(objectPath: string | null, userId: string): Promise<void> {
    if (!isValidEncryptedAvatarPath(objectPath, userId)) {
      return;
    }
    try {
      this.avatarCache.invalidate(objectPath);
      await this.getClient().storage.from(AVATAR_BUCKET_ID).remove([objectPath]);
    } catch {
      // Best-effort Storage cleanup should never fail profile mutations.
    }
  }

  /** Returns the currently authenticated Supabase user, or `null`. */
  async getCurrentUser(): Promise<SessionUser | null> {
    const { data, error } = await this.getClient().auth.getUser();
    if (error !== null || data.user === null) {
      return null;
    }
    return { id: data.user.id, email: data.user.email ?? '', isPreviewMode: false };
  }

  /** Sends a Supabase Magic Link email redirecting to `/auth/callback`. */
  async requestMagicLink(email: string, redirectOrigin: string, nextPath?: string): Promise<MagicLinkResult> {
    const normalizedEmail = normalizeValidEmail(email);
    const cleanOrigin = redirectOrigin.replace(/\/+$/, '');
    const safeNext = resolveSafeNextPath(nextPath ?? null, cleanOrigin);
    const emailRedirectTo = safeNext !== '/'
      ? `${cleanOrigin}/auth/callback?next=${encodeURIComponent(safeNext)}`
      : `${cleanOrigin}/auth/callback`;
    const { error } = await this.getClient().auth.signInWithOtp({
      email: normalizedEmail,
      options: { emailRedirectTo },
    });
    requireOk(error);
    return { isPreviewMode: false, email: normalizedEmail };
  }

  /** Unavailable when live Supabase is configured. */
  async completePreviewSignIn(): Promise<SessionUser> {
    throw new Error('Preview sign-in is unavailable when Supabase is configured.');
  }

  /** Signs out the current Supabase auth session and wipes local vault/avatar caches. */
  async signOut(): Promise<void> {
    const { error } = await this.getClient().auth.signOut();
    this.avatarCache.clear();
    await this.vaultSession.resetOnSignOut();
    requireOk(error);
  }

  /** Lists and decrypts all friends owned by the signed-in user. */
  async listFriends(): Promise<Friend[]> {
    const { dek } = await this.requireUnlocked();
    const { data, error } = await this.getClient()
      .from('friends').select(FRIEND_COLS).order('created_at', { ascending: false })
      .overrideTypes<EncryptedFriendRow[], { merge: false }>();
    requireOk(error);
    const rows = data ?? [];
    if (rows.length === 0) {
      return [];
    }
    const decrypted = await decryptRowsResiliently(
      rows, (row) => decryptFriendRow(dek, row),
      'Could not decrypt your friends list. Try locking and unlocking your journal.',
    );
    return hydrateEncryptedFriendAvatars(this.getClient(), dek, decrypted, this.avatarCache);
  }

  /** Lists and decrypts all notes owned by the signed-in user, sorted newest-first. */
  async listAllNotes(): Promise<Note[]> {
    const { dek } = await this.requireUnlocked();
    const { data, error } = await this.getClient()
      .from('notes').select(NOTE_COLS).order('created_at', { ascending: false })
      .overrideTypes<EncryptedNoteRow[], { merge: false }>();
    requireOk(error);
    const decrypted = await decryptRowsResiliently(
      data ?? [], (row) => decryptNoteRow(dek, row),
      'Could not decrypt your notes. Try locking and unlocking your journal.',
    );
    return sortNotesChronologically(decrypted, 'desc');
  }

  /** Fetches and decrypts a single friend by ID, returning `null` for missing or non-UUID IDs. */
  async getFriendById(friendId: string): Promise<Friend | null> {
    const { dek } = await this.requireUnlocked();
    const { data, error } = await this.getClient()
      .from('friends').select(FRIEND_COLS).eq('id', friendId).maybeSingle()
      .overrideTypes<EncryptedFriendRow, { merge: false }>();
    if (error?.code === '22P02') {
      return null;
    }
    requireOk(error);
    return data !== null ? this.hydrateFriendRecord(dek, await decryptFriendRow(dek, data)) : null;
  }

  /** Lists and decrypts notes for a single friend ordered newest-first. */
  async listNotesForFriend(friendId: string): Promise<Note[]> {
    const { dek } = await this.requireUnlocked();
    const { data, error } = await this.getClient()
      .from('notes').select(NOTE_COLS).eq('friend_id', friendId).order('created_at', { ascending: false })
      .overrideTypes<EncryptedNoteRow[], { merge: false }>();
    if (error?.code === '22P02') {
      return [];
    }
    requireOk(error);
    const decrypted = await decryptRowsResiliently(
      data ?? [], (row) => decryptNoteRow(dek, row),
      'Could not decrypt notes for this friend. Try locking and unlocking your journal.',
    );
    return sortNotesChronologically(decrypted, 'desc');
  }

  /** Encrypts and inserts a new friend profile for the signed-in user. */
  async createFriend(input: UpsertFriendInput): Promise<Friend> {
    const firstName = validateFirstName(input.firstName);
    const lastNameOrTag = validateLastNameOrTag(input.lastNameOrTag);
    const pinnedContext = validatePinnedContext(input.pinnedContext);
    const { userId, dek, keyVersion } = await this.requireUnlocked();
    const avatarMeta = this.resolveAvatarInput(input.avatarUrl, userId);

    const friendId = generateId();
    const payload: EncryptedFriendPayload = {
      firstName, lastNameOrTag, pinnedContext,
      avatarPath: avatarMeta?.objectPath ?? null,
      avatarMimeType: avatarMeta?.mimeType ?? null,
    };
    const encryptedPayload = await encryptFriendPayload(dek, userId, friendId, payload);
    const { data, error } = await this.getClient()
      .from('friends').insert({ id: friendId, encrypted_payload: encryptedPayload, key_version: keyVersion })
      .select(FRIEND_COLS).single().overrideTypes<EncryptedFriendRow, { merge: false }>();
    const savedRow = unwrapRow(data, error, 'Failed to create friend.');
    return this.hydrateFriendRecord(dek, await decryptFriendRow(dek, savedRow));
  }

  /** Decrypts, merges, re-encrypts, and updates a friend profile with avatar cleanup. */
  async updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend> {
    const nextFirstName = input.firstName !== undefined ? validateFirstName(input.firstName) : undefined;
    const nextTag = input.lastNameOrTag !== undefined ? validateLastNameOrTag(input.lastNameOrTag) : undefined;
    const nextPinned = input.pinnedContext !== undefined ? validatePinnedContext(input.pinnedContext) : undefined;
    const { userId, dek, keyVersion } = await this.requireUnlocked();

    const { data: existingRow, error: existingErr } = await this.getClient()
      .from('friends').select(FRIEND_COLS).eq('id', friendId).maybeSingle()
      .overrideTypes<EncryptedFriendRow, { merge: false }>();
    if (existingErr?.code === '22P02') {
      throw new Error('Friend not found.');
    }
    const existing = await decryptFriendRow(dek, unwrapRow(existingRow, existingErr, 'Friend not found.'));
    const nextAvatar = input.avatarUrl !== undefined
      ? this.resolveAvatarInput(input.avatarUrl, existing.friend.userId, existing.avatarMimeType)
      : { objectPath: existing.avatarPath ?? '', mimeType: existing.avatarMimeType ?? '' };
    const nextAvatarPath = input.avatarUrl !== undefined ? (nextAvatar?.objectPath ?? null) : existing.avatarPath;
    const nextAvatarMime = input.avatarUrl !== undefined ? (nextAvatar?.mimeType ?? null) : existing.avatarMimeType;

    const merged: EncryptedFriendPayload = {
      firstName: nextFirstName ?? existing.friend.firstName,
      lastNameOrTag: input.lastNameOrTag !== undefined ? (nextTag ?? null) : existing.friend.lastNameOrTag,
      pinnedContext: nextPinned ?? existing.friend.pinnedContext,
      avatarPath: nextAvatarPath,
      avatarMimeType: nextAvatarMime,
    };
    const encryptedPayload = await encryptFriendPayload(dek, existing.friend.userId, friendId, merged);
    const { data, error } = await this.getClient()
      .from('friends').update({ encrypted_payload: encryptedPayload, key_version: keyVersion })
      .eq('id', friendId).select(FRIEND_COLS).single().overrideTypes<EncryptedFriendRow, { merge: false }>();
    const updatedRow = unwrapRow(data, error, 'Failed to update friend.');
    if (input.avatarUrl !== undefined && existing.avatarPath !== null && existing.avatarPath !== nextAvatarPath) {
      await this.removeAvatarBestEffort(existing.avatarPath, userId);
    }
    return this.hydrateFriendRecord(dek, await decryptFriendRow(dek, updatedRow));
  }

  /** Deletes a friend profile and best-effort removes their encrypted avatar object. */
  async deleteFriend(friendId: string): Promise<void> {
    const { dek } = await this.requireUnlocked();
    const { data, error } = await this.getClient()
      .from('friends').delete().eq('id', friendId).select(FRIEND_COLS).maybeSingle()
      .overrideTypes<EncryptedFriendRow, { merge: false }>();
    requireOk(error);
    if (data !== null) {
      try {
        const decrypted = await decryptFriendRow(dek, data);
        await this.removeAvatarBestEffort(decrypted.avatarPath, data.user_id);
      } catch {
        // Best-effort avatar cleanup should not fail deletion if payload was unreadable.
      }
    }
  }

  /** Encrypts a resized avatar blob and uploads it to the user's private bucket folder. */
  async uploadAvatar(fileBlob: Blob, mimeType: string): Promise<string> {
    const user = await this.getCurrentUser();
    if (user === null) {
      throw new Error('You must be signed in to upload an avatar.');
    }
    const { dek } = this.vaultSession.requireActiveDek(user.id);
    return uploadEncryptedAvatar(this.getClient(), dek, user.id, fileBlob, mimeType, this.avatarCache);
  }

  /** Validates, sanitizes, encrypts, and inserts a new rich-text note. */
  async createNote(input: UpsertNoteInput): Promise<Note> {
    assertValidNoteDate(input.noteDate);
    const { contentHtml, contentText } = prepareSanitizedNoteContent(input.contentHtml);
    const { userId, dek, keyVersion } = await this.requireUnlocked();
    const noteId = generateId();
    const payload: EncryptedNotePayload = {
      contentHtml, contentText, noteDate: input.noteDate, isMeetup: input.isMeetup,
    };
    const encryptedPayload = await encryptNotePayload(dek, userId, input.friendId, noteId, payload);
    const { data, error } = await this.getClient()
      .from('notes')
      .insert({ id: noteId, friend_id: input.friendId, encrypted_payload: encryptedPayload, key_version: keyVersion })
      .select(NOTE_COLS).single().overrideTypes<EncryptedNoteRow, { merge: false }>();
    return decryptNoteRow(dek, unwrapRow(data, error, 'Failed to create note.'));
  }

  /** Decrypts, validates, re-encrypts, and updates an existing rich-text note. */
  async updateNote(noteId: string, input: Partial<Omit<UpsertNoteInput, 'friendId'>>): Promise<Note> {
    const prepared = input.contentHtml !== undefined ? prepareSanitizedNoteContent(input.contentHtml) : null;
    if (input.noteDate !== undefined) {
      assertValidNoteDate(input.noteDate);
    }
    const { dek, keyVersion } = await this.requireUnlocked();
    const { data: existingRow, error: existingErr } = await this.getClient()
      .from('notes').select(NOTE_COLS).eq('id', noteId).maybeSingle()
      .overrideTypes<EncryptedNoteRow, { merge: false }>();
    const existing = await decryptNoteRow(dek, unwrapRow(existingRow, existingErr, 'Note not found.'));
    if (prepared === null && input.noteDate === undefined && input.isMeetup === undefined) {
      return existing;
    }
    const merged: EncryptedNotePayload = {
      contentHtml: prepared?.contentHtml ?? existing.contentHtml,
      contentText: prepared?.contentText ?? existing.contentText,
      noteDate: input.noteDate ?? existing.noteDate,
      isMeetup: input.isMeetup ?? existing.isMeetup,
    };
    const encryptedPayload = await encryptNotePayload(dek, existing.userId, existing.friendId, noteId, merged);
    const { data, error } = await this.getClient()
      .from('notes').update({ encrypted_payload: encryptedPayload, key_version: keyVersion })
      .eq('id', noteId).select(NOTE_COLS).single().overrideTypes<EncryptedNoteRow, { merge: false }>();
    return decryptNoteRow(dek, unwrapRow(data, error, 'Failed to update note.'));
  }

  /** Deletes a note by ID. */
  async deleteNote(noteId: string): Promise<void> {
    const { error } = await this.getClient().from('notes').delete().eq('id', noteId);
    requireOk(error);
  }
}
