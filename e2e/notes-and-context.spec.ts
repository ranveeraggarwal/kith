/**
 * @fileoverview Opaque-box E2E tests covering Pinned Context inline editing
 * and length clamping, TipTap rich-text note CRUD, timeline chronological
 * ordering, and meetup vs. non-meetup recency invariance.
 */

import { expect } from '@playwright/test';

import { getLocalDaysAgoIso, seedLocalJournal } from './helpers';
import { test } from './runtime-sentinel';

test.describe('Pinned context, rich-text notes, and recency invariance', () => {
  test('edits, clamps length, cancels, saves, and persists pinned context', async ({
    page,
  }) => {
    await seedLocalJournal(page);
    await page.goto('/friends/demo-friend-maya');

    const pinnedCard = page.locator('#pinned-context-card');
    await expect(pinnedCard).toContainText('Partner: Sam');

    await pinnedCard.getByRole('button', { name: 'Edit context' }).click();
    const textarea = pinnedCard.locator('#pinned-context-textarea');
    await expect(textarea).toHaveAttribute('maxlength', '5000');

    await textarea.fill('P'.repeat(5_050));
    await expect(textarea).toHaveValue('P'.repeat(5_000));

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
    await seedLocalJournal(page);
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
    await seedLocalJournal(page);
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
});
