/**
 * @fileoverview Unit tests for static HTTP security headers, per-request CSP
 * nonces, Google API connect-src allowance, and origin sanitization.
 */

import { describe, expect, it } from 'vitest';

import { GOOGLE_API_ORIGIN } from '@/lib/google-auth/config';
import {
  buildContentSecurityPolicy,
  generateCspNonce,
  getStaticSecurityHeaders,
  parseSafeHttpOrigin,
} from '@/lib/security-headers';

describe('security headers and CSP builder', () => {
  it('returns defence-in-depth static security headers', () => {
    const headers = Object.fromEntries(
      getStaticSecurityHeaders().map((entry) => [entry.key, entry.value]),
    );
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(headers['Permissions-Policy']).toContain('camera=()');
  });

  it('generates distinct random base64 CSP nonces', () => {
    const first = generateCspNonce();
    const second = generateCspNonce();
    expect(first.length).toBeGreaterThanOrEqual(20);
    expect(first).not.toBe(second);
  });

  it('sanitizes HTTP(S) origins and rejects header-injection or non-HTTP schemes', () => {
    expect(parseSafeHttpOrigin('https://www.googleapis.com/drive/v3')).toBe(GOOGLE_API_ORIGIN);
    expect(parseSafeHttpOrigin('http://localhost:3000/test')).toBe('http://localhost:3000');
    expect(parseSafeHttpOrigin('javascript:alert(1)')).toBeNull();
    expect(parseSafeHttpOrigin('https://ok.com; script-src *')).toBeNull();
    expect(parseSafeHttpOrigin('')).toBeNull();
  });

  it('builds strict production CSP allowing Google API connect-src and blob/data images', () => {
    const csp = buildContentSecurityPolicy({
      nonce: 'testNonce123',
      isDev: false,
      upgradeInsecure: true,
    });
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'nonce-testNonce123' 'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain(`connect-src 'self' ${GOOGLE_API_ORIGIN}`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('includes dev-only unsafe-eval and websocket allowances in development mode', () => {
    const csp = buildContentSecurityPolicy({ nonce: 'devNonce', isDev: true });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain('ws: wss:');
  });
});
