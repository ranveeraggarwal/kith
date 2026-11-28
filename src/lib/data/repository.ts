/**
 * @fileoverview Unified data repository abstraction supporting both live
 * Supabase persistence and automatic Local Preview Mode.
 */

import type {
  Friend,
  Note,
  SessionUser,
  UpsertFriendInput,
  UpsertNoteInput,
} from '@/lib/types';

/** Result of requesting a Magic Link sign-in email. */
export interface MagicLinkResult {
  isPreviewMode: boolean;
  email: string;
}

/** Data client contract implemented by Supabase and Local Preview adapters. */
export interface KithRepository {
  readonly isPreviewMode: boolean;
  getCurrentUser(): Promise<SessionUser | null>;
  requestMagicLink(
    email: string,
    redirectOrigin: string,
    nextPath?: string,
  ): Promise<MagicLinkResult>;
  completePreviewSignIn(email: string): Promise<SessionUser>;
  signOut(): Promise<void>;

  listFriends(): Promise<Friend[]>;
  listAllNotes(): Promise<Note[]>;
  getFriendById(friendId: string): Promise<Friend | null>;
  listNotesForFriend(friendId: string): Promise<Note[]>;

  createFriend(input: UpsertFriendInput): Promise<Friend>;
  updateFriend(
    friendId: string,
    input: Partial<UpsertFriendInput>,
  ): Promise<Friend>;
  deleteFriend(friendId: string): Promise<void>;
  uploadAvatar(fileBlob: Blob, mimeType: string): Promise<string>;

  createNote(input: UpsertNoteInput): Promise<Note>;
  updateNote(
    noteId: string,
    input: Partial<Omit<UpsertNoteInput, 'friendId'>>,
  ): Promise<Note>;
  deleteNote(noteId: string): Promise<void>;
}
