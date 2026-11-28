/**
 * @fileoverview Unit tests for same-origin redirect validation in
 * src/lib/supabase/redirect.ts.
 */

import { describe, expect, it } from 'vitest';

import {
  buildLoginPathWithNext,
  resolveSafeNextPath,
  stripAuthErrorParam,
} from '@/lib/supabase/redirect';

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

  it('rejects self-referential auth paths, double slashes, encoded slashes, and malformed percent-encoding', () => {
    const blockedAuthAndEncodedCandidates = [
      '/login',
      '/login/',
      '/login?next=/login',
      '/login#top',
      '/login/reset',
      '/login//reset',
      '/LOGIN',
      '/Login/verify',
      '/%6cogin',
      '/%6cogin/%ZZ',
      '/friends/%ZZ',
      '/%2f/evil.com',
      '/%2F/evil.com',
      '/%2f%2fevil.com',
      '/%2f/login',
      '/%2f%2flogin',
      '/friends/..%2flogin',
      '/friends/..%2f/evil.com',
      '/auth/callback',
      '/auth//callback',
      '/auth/callback/',
      '/auth/callback?code=x',
      '/auth/callback/extra',
      '/AUTH/CALLBACK',
    ];

    for (const candidate of blockedAuthAndEncodedCandidates) {
      expect(resolveSafeNextPath(candidate, ORIGIN)).toBe('/');
    }
  });

  it('does not falsely reject non-auth paths containing login segments', () => {
    expect(resolveSafeNextPath('/login-help', ORIGIN)).toBe('/login-help');
    expect(resolveSafeNextPath('/friends/login', ORIGIN)).toBe('/friends/login');
    expect(resolveSafeNextPath('/friends/auth/callback', ORIGIN)).toBe(
      '/friends/auth/callback',
    );
    expect(
      resolveSafeNextPath('/friends/abc?from=login&tab=notes#top', ORIGIN),
    ).toBe('/friends/abc?from=login&tab=notes#top');
  });
});

describe('buildLoginPathWithNext', () => {
  it('omits next for root or unsafe paths and encodes safe non-root paths', () => {
    expect(buildLoginPathWithNext('/', ORIGIN)).toBe('/login');
    expect(buildLoginPathWithNext(null, ORIGIN)).toBe('/login');
    expect(buildLoginPathWithNext('//evil.com', ORIGIN)).toBe('/login');
    expect(buildLoginPathWithNext('/login', ORIGIN)).toBe('/login');
    expect(buildLoginPathWithNext('/friends/demo-friend-maya', ORIGIN)).toBe(
      '/login?next=%2Ffriends%2Fdemo-friend-maya',
    );
    expect(buildLoginPathWithNext('/friends/abc?tab=notes', ORIGIN)).toBe(
      '/login?next=%2Ffriends%2Fabc%3Ftab%3Dnotes',
    );
  });
});

describe('stripAuthErrorParam', () => {
  it('removes only the error parameter while preserving next and hash', () => {
    expect(
      stripAuthErrorParam(
        `${ORIGIN}/login?error=auth_callback_failed&next=%2Ffriends%2F123#form`,
      ),
    ).toBe('/login?next=%2Ffriends%2F123#form');
    expect(stripAuthErrorParam(`${ORIGIN}/login?error=auth_callback_failed`)).toBe(
      '/login',
    );
    expect(stripAuthErrorParam(`${ORIGIN}/login?next=%2Ffriends%2F123`)).toBeNull();
    expect(stripAuthErrorParam('not-a-url')).toBeNull();
  });
});
