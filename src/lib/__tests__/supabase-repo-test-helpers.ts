/**
 * @fileoverview Shared mock Supabase client harness and fixture builders for
 * SupabaseRepository Vitest test suites.
 */

import { vi } from 'vitest';

import type { FriendRow, NoteRow, RepoErrorLike } from '@/lib/data/repo-helpers';

/** Supabase origin used by repository unit tests. */
export const SUPABASE_TEST_ORIGIN = 'https://proj.supabase.co';

/** Authenticated user ID used by repository unit tests. */
export const SUPABASE_TEST_USER_ID = 'user-1';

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
    createSignedUrl: ReturnType<typeof vi.fn>;
    createSignedUrls: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  calls: MockTableCall[];
  queueOutcome: (outcome: QueryOutcome) => void;
  client: Record<string, unknown>;
}

/** Builds a valid Postgres `friends` row fixture with optional overrides. */
export function createFriendRow(overrides: Partial<FriendRow> = {}): FriendRow {
  return {
    id: 'friend-1',
    user_id: SUPABASE_TEST_USER_ID,
    first_name: 'Maya',
    last_name_or_tag: 'Design studio',
    avatar_url: 'user-1/existing.webp',
    pinned_context: 'Loves matcha',
    created_at: '2026-11-27T00:00:00.000Z',
    updated_at: '2026-11-27T00:00:00.000Z',
    ...overrides,
  };
}

/** Builds a valid Postgres `notes` row fixture with optional overrides. */
export function createNoteRow(overrides: Partial<NoteRow> = {}): NoteRow {
  return {
    id: 'note-1',
    user_id: SUPABASE_TEST_USER_ID,
    friend_id: 'friend-1',
    content_html: '<p>Great coffee</p>',
    content_text: 'Great coffee',
    note_date: '2026-11-27',
    is_meetup: true,
    created_at: '2026-11-27T00:00:00.000Z',
    updated_at: '2026-11-27T00:00:00.000Z',
    ...overrides,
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
  return {
    upload: vi.fn().mockResolvedValue({ error: null }),
    createSignedUrl: vi.fn(async (path: string) => ({
      data: { signedUrl: `${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/${path}?token=sig` },
      error: null,
    })),
    createSignedUrls: vi.fn(async (paths: string[]) => ({
      data: paths.map((path) => ({
        error: null,
        path,
        signedUrl: `${SUPABASE_TEST_ORIGIN}/storage/v1/object/sign/avatars/${path}?token=batch`,
      })),
      error: null,
    })),
    remove: vi.fn().mockResolvedValue({ data: [], error: null }),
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
