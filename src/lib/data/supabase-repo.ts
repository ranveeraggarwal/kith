/**
 * @fileoverview Live Supabase implementation of `KithRepository` backed by
 * Supabase Auth, Postgres tables with Row-Level Security, and private avatar Storage.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  AVATAR_BUCKET_ID, AVATAR_SIGNED_URL_TTL_SECONDS, AvatarSignedUrlCache,
  getConfiguredSupabaseOrigin, normalizeAvatarPathForStorage,
  resolveFriendAvatarUrls, resolveSignedAvatarUrl,
} from '@/lib/data/avatar-storage';
import {
  assertAllowedAvatarUpload, assertValidNoteDate, buildSupabaseFriendPatch,
  buildSupabaseNotePatch, extensionFromAvatarMimeType, generateId, mapFriendRow,
  mapNoteRow, normalizeValidEmail, prepareSanitizedNoteContent, requireOk,
  resolveNormalizedAvatarInput, unwrapRow,
} from '@/lib/data/repo-helpers';
import type { FriendRow, NoteRow } from '@/lib/data/repo-helpers';
import type { KithRepository, MagicLinkResult } from '@/lib/data/repository';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { resolveSafeNextPath } from '@/lib/supabase/redirect';
import type { Friend, Note, SessionUser, UpsertFriendInput, UpsertNoteInput } from '@/lib/types';
import { validateFirstName, validateLastNameOrTag, validatePinnedContext } from '@/lib/validation';

const FRIEND_COLUMNS = 'id, user_id, first_name, last_name_or_tag, avatar_url, pinned_context, created_at, updated_at';
const NOTE_COLUMNS = 'id, user_id, friend_id, content_html, content_text, note_date, is_meetup, created_at, updated_at';

interface AvatarOwnerRow {
  avatar_url: string | null;
  user_id: string;
}

/** Supabase-backed implementation of `KithRepository`. */
export class SupabaseRepository implements KithRepository {
  readonly isPreviewMode = false;
  private client: SupabaseClient | null = null;
  private readonly avatarCache = new AvatarSignedUrlCache();

  private getClient(): SupabaseClient {
    if (this.client === null) {
      this.client = createSupabaseBrowserClient();
    }
    return this.client;
  }

  private async hydrateFriend(friend: Friend): Promise<Friend> {
    const signedUrl = await resolveSignedAvatarUrl(this.getClient(), friend.avatarUrl, friend.userId, {
      cache: this.avatarCache, expectedOrigin: getConfiguredSupabaseOrigin(),
    });
    return { ...friend, avatarUrl: signedUrl };
  }

