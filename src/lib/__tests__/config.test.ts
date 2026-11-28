/**
 * @fileoverview Unit tests for Supabase environment configuration and
 * production preview-mode guards in src/lib/supabase/config.ts.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  assertProductionSupabaseConfig,
  getMissingProductionConfigMessage,
  getSupabaseCredentials,
  isPartialSupabaseConfig,
  isPreviewModeExplicitlyAllowed,
  isSupabaseConfigured,
  isUnconfiguredProductionPreview,
  isVercelProductionDeploy,
} from '@/lib/supabase/config';

const VALID_URL = 'https://kith-project.supabase.co';
const VALID_ANON_KEY = 'anon-key-placeholder';

function clearSupabaseEnv(): void {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
  vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '');
  vi.stubEnv('VERCEL_ENV', '');
  vi.stubEnv('NODE_ENV', 'test');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Supabase config helpers', () => {
  it('detects configured vs unconfigured Supabase credentials', () => {
    clearSupabaseEnv();
    expect(getSupabaseCredentials()).toBeNull();
    expect(isSupabaseConfigured()).toBe(false);

    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', `  ${VALID_URL}  `);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', ` ${VALID_ANON_KEY} `);
    expect(getSupabaseCredentials()).toEqual({
      url: VALID_URL,
      anonKey: VALID_ANON_KEY,
    });
    expect(isSupabaseConfigured()).toBe(true);
  });

  it('recognizes NEXT_PUBLIC_KITH_ALLOW_PREVIEW opt-in values', () => {
    clearSupabaseEnv();
    expect(isPreviewModeExplicitlyAllowed()).toBe(false);

    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '1');
    expect(isPreviewModeExplicitlyAllowed()).toBe(true);

    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', 'true');
    expect(isPreviewModeExplicitlyAllowed()).toBe(true);

    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', 'false');
    expect(isPreviewModeExplicitlyAllowed()).toBe(false);

    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '0');
    expect(isPreviewModeExplicitlyAllowed()).toBe(false);
  });

  it('detects Vercel production deployments strictly', () => {
    clearSupabaseEnv();
    expect(isVercelProductionDeploy()).toBe(false);

    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(isVercelProductionDeploy()).toBe(false);

    vi.stubEnv('VERCEL_ENV', 'production');
    expect(isVercelProductionDeploy()).toBe(true);
  });

  it('detects partial or malformed Supabase config without flagging clean unset or valid pairs', () => {
    clearSupabaseEnv();
    expect(isPartialSupabaseConfig()).toBe(false);

    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', VALID_URL);
    expect(isPartialSupabaseConfig()).toBe(true);

    clearSupabaseEnv();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', VALID_ANON_KEY);
    expect(isPartialSupabaseConfig()).toBe(true);

    clearSupabaseEnv();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'not-a-valid-url');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', VALID_ANON_KEY);
    expect(isPartialSupabaseConfig()).toBe(true);
    expect(isSupabaseConfigured()).toBe(false);

    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'javascript:alert(1)');
    expect(isPartialSupabaseConfig()).toBe(true);

    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', VALID_URL);
    expect(isPartialSupabaseConfig()).toBe(false);
    expect(isSupabaseConfigured()).toBe(true);
  });

  it('flags unconfigured production preview unless credentials or opt-in are set', () => {
    clearSupabaseEnv();
    expect(isUnconfiguredProductionPreview()).toBe(false);

    vi.stubEnv('NODE_ENV', 'production');
    expect(isUnconfiguredProductionPreview()).toBe(true);

    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '1');
    expect(isUnconfiguredProductionPreview()).toBe(false);

    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', VALID_URL);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', VALID_ANON_KEY);
    expect(isUnconfiguredProductionPreview()).toBe(false);
  });

  it('throws on Vercel production builds without credentials or opt-in and passes otherwise', () => {
    clearSupabaseEnv();
    vi.stubEnv('NODE_ENV', 'production');

    // Local production build without VERCEL_ENV=production MUST NOT throw.
    expect(() => assertProductionSupabaseConfig()).not.toThrow();

    // Vercel production without credentials or opt-in MUST throw an actionable error.
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(() => assertProductionSupabaseConfig()).toThrowError(
      /NEXT_PUBLIC_SUPABASE_URL[\s\S]*NEXT_PUBLIC_SUPABASE_ANON_KEY[\s\S]*NEXT_PUBLIC_KITH_ALLOW_PREVIEW=1/,
    );

    // Partial config produces a specific partial/invalid configuration message.
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'invalid-url');
    expect(getMissingProductionConfigMessage()).toContain('partial or invalid');
    expect(() => assertProductionSupabaseConfig()).toThrowError(
      /NEXT_PUBLIC_KITH_ALLOW_PREVIEW=1/,
    );

    // Opt-in via '1' or 'true' allows Vercel production preview deployments.
    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '1');
    expect(() => assertProductionSupabaseConfig()).not.toThrow();

    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', 'true');
    expect(() => assertProductionSupabaseConfig()).not.toThrow();

    // Valid Supabase credentials allow Vercel production without opt-in.
    vi.stubEnv('NEXT_PUBLIC_KITH_ALLOW_PREVIEW', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', VALID_URL);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', VALID_ANON_KEY);
    expect(() => assertProductionSupabaseConfig()).not.toThrow();
  });
});
