/**
 * @fileoverview Live Supabase implementation of `KithRepository` backed by
 * Supabase Auth, Postgres tables with Row-Level Security, and avatar Storage.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  assertAllowedAvatarUpload, assertNonEmptyNoteContent, assertValidNoteDate,
  buildSupabaseFriendPatch, buildSupabaseNotePatch, extensionFromAvatarMimeType,
  extractAvatarStoragePath, generateId, mapFriendRow, mapNoteRow,
  normalizeTag, normalizeValidEmail, requireOk, unwrapRow,
} from '@/lib/data/repo-helpers';
import type { FriendRow, NoteRow } from '@/lib/data/repo-helpers';
import type { KithRepository, MagicLinkResult } from '@/lib/data/repository';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { getSupabaseCredentials } from '@/lib/supabase/config';
import type { Friend, Note, SessionUser, UpsertFriendInput, UpsertNoteInput } from '@/lib/types';

const FRIEND_COLUMNS =
  'id, user_id, first_name, last_name_or_tag, avatar_url, pinned_context, created_at, updated_at';
const NOTE_COLUMNS =
  'id, user_id, friend_id, content_html, content_text, note_date, is_meetup, created_at, updated_at';

interface DeletedAvatarRow {
  avatar_url: string | null;
  user_id: string;
}

/** Supabase-backed implementation of `KithRepository`. */
export class SupabaseRepository implements KithRepository {
  readonly isPreviewMode = false;
  private client: SupabaseClient | null = null;

  private getClient(): SupabaseClient {
    if (this.client === null) {
      this.client = createSupabaseBrowserClient();
    }
    return this.client;
  }