  private async removeAvatarBestEffort(avatarValue: string | null, userId: string): Promise<void> {
    try {
      const path = normalizeAvatarPathForStorage(avatarValue, userId, getConfiguredSupabaseOrigin());
      if (path === null) {
        return;
      }
      this.avatarCache.invalidate(path);
      await this.getClient().storage.from(AVATAR_BUCKET_ID).remove([path]);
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
    const { error } = await this.getClient().auth.signInWithOtp({ email: normalizedEmail, options: { emailRedirectTo } });
    requireOk(error);
    return { isPreviewMode: false, email: normalizedEmail };
  }

  /** Unavailable when live Supabase is configured. */
  async completePreviewSignIn(): Promise<SessionUser> {
    throw new Error('Preview sign-in is unavailable when Supabase is configured.');
  }

  /** Signs out the current Supabase auth session and clears cached signed URLs. */
  async signOut(): Promise<void> {
    const { error } = await this.getClient().auth.signOut();
    this.avatarCache.clear();
    requireOk(error);
  }

  /** Lists all friends owned by the signed-in user with batched signed avatar URLs. */
  async listFriends(): Promise<Friend[]> {
    const { data, error } = await this.getClient().from('friends').select(FRIEND_COLUMNS)
      .order('created_at', { ascending: false }).overrideTypes<FriendRow[], { merge: false }>();
    requireOk(error);
    const friends = (data ?? []).map(mapFriendRow);
    if (friends.length === 0) {
      return [];
    }
    return resolveFriendAvatarUrls(this.getClient(), friends, friends[0].userId, { cache: this.avatarCache, expectedOrigin: getConfiguredSupabaseOrigin() });
  }

  /** Lists all notes owned by the signed-in user across all friends. */
  async listAllNotes(): Promise<Note[]> {
    const { data, error } = await this.getClient().from('notes').select(NOTE_COLUMNS)
      .order('note_date', { ascending: false }).order('created_at', { ascending: false }).overrideTypes<NoteRow[], { merge: false }>();
    requireOk(error);
    return (data ?? []).map(mapNoteRow);
  }

  /** Fetches a single friend by ID, returning `null` for missing or non-UUID IDs. */
  async getFriendById(friendId: string): Promise<Friend | null> {
    const { data, error } = await this.getClient().from('friends').select(FRIEND_COLUMNS).eq('id', friendId).maybeSingle().overrideTypes<FriendRow, { merge: false }>();
    if (error?.code === '22P02') {
      return null;
    }
    requireOk(error);
    return data !== null ? this.hydrateFriend(mapFriendRow(data)) : null;
  }

  /** Lists notes for a single friend ordered newest-first. */
  async listNotesForFriend(friendId: string): Promise<Note[]> {
    const { data, error } = await this.getClient().from('notes').select(NOTE_COLUMNS).eq('friend_id', friendId)
      .order('note_date', { ascending: false }).order('created_at', { ascending: false }).overrideTypes<NoteRow[], { merge: false }>();
    if (error?.code === '22P02') {
      return [];
    }
    requireOk(error);
    return (data ?? []).map(mapNoteRow);
  }

  /** Inserts a new friend profile storing canonical avatar Storage paths. */
  async createFriend(input: UpsertFriendInput): Promise<Friend> {
    const firstName = validateFirstName(input.firstName);
    const lastNameOrTag = validateLastNameOrTag(input.lastNameOrTag);
    const pinnedContext = validatePinnedContext(input.pinnedContext);
    let avatarPath: string | null = null;
    if (typeof input.avatarUrl === 'string' && input.avatarUrl.trim().length > 0) {
      const user = await this.getCurrentUser();
      if (user === null) {
        throw new Error('You must be signed in to save a friend avatar.');
      }
      avatarPath = resolveNormalizedAvatarInput(input.avatarUrl, user.id, getConfiguredSupabaseOrigin());
    }
    const { data, error } = await this.getClient().from('friends')
      .insert({ first_name: firstName, last_name_or_tag: lastNameOrTag, avatar_url: avatarPath, pinned_context: pinnedContext })
      .select(FRIEND_COLUMNS).single().overrideTypes<FriendRow, { merge: false }>();
    return this.hydrateFriend(mapFriendRow(unwrapRow(data, error, 'Failed to create friend.')));
  }

  /** Updates a friend profile, normalizing avatar paths and cleaning up replaced objects. */
  async updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend> {
    const patch = buildSupabaseFriendPatch(input);
    let previousPath: string | null = null;
    let nextPath: string | null = null;
    if (input.avatarUrl !== undefined) {
      const { data: prev, error: prevErr } = await this.getClient().from('friends')
        .select('avatar_url, user_id').eq('id', friendId).maybeSingle().overrideTypes<AvatarOwnerRow, { merge: false }>();
      if (prevErr?.code === '22P02') {
        throw new Error('Friend not found.');
      }
      const owner = unwrapRow(prev, prevErr, 'Friend not found.');
      const origin = getConfiguredSupabaseOrigin();
      previousPath = normalizeAvatarPathForStorage(owner.avatar_url, owner.user_id, origin);
      nextPath = resolveNormalizedAvatarInput(input.avatarUrl, owner.user_id, origin);
      patch.avatar_url = nextPath;
    }
    if (Object.keys(patch).length === 0) {
      const existing = await this.getFriendById(friendId);
      if (existing === null) {
        throw new Error('Friend not found.');
      }
      return existing;
    }
    const { data, error } = await this.getClient().from('friends').update(patch).eq('id', friendId)
      .select(FRIEND_COLUMNS).single().overrideTypes<FriendRow, { merge: false }>();
    const updated = mapFriendRow(unwrapRow(data, error, 'Failed to update friend.'));
    if (input.avatarUrl !== undefined && previousPath !== null && previousPath !== nextPath) {
      await this.removeAvatarBestEffort(previousPath, updated.userId);
    }
    return this.hydrateFriend(updated);
  }

  /** Deletes a friend profile and best-effort removes their avatar from Storage. */
  async deleteFriend(friendId: string): Promise<void> {
    const { data, error } = await this.getClient().from('friends').delete().eq('id', friendId)
      .select('avatar_url, user_id').maybeSingle().overrideTypes<AvatarOwnerRow, { merge: false }>();
    requireOk(error);
    if (data !== null && data.avatar_url !== null) {
      await this.removeAvatarBestEffort(data.avatar_url, data.user_id);
    }
  }

  /** Uploads a resized avatar blob to the private bucket and returns a cached signed URL. */
  async uploadAvatar(fileBlob: Blob, mimeType: string): Promise<string> {
    const safeMime = assertAllowedAvatarUpload(fileBlob, mimeType);
    const user = await this.getCurrentUser();
    if (user === null) {
      throw new Error('You must be signed in to upload an avatar.');
    }
    const objectPath = `${user.id}/${generateId()}.${extensionFromAvatarMimeType(safeMime)}`;
    const storage = this.getClient().storage.from(AVATAR_BUCKET_ID);
    const { error: uploadError } = await storage.upload(objectPath, fileBlob, { contentType: safeMime, upsert: false });
    requireOk(uploadError);
    const { data, error: signError } = await storage.createSignedUrl(objectPath, AVATAR_SIGNED_URL_TTL_SECONDS);
    requireOk(signError);
    if (data === null || data.signedUrl.length === 0) {
      throw new Error('Failed to create a signed URL for the uploaded avatar.');
    }
    this.avatarCache.set(objectPath, data.signedUrl);
    return data.signedUrl;
  }

  /** Creates a sanitized rich-text note with validated date, content, and length limits. */
  async createNote(input: UpsertNoteInput): Promise<Note> {
    assertValidNoteDate(input.noteDate);
    const { contentHtml, contentText } = prepareSanitizedNoteContent(input.contentHtml);
    const { data, error } = await this.getClient().from('notes')
      .insert({ friend_id: input.friendId, content_html: contentHtml, content_text: contentText, note_date: input.noteDate, is_meetup: input.isMeetup })
      .select(NOTE_COLUMNS).single().overrideTypes<NoteRow, { merge: false }>();
    return mapNoteRow(unwrapRow(data, error, 'Failed to create note.'));
  }

  /** Updates an existing note, re-sanitizing and validating modified fields. */
  async updateNote(noteId: string, input: Partial<Omit<UpsertNoteInput, 'friendId'>>): Promise<Note> {
    const patch = buildSupabaseNotePatch(input);
    if (Object.keys(patch).length === 0) {
      const { data, error } = await this.getClient().from('notes').select(NOTE_COLUMNS).eq('id', noteId).maybeSingle().overrideTypes<NoteRow, { merge: false }>();
      return mapNoteRow(unwrapRow(data, error, 'Note not found.'));
    }
    const { data, error } = await this.getClient().from('notes').update(patch).eq('id', noteId).select(NOTE_COLUMNS).single().overrideTypes<NoteRow, { merge: false }>();
    return mapNoteRow(unwrapRow(data, error, 'Failed to update note.'));
  }

  /** Deletes a note by ID. */
  async deleteNote(noteId: string): Promise<void> {
    const { error } = await this.getClient().from('notes').delete().eq('id', noteId);
    requireOk(error);
  }
}
