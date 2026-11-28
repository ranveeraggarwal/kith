/**
 * @fileoverview Encrypted Postgres row schemas, runtime payload validation,
 * and AES-256-GCM serialization helpers for Kith friends and notes.
 */

import {
  buildFriendAad,
  buildNoteAad,
  decryptJsonPayload,
  encryptJsonPayload,
} from '@/lib/crypto/payload-crypto';
import { isValidIsoDate } from '@/lib/dates';
import type { Friend, Note } from '@/lib/types';

/** Ciphertext-only row shape stored in `public.friends`. */
export interface EncryptedFriendRow {
  id: string;
  user_id: string;
  encrypted_payload: string;
  key_version: number;
  created_at: string;
  updated_at: string;
}

/** Ciphertext-only row shape stored in `public.notes`. */
export interface EncryptedNoteRow {
  id: string;
  user_id: string;
  friend_id: string;
  encrypted_payload: string;
  key_version: number;
  created_at: string;
  updated_at: string;
}

/** Plaintext JSON payload encrypted inside `public.friends.encrypted_payload`. */
export interface EncryptedFriendPayload {
  firstName: string;
  lastNameOrTag: string | null;
  pinnedContext: string;
  avatarPath: string | null;
  avatarMimeType: string | null;
}

/** Plaintext JSON payload encrypted inside `public.notes.encrypted_payload`. */
export interface EncryptedNotePayload {
  contentHtml: string;
  contentText: string;
  noteDate: string;
  isMeetup: boolean;
}

/** Decrypted friend along with its private encrypted avatar storage metadata. */
export interface DecryptedFriendRecord {
  friend: Friend;
  avatarPath: string | null;
  avatarMimeType: string | null;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function parseFriendPayload(value: unknown): EncryptedFriendPayload {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Decrypted friend payload is not an object.');
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.firstName !== 'string' ||
    !isNullableString(obj.lastNameOrTag) ||
    typeof obj.pinnedContext !== 'string' ||
    !isNullableString(obj.avatarPath) ||
    !isNullableString(obj.avatarMimeType)
  ) {
    throw new Error('Decrypted friend payload is missing required fields.');
  }
  return {
    firstName: obj.firstName,
    lastNameOrTag: obj.lastNameOrTag,
    pinnedContext: obj.pinnedContext,
    avatarPath: obj.avatarPath,
    avatarMimeType: obj.avatarMimeType,
  };
}

function parseNotePayload(value: unknown): EncryptedNotePayload {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Decrypted note payload is not an object.');
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.contentHtml !== 'string' ||
    typeof obj.contentText !== 'string' ||
    typeof obj.noteDate !== 'string' ||
    !isValidIsoDate(obj.noteDate) ||
    typeof obj.isMeetup !== 'boolean'
  ) {
    throw new Error('Decrypted note payload is missing required fields.');
  }
  return {
    contentHtml: obj.contentHtml,
    contentText: obj.contentText,
    noteDate: obj.noteDate,
    isMeetup: obj.isMeetup,
  };
}

/** Encrypts a friend payload bound to `(userId, friendId)` via GCM AAD. */
export async function encryptFriendPayload(
  dek: CryptoKey,
  userId: string,
  friendId: string,
  payload: EncryptedFriendPayload,
): Promise<string> {
  return encryptJsonPayload(dek, payload, buildFriendAad(userId, friendId));
}

/** Decrypts a `public.friends` row and maps it to a domain `Friend` + avatar metadata. */
export async function decryptFriendRow(
  dek: CryptoKey,
  row: EncryptedFriendRow,
): Promise<DecryptedFriendRecord> {
  const raw = await decryptJsonPayload(
    dek,
    row.encrypted_payload,
    buildFriendAad(row.user_id, row.id),
  );
  const payload = parseFriendPayload(raw);
  return {
    friend: {
      id: row.id,
      userId: row.user_id,
      firstName: payload.firstName,
      lastNameOrTag: payload.lastNameOrTag,
      avatarUrl: null,
      pinnedContext: payload.pinnedContext,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
    avatarPath: payload.avatarPath,
    avatarMimeType: payload.avatarMimeType,
  };
}

/** Encrypts a note payload bound to `(userId, friendId, noteId)` via GCM AAD. */
export async function encryptNotePayload(
  dek: CryptoKey,
  userId: string,
  friendId: string,
  noteId: string,
  payload: EncryptedNotePayload,
): Promise<string> {
  return encryptJsonPayload(dek, payload, buildNoteAad(userId, friendId, noteId));
}

/** Decrypts a `public.notes` row and maps it to the domain `Note` interface. */
export async function decryptNoteRow(
  dek: CryptoKey,
  row: EncryptedNoteRow,
): Promise<Note> {
  const raw = await decryptJsonPayload(
    dek,
    row.encrypted_payload,
    buildNoteAad(row.user_id, row.friend_id, row.id),
  );
  const payload = parseNotePayload(raw);
  return {
    id: row.id,
    userId: row.user_id,
    friendId: row.friend_id,
    contentHtml: payload.contentHtml,
    contentText: payload.contentText,
    noteDate: payload.noteDate,
    isMeetup: payload.isMeetup,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Decrypts a batch of rows resiliently via `Promise.allSettled`: skips
 * individual unreadable/corrupt rows so one bad row never breaks the entire
 * list, while still throwing if every row in a non-empty list fails to decrypt.
 */
export async function decryptRowsResiliently<TRow, TResult>(
  rows: readonly TRow[],
  decryptRow: (row: TRow) => Promise<TResult>,
  totalFailureMessage: string,
): Promise<TResult[]> {
  if (rows.length === 0) {
    return [];
  }
  const settled = await Promise.allSettled(rows.map((row) => decryptRow(row)));
  const results: TResult[] = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      results.push(outcome.value);
    }
  }
  if (results.length === 0) {
    throw new Error(totalFailureMessage);
  }
  return results;
}
