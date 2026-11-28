/**
 * @fileoverview Runtime hygiene sentinel and auto-attached Playwright test
 * fixture verifying zero console errors, zero uncaught page errors, zero CSP
 * violations, and zero unexpected HTTP >= 400 responses on every E2E test.
 */

import { expect, test as base } from '@playwright/test';
import type { Page } from '@playwright/test';

/** Captured CSP violation summary reported by the browser. */
export interface CspViolationRecord {
  effectiveDirective: string;
  blockedUri: string;
}

/** Runtime hygiene sentinel attached automatically to every E2E page. */
export interface RuntimeSentinel {
  assertClean: () => Promise<void>;
}

interface E2eFixtures {
  sentinel: RuntimeSentinel;
}

const CSP_STORAGE_KEY = '__kith_e2e_csp_violations';

function isCspViolationRecord(value: unknown): value is CspViolationRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const hasDirective =
    'effectiveDirective' in value && typeof value.effectiveDirective === 'string';
  const hasUri = 'blockedUri' in value && typeof value.blockedUri === 'string';
  return hasDirective && hasUri;
}

async function readCspViolations(page: Page): Promise<CspViolationRecord[]> {
  const rawJson = await page
    .evaluate((key) => {
      try {
        return window.sessionStorage.getItem(key);
      } catch {
        return null;
      }
    }, CSP_STORAGE_KEY)
    .catch(() => null);
  if (rawJson === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed.filter(isCspViolationRecord) : [];
  } catch {
    return [];
  }
}

async function registerCspListener(page: Page): Promise<void> {
  await page.addInitScript((storageKey) => {
    document.addEventListener('securitypolicyviolation', (event) => {
      try {
        const existingRaw = window.sessionStorage.getItem(storageKey);
        const existing: unknown = existingRaw !== null ? JSON.parse(existingRaw) : [];
        const list = Array.isArray(existing) ? existing : [];
        list.push({
          effectiveDirective: event.effectiveDirective,
          blockedUri: event.blockedURI,
        });
        window.sessionStorage.setItem(storageKey, JSON.stringify(list));
      } catch {
        // Ignore storage failures on opaque origins.
      }
    });
  }, CSP_STORAGE_KEY);
}

/**
 * Attaches runtime listeners for HTTP >= 400 responses, console errors, page
 * errors, and CSP violations on a Playwright page.
 *
 * @param page Target Playwright page instance.
 */
export async function attachRuntimeSentinel(page: Page): Promise<RuntimeSentinel> {
  const httpFailures: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  await registerCspListener(page);

  page.on('response', (response) => {
    const status = response.status();
    if (status >= 400) {
      httpFailures.push(`${status} ${response.url()}`);
    }
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  return {
    assertClean: async (): Promise<void> => {
      const cspViolations = await readCspViolations(page);
      expect(httpFailures, 'Expected zero unexpected HTTP >= 400 responses').toEqual([]);
      expect(consoleErrors, 'Expected zero console.error messages').toEqual([]);
      expect(pageErrors, 'Expected zero uncaught pageerror exceptions').toEqual([]);
      expect(cspViolations, 'Expected zero CSP violations').toEqual([]);
    },
  };
}

/** Playwright test fixture with automatic global runtime invariant checks. */
export const test = base.extend<E2eFixtures>({
  sentinel: [
    async ({ page }, provideFixture) => {
      const sentinel = await attachRuntimeSentinel(page);
      await provideFixture(sentinel);
      await sentinel.assertClean();
    },
    { auto: true },
  ],
});
