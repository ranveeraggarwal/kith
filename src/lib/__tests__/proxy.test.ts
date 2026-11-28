/**
 * @fileoverview Unit tests for Next.js proxy covering per-request CSP nonces,
 * Google API CSP directives, and safe legacy `/login` redirect handling.
 */

import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { GOOGLE_API_ORIGIN } from '@/lib/google-auth/config';
import { config, proxy } from '@/proxy';

describe('src/proxy.ts', () => {
  it('attaches distinct per-request CSP nonces on / and /friends/[id]', async () => {
    const first = await proxy(new NextRequest('https://kith.app/'));
    const second = await proxy(new NextRequest('https://kith.app/friends/friend.v1.png'));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    const csp1 = first.headers.get('Content-Security-Policy') ?? '';
    const csp2 = second.headers.get('Content-Security-Policy') ?? '';
    expect(csp1).toContain(`connect-src 'self' ${GOOGLE_API_ORIGIN}`);
    expect(csp1).toContain("'strict-dynamic'");
    expect(csp1).not.toBe(csp2);
  });

  it('redirects legacy /login requests to safe internal next targets and rejects external URLs', async () => {
    const plain = await proxy(new NextRequest('https://kith.app/login'));
    expect(plain.status).toBe(307);
    expect(plain.headers.get('location')).toBe('https://kith.app/');

    const safeDeepLink = await proxy(
      new NextRequest('https://kith.app/login?next=%2Ffriends%2Fabc-123'),
    );
    expect(safeDeepLink.status).toBe(307);
    expect(safeDeepLink.headers.get('location')).toBe('https://kith.app/friends/abc-123');

    const unsafe = await proxy(
      new NextRequest('https://kith.app/login?next=https%3A%2F%2Fevil.com'),
    );
    expect(unsafe.status).toBe(307);
    expect(unsafe.headers.get('location')).toBe('https://kith.app/');
  });

  it('excludes static framework assets from the proxy matcher while keeping dynamic routes matched', () => {
    expect(config.matcher).toHaveLength(1);
    expect(config.matcher[0]).toContain('_next/static');
    expect(config.matcher[0]).toContain('apple-icon\\.png');
    expect(config.matcher[0]).toContain('icons/');
  });
});
