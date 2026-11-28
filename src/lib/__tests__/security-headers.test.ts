/**
 * @fileoverview Unit tests for static security headers, nonce generation,
 * safe HTTP origin parsing, and Content-Security-Policy construction.
 */

import { describe, expect, it } from 'vitest';

import {
  buildContentSecurityPolicy,
  generateCspNonce,
  getStaticSecurityHeaders,
  parseSafeHttpOrigin,
} from '@/lib/security-headers';

describe('getStaticSecurityHeaders', () => {
  it('returns all required baseline defence-in-depth headers', () => {
    const headers = getStaticSecurityHeaders();
    const map = new Map(headers.map((header) => [header.key, header.value]));

    expect(map.get('X-Frame-Options')).toBe('DENY');
    expect(map.get('X-Content-Type-Options')).toBe('nosniff');
    expect(map.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(map.get('Permissions-Policy')).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
  });
});

describe('generateCspNonce', () => {
  it('produces unique 128-bit base64 nonces', () => {
    const seen = new Set<string>();
    const base64Pattern = /^[A-Za-z0-9+/]{22}==$/;

    for (let i = 0; i < 16; i += 1) {
      const nonce = generateCspNonce();
      expect(nonce).toMatch(base64Pattern);
      seen.add(nonce);
    }
    expect(seen.size).toBe(16);
  });
});

describe('parseSafeHttpOrigin', () => {
  it('extracts normalized origins for valid http and https URLs', () => {
    expect(parseSafeHttpOrigin('https://abc-123.supabase.co')).toBe(
      'https://abc-123.supabase.co',
    );
    expect(parseSafeHttpOrigin('https://abc.supabase.co/rest/v1?x=1')).toBe(
      'https://abc.supabase.co',
    );
    expect(parseSafeHttpOrigin('http://localhost:54321')).toBe(
      'http://localhost:54321',
    );
    expect(parseSafeHttpOrigin('http://127.0.0.1:54321/')).toBe(
      'http://127.0.0.1:54321',
    );
    expect(parseSafeHttpOrigin('http://[::1]:54321')).toBe(
      'http://[::1]:54321',
    );
  });

  it('rejects empty, non-HTTP(S), malformed, or injection-bearing values', () => {
    const invalidInputs = [
      null,
      undefined,
      '',
      '   ',
      'not-a-url',
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      "https://abc.supabase.co; script-src 'unsafe-inline'",
      'https://abc.supabase.co\r\nX-Injected: 1',
      'https://abc.supabase.co https://evil.example',
      "https://x.supabase.co'unsafe-inline'",
      "https://'unsafe-inline'",
      'https://*.evil.com',
      'https://x.supabase.co"evil',
      'https://x.supabase.co`evil',
    ];

    for (const candidate of invalidInputs) {
      expect(parseSafeHttpOrigin(candidate)).toBeNull();
    }
  });
});

describe('buildContentSecurityPolicy', () => {
  it('builds a strict production CSP with per-request nonce and no unsafe-eval or upgrade-insecure-requests', () => {
    const csp = buildContentSecurityPolicy({
      nonce: 'abc123XYZ+/',
      supabaseOrigin: 'https://proj.supabase.co/storage/v1',
      isDev: false,
    });

    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain(
      "script-src 'self' 'nonce-abc123XYZ+/' 'strict-dynamic'",
    );
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain(
      "img-src 'self' data: blob: https://proj.supabase.co",
    );
    expect(csp).toContain("font-src 'self' data:");
    expect(csp).toContain("connect-src 'self' https://proj.supabase.co");
    expect(csp).not.toContain('ws:');
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('adds unsafe-eval and websocket connect sources only in dev mode', () => {
    const csp = buildContentSecurityPolicy({
      nonce: 'devNonce==',
      supabaseOrigin: null,
      isDev: true,
    });

    expect(csp).toContain(
      "script-src 'self' 'nonce-devNonce==' 'strict-dynamic' 'unsafe-eval'",
    );
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("connect-src 'self' ws: wss:");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('safely ignores malformed or injected supabaseOrigin and sanitizes nonce characters', () => {
    const csp = buildContentSecurityPolicy({
      nonce: "good' ; script-src *",
      supabaseOrigin: "https://evil.test; default-src *",
      isDev: false,
    });

    expect(csp).not.toContain('evil.test');
    expect(csp).not.toContain('default-src *');
    expect(csp).not.toContain('script-src *');
    expect(csp).toContain("img-src 'self' data: blob:;");
    expect(csp).toContain("connect-src 'self';");
  });
});
