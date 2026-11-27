/**
 * @fileoverview Live Supabase implementation of `KithRepository` backed by
 * Supabase Auth, Postgres tables with Row-Level Security, and avatar Storage.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import type { KithRepository, MagicLinkResult } from '@/lib/data/repository';
import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import type {
  Friend,
  Note,
  SessionUser,
  UpsertFriendInput,
  UpsertNoteInput,
} from '@/lib/types';

const FRIEND_COLUMNS =
  'id, user_id, first_name, last_name_or_tag, avatar_url, pinned_context, created_at, updated_at';
const NOTE_COLUMNS =
  'id, user_id, friend_id, content_html, content_text, note_date, is_meetup, created_at, updated_at';

interface ErrorLike {
  message: string;
}

interface FriendRow {
  id: string;
  user_id: string;
  first_name: string;
  last_name_or_tag: string | null;
  avatar_url: string | null;
  pinned_context: string;
  created_at: string;
  updated_at: string;
}

interface NoteRow {
  id: string;
  user_id: string;
  friend_id: string;
  content_html: string;
  content_text: string;
  note_date: string;
  is_meetup: boolean;
  created_at: string;
  updated_at: string;
}

interface FriendUpdateRow {
  first_name?: string;
  last_name_or_tag?: string | null;
  avatar_url?: string | null;
  pinned_context?: string;
}

interface NoteUpdateRow {
  content_html?: string;
  content_text?: string;
  note_date?: string;
  is_meetup?: boolean;
}

function mapFriendRow(row: FriendRow): Friend {
  return {
    id: row.id,
    userId: row.user_id,
    firstName: row.first_name,
    lastNameOrTag: row.last_name_or_tag,
    avatarUrl: row.avatar_url,
    pinnedContext: row.pinned_context,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapNoteRow(row: NoteRow): Note {
  return {
    id: row.id,
    userId: row.user_id,
    friendId: row.friend_id,
    contentHtml: row.content_html,
    contentText: row.content_text,
    noteDate: row.note_date,
    isMeetup: row.is_meetup,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function requireOk(error: ErrorLike | null): void {
  if (error !== null) {
    throw new Error(error.message);
  }
}

function unwrapRow<T>(data: T | null, error: ErrorLike | null, fallback: string): T {
  requireOk(error);
  if (data === null) {
    throw new Error(fallback);
  }
  return data;
}

function normalizeTag(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extensionFromMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') {
    return 'jpg';
  }
  if (normalized === 'image/png') {
    return 'png';
  }
  return 'webp';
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
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail.length === 0) {
      throw new Error('Please enter a valid email address.');
    }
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
      .from('friends')
      .select(FRIEND_COLUMNS)
      .order('created_at', { ascending: false })
      .overrideTypes<FriendRow[], { merge: false }>();
    requireOk(error);
    return (data ?? []).map(mapFriendRow);
  }

  /** Lists all notes owned by the signed-in user across all friends. */
  async listAllNotes(): Promise<Note[]> {
    const { data, error } = await this.getClient()
      .from('notes')
      .select(NOTE_COLUMNS)
      .order('note_date', { ascending: false })
      .order('created_at', { ascending: false })
      .overrideTypes<NoteRow[], { merge: false }>();
    requireOk(error);
    return (data ?? []).map(mapNoteRow);
  }

  /** Fetches a single friend by ID, or `null` if not found. */
  async getFriendById(friendId: string): Promise<Friend | null> {
    const { data, error } = await this.getClient()
      .from('friends')
      .select(FRIEND_COLUMNS)
      .eq('id', friendId)
      .maybeSingle()
      .overrideTypes<FriendRow, { merge: false }>();
    requireOk(error);
    return data !== null ? mapFriendRow(data) : null;
  }

  /** Lists notes for a single friend ordered newest-first. */
  async listNotesForFriend(friendId: string): Promise<Note[]> {
    const { data, error } = await this.getClient()
      .from('notes')
      .select(NOTE_COLUMNS)
      .eq('friend_id', friendId)
      .order('note_date', { ascending: false })
      .order('created_at', { ascending: false })
      .overrideTypes<NoteRow[], { merge: false }>();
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
      .select(FRIEND_COLUMNS)
      .single()
      .overrideTypes<FriendRow, { merge: false }>();
    return mapFriendRow(unwrapRow(data, error, 'Failed to create friend.'));
  }

  /** Updates fields on an existing friend profile. */
  async updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend> {
    const patch: FriendUpdateRow = {};
    if (input.firstName !== undefined) {
      const trimmed = input.firstName.trim();
      if (trimmed.length === 0) {
        throw new Error('First name is required.');
      }
      patch.first_name = trimmed;
    }
    if (input.lastNameOrTag !== undefined) {
      patch.last_name_or_tag = normalizeTag(input.lastNameOrTag);
    }
    if (input.avatarUrl !== undefined) {
      patch.avatar_url = input.avatarUrl;
    }
    if (input.pinnedContext !== undefined) {
      patch.pinned_context = input.pinnedContext;
    }
    const { data, error } = await this.getClient()
      .from('friends')
      .update(patch)
      .eq('id', friendId)
      .select(FRIEND_COLUMNS)
      .single()
      .overrideTypes<FriendRow, { merge: false }>();
    return mapFriendRow(unwrapRow(data, error, 'Failed to update friend.'));
  }

  /** Deletes a friend profile (notes cascade via Postgres foreign key). */
  async deleteFriend(friendId: string): Promise<void> {
    const { error } = await this.getClient().from('friends').delete().eq('id', friendId);
    requireOk(error);
  }

  /** Uploads a resized avatar blob into the user's `avatars` bucket folder. */
  async uploadAvatar(fileBlob: Blob, mimeType: string): Promise<string> {
    const user = await this.getCurrentUser();
    if (user === null) {
      throw new Error('You must be signed in to upload an avatar.');
    }
    const objectPath = `${user.id}/${crypto.randomUUID()}.${extensionFromMimeType(mimeType)}`;
    const storage = this.getClient().storage.from('avatars');
    const { error } = await storage.upload(objectPath, fileBlob, {
      contentType: mimeType,
      upsert: false,
    });
    requireOk(error);
    return storage.getPublicUrl(objectPath).data.publicUrl;
  }

  /** Creates a sanitized rich-text note with derived plain-text search body. */
  async createNote(input: UpsertNoteInput): Promise<Note> {
    const contentHtml = sanitizeNoteHtml(input.contentHtml);
    const { data, error } = await this.getClient()
      .from('notes')
      .insert({
        friend_id: input.friendId,
        content_html: contentHtml,
        content_text: htmlToPlainText(contentHtml),
        note_date: input.noteDate,
        is_meetup: input.isMeetup,
      })
      .select(NOTE_COLUMNS)
      .single()
      .overrideTypes<NoteRow, { merge: false }>();
    return mapNoteRow(unwrapRow(data, error, 'Failed to create note.'));
  }

  /** Updates an existing note, re-sanitizing HTML when content changes. */
  async updateNote(
    noteId: string,
    input: Partial<Omit<UpsertNoteInput, 'friendId'>>,
  ): Promise<Note> {
    const patch: NoteUpdateRow = {};
    if (input.contentHtml !== undefined) {
      const sanitizedHtml = sanitizeNoteHtml(input.contentHtml);
      patch.content_html = sanitizedHtml;
      patch.content_text = htmlToPlainText(sanitizedHtml);
    }
    if (input.noteDate !== undefined) {
      patch.note_date = input.noteDate;
    }
    if (input.isMeetup !== undefined) {
      patch.is_meetup = input.isMeetup;
    }
    const { data, error } = await this.getClient()
      .from('notes')
      .update(patch)
      .eq('id', noteId)
      .select(NOTE_COLUMNS)
      .single()
      .overrideTypes<NoteRow, { merge: false }>();
    return mapNoteRow(unwrapRow(data, error, 'Failed to update note.'));
  }

  /** Deletes a note by ID. */
  async deleteNote(noteId: string): Promise<void> {
    const { error } = await this.getClient().from('notes').delete().eq('id', noteId);
    requireOk(error);
  }
}
