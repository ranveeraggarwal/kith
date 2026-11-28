/**
 * @fileoverview Shared opaque-box Playwright interaction helpers for Kith E2E
 * tests (IndexedDB seeding, theme switching, valid PNG upload buffers, local
 * date math, responsive/touch assertions, image decode checks, and paste).
 */

import { deflateSync } from 'node:zlib';

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { buildSeedJournalPayload } from './seed-data';

/** Clipboard payload passed into TipTap paste tests. */
export interface PastePayload {
  html?: string;
  text?: string;
}

/** Computed foreground and background colors read from `document.body`. */
export interface BodyThemeColors {
  backgroundColor: string;
  color: string;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildPngChunk(type: string, data: Buffer): Buffer {
  const lengthBuf = Buffer.alloc(4);
  lengthBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(computeCrc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lengthBuf, typeBuf, data, crcBuf]);
}

/**
 * Seeds Kith's local IndexedDB (`kith-local-journal-v1`) with 4 realistic
 * friends and notes relative to today's local date, then reloads `/`.
 */
export async function seedLocalJournal(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeVisible();

  const payload = buildSeedJournalPayload({
    today: getLocalDaysAgoIso(0),
    yesterday: getLocalDaysAgoIso(1),
    days5: getLocalDaysAgoIso(5),
    days12: getLocalDaysAgoIso(12),
    days23: getLocalDaysAgoIso(23),
    days35: getLocalDaysAgoIso(35),
    days60: getLocalDaysAgoIso(60),
  });

  await page.evaluate(async (seed) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = window.indexedDB.open('kith-local-journal-v1', 1);
      req.onupgradeneeded = () => {
        const idb = req.result;
        for (const [name, keyPath] of [
          ['friends', 'id'],
          ['notes', 'id'],
          ['tombstones', 'compoundKey'],
          ['avatars', 'key'],
          ['meta', 'key'],
        ] as const) {
          if (!idb.objectStoreNames.contains(name)) {
            idb.createObjectStore(name, { keyPath });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['friends', 'notes', 'tombstones'], 'readwrite');
      tx.objectStore('friends').clear();
      tx.objectStore('notes').clear();
      tx.objectStore('tombstones').clear();
      for (const friend of seed.friends) {
        tx.objectStore('friends').put(friend);
      }
      for (const note of seed.notes) {
        tx.objectStore('notes').put(note);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, payload);

  await page.reload();
  await expect(page.locator('ul[aria-label="Friends directory"] > li')).toHaveCount(4);
}

/**
 * Switches the UI to the desired theme via `#theme-toggle-button`.
 *
 * @param page Active Playwright page displaying the header.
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

/** Reads the computed `backgroundColor` and `color` of `document.body`. */
export async function readBodyThemeColors(page: Page): Promise<BodyThemeColors> {
  return page.evaluate(() => {
    const styles = window.getComputedStyle(document.body);
    return { backgroundColor: styles.backgroundColor, color: styles.color };
  });
}

/** Reads normalized visible row labels in the Home friends directory. */
export async function getDisplayedFriendLabels(page: Page): Promise<string[]> {
  const rows = page.locator('ul[aria-label="Friends directory"] > li a');
  const count = await rows.count();
  const labels: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const text = await rows.nth(index).innerText();
    labels.push(text.replace(/\s+/g, ' ').trim());
  }
  return labels;
}

/** Returns a structurally valid 4x4 terracotta RGB PNG for avatar uploads. */
export function createSamplePngBuffer(): Buffer {
  const width = 4;
  const height = 4;
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 2;

  const rowStride = 1 + width * 3;
  const scanlines = Buffer.alloc(height * rowStride);
  for (let row = 0; row < height; row += 1) {
    const rowStart = row * rowStride;
    scanlines[rowStart] = 0;
    for (let col = 0; col < width; col += 1) {
      const px = rowStart + 1 + col * 3;
      scanlines[px] = 180;
      scanlines[px + 1] = 76;
      scanlines[px + 2] = 49;
    }
  }

  return Buffer.concat([
    PNG_SIGNATURE,
    buildPngChunk('IHDR', ihdrData),
    buildPngChunk('IDAT', deflateSync(scanlines)),
    buildPngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Computes a local-timezone calendar date offset by `daysAgo` in `YYYY-MM-DD`. */
export function getLocalDaysAgoIso(daysAgo: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Asserts the current document has zero horizontal overflow. */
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

/** Asserts every specified visible control satisfies the 44px touch-target floor. */
export async function assertTouchTargets(
  page: Page,
  selectors: readonly string[],
): Promise<void> {
  for (const selector of selectors) {
    const locator = page.locator(selector);
    await expect(locator).toBeVisible();
    await expect
      .poll(
        async () => {
          const box = await locator.boundingBox();
          return box !== null ? Math.min(box.width, box.height) : 0;
        },
        { message: `Expected >= 44x44px touch target for ${selector}` },
      )
      .toBeGreaterThanOrEqual(44);
  }
}

/** Asserts an `<img>` element is visible and decoded with non-zero dimensions. */
export async function assertImageDecoded(image: Locator): Promise<void> {
  await expect(image).toBeVisible();
  await expect
    .poll(async () =>
      image.evaluate((element) => {
        if (!(element instanceof HTMLImageElement)) {
          return false;
        }
        return element.complete && element.naturalWidth > 0 && element.naturalHeight > 0;
      }),
    )
    .toBe(true);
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
  payload: PastePayload,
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
