/**
 * @fileoverview Unit tests for the PKCE auth callback route handler in
 * src/app/auth/callback/route.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface ExchangeResult {
  error: Error | null;
}

const mockExchangeCodeForSession = vi.fn<(code: string) => Promise<ExchangeResult>>();

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      exchangeCodeForSession: mockExchangeCodeForSession,
    },
  }),
}));

import { GET } from '@/app/auth/callback/route';

const ORIGIN = 'https://kith.example.com';

function stubSupabaseConfigured(): void {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://kith-test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'test-anon-key');
}

function stubPreviewMode(): void {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
}

beforeEach(() => {
  mockExchangeCodeForSession.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /auth/callback', () => {
  it('exchanges a valid code and redirects to the sanitized next path', async () => {
    stubSupabaseConfigured();
    mockExchangeCodeForSession.mockResolvedValue({ error: null });

    const response = await GET(
      new Request(
        `${ORIGIN}/auth/callback?code=pkce-123&next=%2Ffriends%2Fmaya%3Ftab%3Dnotes`,
      ),
    );

    expect(mockExchangeCodeForSession).toHaveBeenCalledWith('pkce-123');
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `${ORIGIN}/friends/maya?tab=notes`,
    );
  });

  it('blocks open-redirect and self-referential auth paths on success', async () => {
    stubSupabaseConfigured();
    mockExchangeCodeForSession.mockResolvedValue({ error: null });

    const evilResponse = await GET(
      new Request(`${ORIGIN}/auth/callback?code=pkce-1&next=%2F%2Fevil.com`),
    );
    expect(evilResponse.headers.get('location')).toBe(`${ORIGIN}/`);

    const loginLoopResponse = await GET(
      new Request(`${ORIGIN}/auth/callback?code=pkce-2&next=%2Flogin`),
    );
    expect(loginLoopResponse.headers.get('location')).toBe(`${ORIGIN}/`);

    const callbackLoopResponse = await GET(
      new Request(
        `${ORIGIN}/auth/callback?code=pkce-3&next=%2Fauth%2Fcallback%3Fcode%3Dx`,
      ),
    );
    expect(callbackLoopResponse.headers.get('location')).toBe(`${ORIGIN}/`);
  });

  it('preserves safe next on missing-code error redirects and omits unsafe next', async () => {
    stubSupabaseConfigured();

    const missingCodeWithNext = await GET(
      new Request(`${ORIGIN}/auth/callback?next=%2Ffriends%2Fmaya`),
    );
    expect(missingCodeWithNext.headers.get('location')).toBe(
      `${ORIGIN}/login?error=auth_callback_failed&next=%2Ffriends%2Fmaya`,
    );

    const missingCodeUnsafeNext = await GET(
      new Request(`${ORIGIN}/auth/callback?next=%2F%2Fevil.com`),
    );
    expect(missingCodeUnsafeNext.headers.get('location')).toBe(
      `${ORIGIN}/login?error=auth_callback_failed`,
    );
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('preserves safe next when exchangeCodeForSession returns an error or throws', async () => {
    stubSupabaseConfigured();
    mockExchangeCodeForSession.mockResolvedValue({
      error: new Error('Expired code'),
    });

    const failedExchange = await GET(
      new Request(`${ORIGIN}/auth/callback?code=bad&next=%2Ffriends%2Fdevon`),
    );
    expect(failedExchange.headers.get('location')).toBe(
      `${ORIGIN}/login?error=auth_callback_failed&next=%2Ffriends%2Fdevon`,
    );

    mockExchangeCodeForSession.mockRejectedValue(new Error('Network failure'));
    const thrownExchange = await GET(
      new Request(`${ORIGIN}/auth/callback?code=bad&next=%2Ffriends%2Fdevon`),
    );
    expect(thrownExchange.headers.get('location')).toBe(
      `${ORIGIN}/login?error=auth_callback_failed&next=%2Ffriends%2Fdevon`,
    );
  });

  it('falls back to /login in Local Preview Mode without calling Supabase', async () => {
    stubPreviewMode();

    const bareFallback = await GET(
      new Request(`${ORIGIN}/auth/callback?code=ignored`),
    );
    expect(bareFallback.headers.get('location')).toBe(`${ORIGIN}/login`);

    const deepLinkFallback = await GET(
      new Request(`${ORIGIN}/auth/callback?next=%2Ffriends%2Fdemo-friend-maya`),
    );
    expect(deepLinkFallback.headers.get('location')).toBe(
      `${ORIGIN}/login?next=%2Ffriends%2Fdemo-friend-maya`,
    );
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  });
});
