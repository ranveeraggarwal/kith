/**
 * @fileoverview Shared mock Supabase client harness and encrypted row fixture
 * builders for SupabaseRepository and VaultSessionManager Vitest suites.
 */

import { vi } from 'vitest';

import { createInitialVault } from '@/lib/crypto/vault-crypto';
import {
  encryptFriendPayload,
  encryptNotePayload,
} from '@/lib/data/encrypted-payloads';
import type {
  EncryptedFriendPayload,
  EncryptedFriendRow,
  EncryptedNotePayload,
  EncryptedNoteRow,
} from '@/lib/data/encrypted-payloads';
import type { RepoErrorLike } from '@/lib/data/repo-helpers';

/** Supabase origin used by repository unit tests. */
export const SUPABASE_TEST_ORIGIN = 'https://proj.supabase.co';

/** Authenticated user ID used by repository unit tests. */
export const SUPABASE_TEST_USER_ID = 'user-1';

const FAST_TEST_ITERATIONS = 10_000;

/** Queued outcome returned by the mock PostgREST query chain. */
export interface QueryOutcome {
  data: unknown;
  error: RepoErrorLike | null;
}

/** Recorded table mutation or query executed against the mock Supabase client. */
export interface MockTableCall {
  table: string;
  action: 'select' | 'insert' | 'update' | 'delete';
  payload?: Record<string, unknown>;
}

/** Mock Supabase client harness exposing auth, storage, and query spies. */
export interface MockSupabaseHarness {
  auth: {
    getUser: ReturnType<typeof vi.fn>;
    signInWithOtp: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
  };
  storageApi: {
    upload: ReturnType<typeof vi.fn>;
    download: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    storedObjects: Map<string, Blob>;
  };
  calls: MockTableCall[];
  queueOutcome: (outcome: QueryOutcome) => void;
  client: Record<string, unknown>;
}

/** Creates a fast non-extractable test DEK for unit tests. */
export async function createTestDek(
  userId: string = SUPABASE_TEST_USER_ID,
): Promise<CryptoKey> {
  const { dek } = await createInitialVault(userId, 'unit-test-vault-passphrase', FAST_TEST_ITERATIONS);
  return dek;
}

/** Builds an encrypted Postgres `friends` row fixture using `dek`. */
export async function createEncryptedFriendRow(
  dek: CryptoKey,
  options: {
    id?: string;
    userId?: string;
    createdAt?: string;
    updatedAt?: string;
    payload?: Partial<EncryptedFriendPayload>;
  } = {},
): Promise<EncryptedFriendRow> {
  const id = options.id ?? 'friend-1';
  const userId = options.userId ?? SUPABASE_TEST_USER_ID;
  const fullPayload: EncryptedFriendPayload = {
    firstName: 'Maya',
    lastNameOrTag: 'Design studio',
    pinnedContext: 'Loves matcha',
    avatarPath: null,
    avatarMimeType: null,
    ...options.payload,
  };
  const encryptedPayload = await encryptFriendPayload(dek, userId, id, fullPayload);
  return {
    id,
    user_id: userId,
    encrypted_payload: encryptedPayload,
    key_version: 1,
    created_at: options.createdAt ?? '2026-11-27T00:00:00.000Z',
    updated_at: options.updatedAt ?? '2026-11-27T00:00:00.000Z',
  };
}

/** Builds an encrypted Postgres `notes` row fixture using `dek`. */
export async function createEncryptedNoteRow(
  dek: CryptoKey,
  options: {
    id?: string;
    userId?: string;
    friendId?: string;
    createdAt?: string;
    updatedAt?: string;
    payload?: Partial<EncryptedNotePayload>;
  } = {},
): Promise<EncryptedNoteRow> {
  const id = options.id ?? 'note-1';
  const userId = options.userId ?? SUPABASE_TEST_USER_ID;
  const friendId = options.friendId ?? 'friend-1';
  const fullPayload: EncryptedNotePayload = {
    contentHtml: '<p>Great coffee</p>',
    contentText: 'Great coffee',
    noteDate: '2026-11-27',
    isMeetup: true,
    ...options.payload,
  };
  const encryptedPayload = await encryptNotePayload(dek, userId, friendId, id, fullPayload);
  return {
    id,
    user_id: userId,
    friend_id: friendId,
    encrypted_payload: encryptedPayload,
    key_version: 1,
    created_at: options.createdAt ?? '2026-11-27T00:00:00.000Z',
    updated_at: options.updatedAt ?? '2026-11-27T00:00:00.000Z',
  };
}

function createMockAuth(): MockSupabaseHarness['auth'] {
  return {
    getUser: vi.fn().mockResolvedValue({
      data: { user: { id: SUPABASE_TEST_USER_ID, email: 'kith@example.com' } },
      error: null,
    }),
    signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
  };
}

function createMockStorageApi(): MockSupabaseHarness['storageApi'] {
  const storedObjects = new Map<string, Blob>();
  return {
    storedObjects,
    upload: vi.fn(async (path: string, body: Blob) => {
      storedObjects.set(path, body);
      return { error: null };
    }),
    download: vi.fn(async (path: string) => {
      const found = storedObjects.get(path);
      if (found === undefined) {
        return { data: null, error: { message: 'Object not found' } };
      }
      return { data: found, error: null };
    }),
    remove: vi.fn(async (paths: string[]) => {
      for (const path of paths) {
        storedObjects.delete(path);
      }
      return { data: [], error: null };
    }),
  };
}

function createMockFromHandler(
  outcomes: QueryOutcome[],
  calls: MockTableCall[],
): (table: string) => Record<string, unknown> {
  return (table: string): Record<string, unknown> => {
    const record: MockTableCall = { table, action: 'select' };
    const nextResult = (): Promise<QueryOutcome> => {
      calls.push(record);
      return Promise.resolve(outcomes.shift() ?? { data: null, error: null });
    };
    const chain: Record<string, unknown> = {
      select: () => chain,
      insert: (payload: Record<string, unknown>) => {
        record.action = 'insert';
        record.payload = payload;
        return chain;
      },
      update: (payload: Record<string, unknown>) => {
        record.action = 'update';
        record.payload = payload;
        return chain;
      },
      delete: () => {
        record.action = 'delete';
        return chain;
      },
      eq: () => chain,
      order: () => chain,
      single: () => chain,
      maybeSingle: () => chain,
      overrideTypes: () => nextResult(),
      then: (
        onFulfilled: (value: QueryOutcome) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => nextResult().then(onFulfilled, onRejected),
    };
    return chain;
  };
}

/** Creates an isolated mock Supabase client harness for a single test. */
export function createMockSupabaseHarness(): MockSupabaseHarness {
  const outcomes: QueryOutcome[] = [];
  const calls: MockTableCall[] = [];
  const auth = createMockAuth();
  const storageApi = createMockStorageApi();
  const from = createMockFromHandler(outcomes, calls);

  return {
    auth,
    storageApi,
    calls,
    queueOutcome: (outcome: QueryOutcome) => {
      outcomes.push(outcome);
    },
    client: {
      auth,
      from,
      storage: { from: () => storageApi },
    },
  };
}