  private async removeAvatarBestEffort(avatarUrl: string | null, userId: string): Promise<void> {
    try {
      const credentials = getSupabaseCredentials();
      const expectedOrigin = credentials !== null ? new URL(credentials.url).origin : undefined;
      const path = extractAvatarStoragePath(avatarUrl, userId, expectedOrigin);
      if (path === null) {
        return;
      }
      await this.getClient().storage.from('avatars').remove([path]);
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
  async requestMagicLink(email: string, redirectOrigin: string): Promise<MagicLinkResult> {
    const normalizedEmail = normalizeValidEmail(email);
    const cleanOrigin = redirectOrigin.replace(/\/+$/, '');
    const { error } = await this.getClient().auth.signInWithOtp({
      email: normalizedEmail,
      options: { emailRedirectTo: `${cleanOrigin}/auth/callback` },
    });
    requireOk(error);
    return { isPreviewMode: false, email: normalizedEmail };
  }

  /** Unavailable when live Supabase is configured. */
  async completePreviewSignIn(): Promise<SessionUser> {
    throw new Error('Preview sign-in is unavailable when Supabase is configured.');
  }

  /** Signs out the current Supabase auth session. */
  async signOut(): Promise<void> {
    const { error } = await this.getClient().auth.signOut();
    requireOk(error);
  }

  /** Lists all friends owned by the signed-in user. */
  async listFriends(): Promise<Friend[]> {
    const { data, error } = await this.getClient()
      .from('friends').select(FRIEND_COLUMNS).order('created_at', { ascending: false })
      .overrideTypes<FriendRow[], { merge: false }>();
    requireOk(error);
    return (data ?? []).map(mapFriendRow);
  }

  /** Lists all notes owned by the signed-in user across all friends. */
  async listAllNotes(): Promise<Note[]> {
    const { data, error } = await this.getClient()
      .from('notes').select(NOTE_COLUMNS)
      .order('note_date', { ascending: false }).order('created_at', { ascending: false })
      .overrideTypes<NoteRow[], { merge: false }>();
    requireOk(error);
    return (data ?? []).map(mapNoteRow);
  }

  /** Fetches a single friend by ID, returning `null` for missing or non-UUID IDs. */
  async getFriendById(friendId: string): Promise<Friend | null> {
    const { data, error } = await this.getClient()
      .from('friends').select(FRIEND_COLUMNS).eq('id', friendId).maybeSingle()
      .overrideTypes<FriendRow, { merge: false }>();
    if (error?.code === '22P02') {
      return null;
    }
    requireOk(error);
    return data !== null ? mapFriendRow(data) : null;
  }

  /** Lists notes for a single friend ordered newest-first. */
  async listNotesForFriend(friendId: string): Promise<Note[]> {
    const { data, error } = await this.getClient()
      .from('notes').select(NOTE_COLUMNS).eq('friend_id', friendId)
      .order('note_date', { ascending: false }).order('created_at', { ascending: false })
      .overrideTypes<NoteRow[], { merge: false }>();
    if (error?.code === '22P02') {
      return [];
    }
    requireOk(error);
    return (data ?? []).map(mapNoteRow);
  }

  /** Inserts a new friend profile for the signed-in user. */
  async createFriend(input: UpsertFriendInput): Promise<Friend> {
    const firstName = input.firstName.trim();
    if (firstName.length === 0) {
      throw new Error('First name is required.');
    }
    const { data, error } = await this.getClient()
      .from('friends')
      .insert({
        first_name: firstName,
        last_name_or_tag: normalizeTag(input.lastNameOrTag),
        avatar_url: input.avatarUrl ?? null,
        pinned_context: input.pinnedContext ?? '',
      })
      .select(FRIEND_COLUMNS).single().overrideTypes<FriendRow, { merge: false }>();
    return mapFriendRow(unwrapRow(data, error, 'Failed to create friend.'));
  }

  /** Updates a friend profile and cleans up any replaced or removed avatar object. */
  async updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend> {
    const patch = buildSupabaseFriendPatch(input);
    if (Object.keys(patch).length === 0) {
      const existing = await this.getFriendById(friendId);
      if (existing === null) {
        throw new Error('Friend not found.');
      }
      return existing;
    }
    const previousAvatarUrl = input.avatarUrl !== undefined
      ? (await this.getFriendById(friendId))?.avatarUrl ?? null
      : null;
    const { data, error } = await this.getClient()
      .from('friends').update(patch).eq('id', friendId)
      .select(FRIEND_COLUMNS).single().overrideTypes<FriendRow, { merge: false }>();
    const updated = mapFriendRow(unwrapRow(data, error, 'Failed to update friend.'));
    if (previousAvatarUrl !== null && previousAvatarUrl !== updated.avatarUrl) {
      await this.removeAvatarBestEffort(previousAvatarUrl, updated.userId);
    }
    return updated;
  }

  /** Deletes a friend profile and best-effort removes their avatar from Storage. */
  async deleteFriend(friendId: string): Promise<void> {
    const { data, error } = await this.getClient()
      .from('friends').delete().eq('id', friendId)
      .select('avatar_url, user_id').maybeSingle()
      .overrideTypes<DeletedAvatarRow, { merge: false }>();
    requireOk(error);
    if (data !== null && data.avatar_url !== null) {
      await this.removeAvatarBestEffort(data.avatar_url, data.user_id);
    }
  }

  /** Validates and uploads a resized avatar blob into the user's bucket folder. */
  async uploadAvatar(fileBlob: Blob, mimeType: string): Promise<string> {
    const safeMime = assertAllowedAvatarUpload(fileBlob, mimeType);
    const user = await this.getCurrentUser();
    if (user === null) {
      throw new Error('You must be signed in to upload an avatar.');
    }
    const objectPath = `${user.id}/${generateId()}.${extensionFromAvatarMimeType(safeMime)}`;
    const storage = this.getClient().storage.from('avatars');
    const { error } = await storage.upload(objectPath, fileBlob, {
      contentType: safeMime,
      upsert: false,
    });
    requireOk(error);
    return storage.getPublicUrl(objectPath).data.publicUrl;
  }

  /** Creates a sanitized rich-text note with validated date and non-empty text. */
  async createNote(input: UpsertNoteInput): Promise<Note> {
    assertValidNoteDate(input.noteDate);
    const contentHtml = sanitizeNoteHtml(input.contentHtml);
    const contentText = htmlToPlainText(contentHtml);
    assertNonEmptyNoteContent(contentText);
    const { data, error } = await this.getClient()
      .from('notes')
      .insert({
        friend_id: input.friendId,
        content_html: contentHtml,
        content_text: contentText,
        note_date: input.noteDate,
        is_meetup: input.isMeetup,
      })
      .select(NOTE_COLUMNS).single().overrideTypes<NoteRow, { merge: false }>();
    return mapNoteRow(unwrapRow(data, error, 'Failed to create note.'));
  }

  /** Updates an existing note, re-sanitizing and validating modified fields. */
  async updateNote(
    noteId: string,
    input: Partial<Omit<UpsertNoteInput, 'friendId'>>,
  ): Promise<Note> {
    const patch = buildSupabaseNotePatch(input);
    if (Object.keys(patch).length === 0) {
      const { data, error } = await this.getClient()
        .from('notes').select(NOTE_COLUMNS).eq('id', noteId).maybeSingle()
        .overrideTypes<NoteRow, { merge: false }>();
      return mapNoteRow(unwrapRow(data, error, 'Note not found.'));
    }
    const { data, error } = await this.getClient()
      .from('notes').update(patch).eq('id', noteId)
      .select(NOTE_COLUMNS).single().overrideTypes<NoteRow, { merge: false }>();
    return mapNoteRow(unwrapRow(data, error, 'Failed to update note.'));
  }

  /** Deletes a note by ID. */
  async deleteNote(noteId: string): Promise<void> {
    const { error } = await this.getClient().from('notes').delete().eq('id', noteId);
    requireOk(error);
  }
}
