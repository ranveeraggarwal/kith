/**
 * @fileoverview Opaque-box E2E tests covering Pinned Context inline editing,
 * TipTap rich-text notes, meetup vs. non-meetup recency invariance, timeline
 * chronological ordering, draft auto-save/recovery, XSS safety, and note limits.
 */

import { expect } from '@playwright/test';

import {
  getLocalDaysAgoIso,
  pasteIntoNoteEditor,
  signInDemoUser,
} from './helpers';
import { test } from './runtime-sentinel';

test.describe('Pinned context, rich-text notes, drafts, and sanitization', () => {
  test('edits, cancels, saves, and persists pinned context with length limit', async ({
    page,
  }) => {
    await signInDemoUser(page);
    await page.goto('/friends/demo-friend-maya');

    const pinnedCard = page.locator('#pinned-context-card');
    await expect(pinnedCard).toContainText('Partner: Sam');

    await pinnedCard.getByRole('button', { name: 'Edit context' }).click();
    const textarea = pinnedCard.locator('#pinned-context-textarea');
    await expect(textarea).toHaveAttribute('maxlength', '5000');

    await textarea.fill('Temporary unsaved edit');
    await pinnedCard.getByRole('button', { name: 'Cancel' }).click();
    await expect(pinnedCard).toContainText('Partner: Sam');
    await expect(pinnedCard).not.toContainText('Temporary unsaved edit');

    await pinnedCard.getByRole('button', { name: 'Edit context' }).click();
    await textarea.fill('Partner: Sam · Peanut allergy · New apartment in Cobble Hill');
    await page.locator('#save-pinned-context-button').click();
    await expect(pinnedCard).toContainText('New apartment in Cobble Hill');

    await page.reload();
    await expect(page.locator('#pinned-context-card')).toContainText(
      'New apartment in Cobble Hill',
    );
  });

  test('creates, formats, reorders, edits, and deletes rich-text notes', async ({ page }) => {
    await signInDemoUser(page);
    await page.goto('/friends/demo-friend-devon');

    const firstDateBefore = await page.locator('article time').first().getAttribute('datetime');
    await page.locator('#toggle-note-order-button').click();
    await expect(page.locator('#toggle-note-order-button')).toContainText('Oldest first');
    const firstDateOldest = await page.locator('article time').first().getAttribute('datetime');
    expect(firstDateBefore).not.toBe(firstDateOldest);

    await page.locator('#toggle-note-order-button').click();
    await expect(page.locator('#toggle-note-order-button')).toContainText('Newest first');

    await page.locator('#add-note-fab').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const editor = page.getByRole('textbox', { name: /Note about Devon/ });
    await editor.click();

    await page.locator('#toolbar-bold-button').click();
    await expect(page.locator('#toolbar-bold-button')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.type('BoldRun');
    await page.locator('#toolbar-bold-button').click();
    await page.keyboard.type(' ');

    await page.locator('#toolbar-italic-button').click();
    await page.keyboard.type('ItalicPace');
    await page.locator('#toolbar-italic-button').click();
    await page.keyboard.type(' ');

    await page.locator('#toolbar-underline-button').click();
    await page.keyboard.type('UnderlinedGoal');
    await page.locator('#toolbar-underline-button').click();
    await page.keyboard.press('Enter');

    await page.locator('#toolbar-bullet-list-button').click();
    await page.keyboard.type('Bullet mile');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');

    await page.locator('#toolbar-ordered-list-button').click();
    await page.keyboard.type('Ordered split');

    await page.locator('#note-date-input').fill(getLocalDaysAgoIso(0));
    await page.locator('#note-save-button').click();
    await expect(dialog).toBeHidden();

    const topCard = page.locator('article').first();
    await expect(topCard.locator('strong')).toContainText('BoldRun');
    await expect(topCard.locator('em')).toContainText('ItalicPace');
    await expect(topCard.locator('u')).toContainText('UnderlinedGoal');
    await expect(topCard.locator('ul li')).toContainText('Bullet mile');
    await expect(topCard.locator('ol li')).toContainText('Ordered split');

    await topCard.getByRole('button', { name: /Edit note from/ }).click();
    await expect(dialog).toBeVisible();
    await editor.click();
    await page.keyboard.type(' EditedFinish');
    await page.locator('#note-save-button').click();
    await expect(topCard).toContainText('EditedFinish');

    await topCard.getByRole('button', { name: /Delete note from/ }).click();
    await page.locator('#confirm-delete-note-button').click();
    await expect(page.locator('article')).toHaveCount(2);
  });

  test('preserves 23 days ago recency on Priya · College when adding non-meetup notes', async ({
    page,
  }) => {
    await signInDemoUser(page);
    await page.goto('/friends/demo-friend-priya-college');

    await expect(page.getByText('23 days ago')).toBeVisible();
    await expect(page.getByText('4 notes')).toBeVisible();
    await expect(page.locator('article', { hasText: 'Note only' })).toHaveCount(1);

    await page.locator('#add-note-fab').click();
    const editor = page.getByRole('textbox', { name: /Note about Priya/ });
    await editor.click();
    await page.keyboard.type('Birthday idea: ceramic matcha whisk set');
    await page.locator('#note-date-input').fill(getLocalDaysAgoIso(0));
    await page.locator('#note-is-meetup-toggle').uncheck();
    await page.locator('#note-save-button').click();

    await expect(page.getByText('23 days ago')).toBeVisible();
    await expect(page.getByText('5 notes')).toBeVisible();
    await expect(page.locator('article', { hasText: 'Note only' })).toHaveCount(2);

    await page.locator('#back-to-home-link').click();
    const priyaCollegeRow = page.locator('ul[aria-label="Friends directory"] a', {
      hasText: 'College',
    });
    await expect(priyaCollegeRow).toContainText('23 days ago');
    await expect(priyaCollegeRow).toContainText('5 notes');
  });

  test('auto-saves drafts across full reload, supports discard, and clears after save', async ({
    page,
  }) => {
    await signInDemoUser(page);
    await page.goto('/friends/demo-friend-maya');

    await page.locator('#add-note-fab').click();
    const editor = page.getByRole('textbox', { name: /Note about Maya/ });
    await editor.click();
    await page.keyboard.type('Interrupted gallery coffee draft');
    await page.waitForTimeout(450);

    await page.getByRole('button', { name: 'Close note editor' }).click();
    await page.reload();

    await page.locator('#add-note-fab').click();
    await expect(page.getByText('Draft restored')).toBeVisible();
    await expect(editor).toContainText('Interrupted gallery coffee draft');

    await page.getByRole('button', { name: 'Discard draft' }).click();
    await expect(page.getByText('Draft restored')).toBeHidden();
    await expect(editor).not.toContainText('Interrupted gallery coffee draft');

    await editor.click();
    await page.keyboard.type('Recovered ceramic studio note');
    await page.waitForTimeout(450);
    await page.getByRole('button', { name: 'Close note editor' }).click();

    await page.locator('#add-note-fab').click();
    await expect(page.getByText('Draft restored')).toBeVisible();
    await page.locator('#note-save-button').click();
    await expect(
      page.locator('article', { hasText: 'Recovered ceramic studio note' }),
    ).toBeVisible();

    await page.locator('#add-note-fab').click();
    await expect(page.getByText('Draft restored')).toBeHidden();
  });

  test('strips XSS payloads on paste and validates empty or oversized notes', async ({ page }) => {
    await signInDemoUser(page);
    await page.goto('/friends/demo-friend-maya');

    await page.locator('#add-note-fab').click();
    const dialog = page.getByRole('dialog');

    await page.locator('#note-save-button').click();
    await expect(dialog.getByRole('alert')).toContainText('Write a note before saving.');

    const oversizedText = 'a'.repeat(100_050);
    await pasteIntoNoteEditor(page, { text: oversizedText });
    await page.locator('#note-save-button').click();
    await expect(dialog.getByRole('alert')).toContainText('100,000 characters');

    await page.getByRole('button', { name: 'Close note editor' }).click();
    await page.locator('#add-note-fab').click();
    const discardBtn = page.getByRole('button', { name: 'Discard draft' });
    if (await discardBtn.isVisible()) {
      await discardBtn.click();
    }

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
