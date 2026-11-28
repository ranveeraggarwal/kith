/**
 * @fileoverview Opaque-box E2E tests covering debounced note draft auto-save
 * across direct page reloads, draft discard/clear semantics, oversized note
 * validation, and XSS paste sanitization.
 */

import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { pasteIntoNoteEditor, seedLocalJournal } from './helpers';
import { test } from './runtime-sentinel';

async function readNewNoteDraft(page: Page, friendId: string): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), `kith:draft:${friendId}:new`);
}

test.describe('Note draft auto-save, validation, and XSS sanitization', () => {
  test('debounces draft auto-save across direct reload, discards, and clears after save', async ({
    page,
  }) => {
    await seedLocalJournal(page);
    await page.goto('/friends/demo-friend-maya');

    await page.locator('#add-note-fab').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const editor = page.getByRole('textbox', { name: /Note about Maya/ });
    await editor.click();
    await page.keyboard.type('Interrupted gallery coffee draft');

    await expect
      .poll(() => readNewNoteDraft(page, 'demo-friend-maya'))
      .toContain('Interrupted gallery coffee draft');

    // Reload directly without clicking Close to prove the 300ms debounce persisted it.
    await page.reload();

    await page.locator('#add-note-fab').click();
    await expect(dialog).toBeVisible();
    await expect(page.getByText('Draft restored')).toBeVisible();
    await expect(editor).toContainText('Interrupted gallery coffee draft');

    await page.getByRole('button', { name: 'Discard draft' }).click();
    await expect(page.getByText('Draft restored')).toBeHidden();
    await expect(editor).not.toContainText('Interrupted gallery coffee draft');
    await expect.poll(() => readNewNoteDraft(page, 'demo-friend-maya')).toBeNull();

    await editor.click();
    await page.keyboard.type('Recovered ceramic studio note');
    await expect
      .poll(() => readNewNoteDraft(page, 'demo-friend-maya'))
      .toContain('Recovered ceramic studio note');

    await page.reload();
    await page.locator('#add-note-fab').click();
    await expect(dialog).toBeVisible();
    await expect(page.getByText('Draft restored')).toBeVisible();
    await page.locator('#note-save-button').click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator('article', { hasText: 'Recovered ceramic studio note' }),
    ).toBeVisible();
    await expect.poll(() => readNewNoteDraft(page, 'demo-friend-maya')).toBeNull();

    await page.locator('#add-note-fab').click();
    await expect(dialog).toBeVisible();
    await expect(page.getByText('Draft restored')).toBeHidden();
  });

  test('strips XSS payloads on paste and validates empty or oversized notes', async ({ page }) => {
    await seedLocalJournal(page);
    await page.goto('/friends/demo-friend-maya');

    await page.locator('#add-note-fab').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await page.locator('#note-save-button').click();
    await expect(dialog.getByRole('alert')).toContainText('Write a note before saving.');

    const oversizedText = 'a'.repeat(100_050);
    await pasteIntoNoteEditor(page, { text: oversizedText });
    await page.locator('#note-save-button').click();
    await expect(dialog.getByRole('alert')).toContainText('100,000 characters');

    await page.getByRole('button', { name: 'Close note editor' }).click();
    await expect(dialog).toBeHidden();
    await page.locator('#add-note-fab').click();
    await expect(dialog).toBeVisible();
    const discardBtn = page.getByRole('button', { name: 'Discard draft' });
    await expect(discardBtn).toBeVisible();
    await discardBtn.click();

    const maliciousHtml =
      '<script>window.name = "XSS_EXECUTED";</script>' +
      '<img src="x" onerror="window.name = \'XSS_EXECUTED\'">' +
      '<p onclick="window.name = \'XSS_EXECUTED\'"><strong>Safe</strong> catch-up summary</p>';
    await pasteIntoNoteEditor(page, { html: maliciousHtml, text: 'Safe catch-up summary' });
    await page.locator('#note-save-button').click();
    await expect(dialog).toBeHidden();

    const windowName = await page.evaluate(() => window.name);
    expect(windowName).not.toBe('XSS_EXECUTED');

    const savedProse = page.locator('article .note-prose', {
      hasText: 'Safe catch-up summary',
    });
    await expect(savedProse).toBeVisible();
    const dangerousCount = await savedProse.evaluate(
      (node) => node.querySelectorAll('script, img, [onclick], [onerror]').length,
    );
    expect(dangerousCount).toBe(0);
  });
});
