/**
 * @fileoverview Unit tests for same-origin redirect validation in
 * src/lib/supabase/redirect.ts.
 */

import { describe, expect, it } from 'vitest';

import { resolveSafeNextPath } from '@/lib/supabase/redirect';

const ORIGIN = 'https://kith.example.com';

describe('resolveSafeNextPath', () => {
  it('allows valid same-origin relative paths with query strings and hashes', () => {
    expect(resolveSafeNextPath('/', ORIGIN)).toBe('/');
    expect(resolveSafeNextPath('/friends/123', ORIGIN)).toBe('/friends/123');
    expect(resolveSafeNextPath('/friends/123?tab=1#top', ORIGIN)).toBe(
      '/friends/123?tab=1#top',
    );
  });

  it('defaults null and empty candidates to root', () => {
    expect(resolveSafeNextPath(null, ORIGIN)).toBe('/');
    expect(resolveSafeNextPath('', ORIGIN)).toBe('/');
  });

  it('blocks control-character, protocol-relative, backslash, and absolute open redirects', () => {
    const blockedCandidates = [
      '/%09/evil.com',
      '/\t/evil.com',
      '/\n/evil.com',
      '/\r/evil.com',
      '/%0a/evil.com',
      '//evil.com',
      '/\\evil.com',
      '/%5cevil.com',
      '/%5Cevil.com',
      'https://evil.com',
      'http://evil.com/path',
      'javascript:alert(1)',
      'friends/123',
    ];

    for (const candidate of blockedCandidates) {
      expect(resolveSafeNextPath(candidate, ORIGIN)).toBe('/');
    }
  });

  it('rejects opaque non-HTTP(S) origins such as javascript:// and file://', () => {
    expect(resolveSafeNextPath('/friends/123', 'javascript://kith.example.com')).toBe('/');
    expect(resolveSafeNextPath('/friends/123', 'file:///etc/passwd')).toBe('/');
  });
});
