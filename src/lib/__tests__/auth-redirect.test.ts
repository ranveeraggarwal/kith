/**
 * @fileoverview Unit tests for safe same-origin OAuth redirect validation
 * preventing open redirects, protocol-relative URLs, and backslash smuggling.
 */

import { describe, expect, it } from 'vitest';

import {
  buildGoogleConnectPath,
  resolveSafeNextPath,
} from '@/lib/auth/redirect';

const ORIGIN = 'https://kith.example';

describe('resolveSafeNextPath', () => {
  it('preserves safe internal paths and query strings', () => {
    expect(resolveSafeNextPath('/', ORIGIN)).toBe('/');
    expect(resolveSafeNextPath('/friends/abc-123', ORIGIN)).toBe('/friends/abc-123');
    expect(resolveSafeNextPath('/friends/abc-123?tab=notes', ORIGIN)).toBe(
      '/friends/abc-123?tab=notes',
    );
  });

  it('rejects external URLs, protocol-relative URLs, dot-segment bypasses, backslashes, and auth/api routes', () => {
    const unsafe = [
      undefined,
      null,
      '',
      'https://evil.com',
      'https://evil.com/friends/1',
      '//evil.com/friends/1',
      '/.//evil.com',
      '/a/..//evil.com',
      '/a/b/../..//evil.com/phish',
      '/\\evil.com',
      '/%2f%2fevil.com',
      '/%5cevil.com',
      '/friends/1\r\nSet-Cookie: a=b',
      '/api/auth/google/start',
      '/api/other',
      '/login',
      '/login/extra',
    ];
    for (const candidate of unsafe) {
      expect(resolveSafeNextPath(candidate, ORIGIN)).toBe('/');
    }
  });

  it('builds Google OAuth connect URLs with sanitized next parameter', () => {
    expect(buildGoogleConnectPath('/', ORIGIN)).toBe('/api/auth/google/start');
    expect(buildGoogleConnectPath('//evil.com', ORIGIN)).toBe('/api/auth/google/start');
    expect(buildGoogleConnectPath('/friends/abc-123', ORIGIN)).toBe(
      '/api/auth/google/start?next=%2Ffriends%2Fabc-123',
    );
  });
});
