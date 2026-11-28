/**
 * @fileoverview Unified local-first data repository contract for Kith friends,
 * rich-text notes, and offline-cached friend avatars.
 */

import type {
  Friend,
  Note,
  UpsertFriendInput,
  UpsertNoteInput,
} from '@/lib/types';

/** Data client contract implemented by Kith's local-first IndexedDB repository. */
export interface KithRepository {
  listFriends(): Promise<Friend[]>;
  listAllNotes(): Promise<Note[]>;
  getFriendById(friendId: string): Promise<Friend | null>;
  listNotesForFriend(friendId: string): Promise<Note[]>;

  createFriend(input: UpsertFriendInput): Promise<Friend>;
  updateFriend(friendId: string, input: Partial<UpsertFriendInput>): Promise<Friend>;
  deleteFriend(friendId: string): Promise<void>;
  uploadAvatar(fileBlob: Blob, mimeType: string): Promise<string>;

  createNote(input: UpsertNoteInput): Promise<Note>;
  updateNote(noteId: string, input: Partial<Omit<UpsertNoteInput, 'friendId'>>): Promise<Note>;
  deleteNote(noteId: string): Promise<void>;
}
