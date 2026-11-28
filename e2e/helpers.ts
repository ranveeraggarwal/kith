/**
 * @fileoverview Shared opaque-box Playwright interaction helpers for Kith E2E
 * tests (simulated login, theme switching, real PNG upload buffers, local date
 * math, responsive overflow checks, touch-target assertions, and paste events).
 */

import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVR4nGNgGAWjYBQAAAEAAQHB4m4VAAAAAElFTkSuQmCC';

/**
 * Signs in via Kith's Local Preview Mode simulated Magic Link flow.
 *
 * @param page Active Playwright page.
 * @param email Email address to enter on `/login`.
 * @param expectedUrl Pattern the post-login URL must match.
 */
export async function signInDemoUser(
  page: Page,
  email: string = 'journal@example.com',
  expectedUrl: RegExp = /\/$/,
): Promise<void> {
  if (!page.url().includes('/login')) {
    await page.goto('/login');
  }
  await expect(page.locator('#login-email-input')).toBeVisible();
  await page.locator('#login-email-input').fill(email);
  await page.locator('#login-submit-button').click();
  await expect(page.locator('#demo-magic-link-button')).toBeVisible();
  await page.locator('#demo-magic-link-button').click();
  await expect(page).toHaveURL(expectedUrl);
}

/**
 * Switches the UI to the desired theme via `#theme-toggle-button`.
 *
 * @param page Authenticated Playwright page displaying the header.
 * @param targetTheme Target theme (`'light'` or `'dark'`).
 */
export async function setTheme(
  page: Page,
  targetTheme: 'light' | 'dark',
): Promise<void> {
  const current = await page.evaluate(
    () => document.documentElement.getAttribute('data-theme'),
  );
  if (current !== targetTheme) {
    await page.locator('#theme-toggle-button').click();
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', targetTheme);
}

/** Returns a valid 4x4 PNG buffer suitable for real canvas avatar uploads. */
export function createSamplePngBuffer(): Buffer {
  return Buffer.from(VALID_PNG_BASE64, 'base64');
}

/**
 * Computes a local-timezone calendar date offset by `daysAgo` in `YYYY-MM-DD`.
 *
 * @param daysAgo Number of days before today.
 */
export function getLocalDaysAgoIso(daysAgo: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Asserts the current document has zero horizontal overflow.
 *
 * @param page Active Playwright page.
 */
export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

/**
 * Asserts every specified visible control satisfies the 44px touch-target floor.
 *
 * @param page Active Playwright page.
 * @param selectors CSS selectors of interactive elements to measure.
 */
export async function assertTouchTargets(
  page: Page,
  selectors: readonly string[],
): Promise<void> {
  for (const selector of selectors) {
    const locator = page.locator(selector);
    await expect(locator).toBeVisible();
    const box = await locator.boundingBox();
    expect(box, `Expected bounding box for ${selector}`).not.toBeNull();
    if (box !== null) {
      expect(box.height, `Expected height >= 44px for ${selector}`).toBeGreaterThanOrEqual(44);
      expect(box.width, `Expected width >= 44px for ${selector}`).toBeGreaterThanOrEqual(44);
    }
  }
}

/**
 * Pastes raw HTML or plain text into the focused TipTap editor using a genuine
 * DOM ClipboardEvent paste so browser sanitization and length checks execute.
 *
 * @param page Active Playwright page with TipTap editor visible.
 * @param payload Clipboard data (`html` and/or `text`).
 */
export async function pasteIntoNoteEditor(
  page: Page,
  payload: { html?: string; text?: string },
): Promise<void> {
  const editor = page.getByRole('textbox', { name: /Note about/ });
  await editor.click();
  await editor.evaluate((element, data) => {
    const clipboardData = new DataTransfer();
    if (typeof data.html === 'string') {
      clipboardData.setData('text/html', data.html);
    }
    if (typeof data.text === 'string') {
      clipboardData.setData('text/plain', data.text);
    }
    const event = new ClipboardEvent('paste', {
      clipboardData,
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(event);
  }, payload);
}
