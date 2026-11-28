/**
 * @fileoverview Opaque-box E2E tests covering Light/Dark theme persistence,
 * mobile/desktop responsive overflow and touch targets, Tier 3 cross-feature
 * mutations, and Tier 4 full catch-up journal workflows in both themes.
 */

import { expect } from '@playwright/test';

import {
  assertImageDecoded,
  assertNoHorizontalOverflow,
  assertTouchTargets,
  createSamplePngBuffer,
  getDisplayedFriendLabels,
  getLocalDaysAgoIso,
  readBodyThemeColors,
  setTheme,
  signInDemoUser,
} from './helpers';
import { test } from './runtime-sentinel';

test.describe('Themes, layout invariants, cross-feature flows, and Tier 4 workloads', () => {
  test('toggles Light/Dark themes with reload persistence and satisfies layout invariants', async ({
    page,
  }) => {
    await page.goto('/login');
    await assertNoHorizontalOverflow(page);
    await assertTouchTargets(page, ['#login-email-input', '#login-submit-button']);

    await signInDemoUser(page);
    await assertNoHorizontalOverflow(page);
    await assertTouchTargets(page, [
      '#theme-toggle-button',
      '#sign-out-button',
      '#add-friend-button',
      '#friend-search-input',
      '#sort-recent-button',
      '#sort-oldest-button',
      '#sort-notes-button',
    ]);

    await setTheme(page, 'light');
    const lightColors = await readBodyThemeColors(page);

    await setTheme(page, 'dark');
    const darkColors = await readBodyThemeColors(page);
    expect(darkColors.backgroundColor).not.toBe(lightColors.backgroundColor);
    expect(darkColors.color).not.toBe(lightColors.color);

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(() => readBodyThemeColors(page)).toEqual(darkColors);

    await page.goto('/friends/demo-friend-maya');
    await assertNoHorizontalOverflow(page);
    await assertTouchTargets(page, [
      '#back-to-home-link',
      '#edit-friend-button',
      '#delete-friend-button',
      '#toggle-note-order-button',
      '#add-note-fab',
    ]);

    await page.locator('#add-note-fab').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await assertTouchTargets(page, [
      '#toolbar-bold-button',
      '#toolbar-italic-button',
      '#toolbar-underline-button',
      '#toolbar-bullet-list-button',
      '#toolbar-ordered-list-button',
    ]);
    await page.getByRole('button', { name: 'Close note editor' }).click();

    await setTheme(page, 'light');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect.poll(() => readBodyThemeColors(page)).toEqual(lightColors);
  });

  test('updates search snippets, note counts, and sort ordering after live note mutations', async ({
    page,
  }) => {
    await signInDemoUser(page);

    await page.goto('/friends/demo-friend-priya-work');
    await expect(page.getByText('No meetups yet')).toBeVisible();

    await setTheme(page, 'dark');
    await page.locator('#add-note-fab').click();
    const editor = page.getByRole('textbox', { name: /Note about Priya/ });
    await editor.click();
    await page.locator('#toolbar-bold-button').click();
    await page.keyboard.type('Shared cardamom croissant');
    await page.locator('#toolbar-bold-button').click();
    await page.keyboard.type(' after architecture sync');
    await page.locator('#note-date-input').fill(getLocalDaysAgoIso(0));
    await page.locator('#note-save-button').click();

    await expect(page.getByText('Met today')).toBeVisible();
    await expect(page.getByText('1 note')).toBeVisible();
    await setTheme(page, 'light');

    await page.locator('#back-to-home-link').click();
    await expect(page).toHaveURL(/\/$/);
    const directory = page.locator('ul[aria-label="Friends directory"]');
    await expect(directory.locator('li')).toHaveCount(4);

    // Priya · Work moved up above Devon (5d) and Priya · College (23d) in Most Recent order.
    const sortedLabels = await getDisplayedFriendLabels(page);
    const workIndex = sortedLabels.findIndex((label) => label.includes('Work'));
    const devonIndex = sortedLabels.findIndex((label) => label.includes('Devon'));
    const collegeIndex = sortedLabels.findIndex((label) => label.includes('College'));
    expect(workIndex).toBeGreaterThanOrEqual(0);
    expect(workIndex).toBeLessThan(devonIndex);
    expect(devonIndex).toBeLessThan(collegeIndex);
    expect(sortedLabels[workIndex]).toContain('Met today');
    expect(sortedLabels[workIndex]).toContain('1 note');

    await page.locator('#friend-search-input').fill('cardamom croissant');
    await expect(directory.locator('li')).toHaveCount(1);
    await expect(directory.locator('li').first()).toContainText('Work');
    await expect(directory.locator('li').first()).toContainText('cardamom croissant');

    await directory.locator('a').first().click();
    await page.locator('article').first().getByRole('button', { name: /Edit note from/ }).click();
    await editor.click();
    await page.keyboard.type(' plus pistachio tart');
    await page.locator('#note-save-button').click();

    await page.locator('#back-to-home-link').click();
    await page.locator('#friend-search-input').fill('pistachio tart');
    await expect(directory.locator('li')).toHaveCount(1);
    await expect(directory.locator('li').first()).toContainText('pistachio tart');
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`runs full Tier 4 personal catch-up journal workflow in ${theme} theme`, async ({
      page,
    }) => {
      await signInDemoUser(page, `tier4-${theme}@example.com`);
      await setTheme(page, theme);
      await assertNoHorizontalOverflow(page);

      await page.locator('#add-friend-button').click();
      await page.locator('#friend-avatar-file-input').setInputFiles({
        name: 'elena.png',
        mimeType: 'image/png',
        buffer: createSamplePngBuffer(),
      });
      await page.locator('#friend-first-name-input').fill('Elena');
      await page.locator('#friend-tag-input').fill('Book club');
      await page.locator('#friend-pinned-context-input').fill('Loves oolong tea · Architect');
      await page.locator('#friend-save-button').click();

      const elenaRow = page.locator('ul[aria-label="Friends directory"] a', {
        hasText: 'Elena',
      });
      await expect(elenaRow).toBeVisible();
      await assertImageDecoded(elenaRow.locator('img'));
      await elenaRow.click();
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Elena');
      await assertNoHorizontalOverflow(page);

      await page.locator('#add-note-fab').click();
      const editor = page.getByRole('textbox', { name: /Note about Elena/ });
      await editor.click();
      await page.locator('#toolbar-bold-button').click();
      await page.keyboard.type('Autumn dinner');
      await page.locator('#toolbar-bold-button').click();
      await page.keyboard.type(' with ');
      await page.locator('#toolbar-italic-button').click();
      await page.keyboard.type('sourdough focaccia');
      await page.locator('#toolbar-italic-button').click();
      await page.keyboard.type(' and ');
      await page.locator('#toolbar-underline-button').click();
      await page.keyboard.type('book swap');
      await page.locator('#toolbar-underline-button').click();
      await page.keyboard.press('Enter');
      await page.locator('#toolbar-bullet-list-button').click();
      await page.keyboard.type('Lend mystery novel');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await page.locator('#toolbar-ordered-list-button').click();
      await page.keyboard.type('Plan spring hike');
      await page.locator('#note-date-input').fill(getLocalDaysAgoIso(40));
      await page.locator('#note-save-button').click();

      await expect(page.getByText('40 days ago')).toBeVisible();
      await expect(page.getByText('1 note')).toBeVisible();

      await page.locator('#add-note-fab').click();
      await editor.click();
      await page.keyboard.type('Gift idea: Taiwanese high-mountain oolong sampler');
      await page.locator('#note-date-input').fill(getLocalDaysAgoIso(0));
      await page.locator('#note-is-meetup-toggle').uncheck();
      await page.locator('#note-save-button').click();

      await expect(page.getByText('40 days ago')).toBeVisible();
      await expect(page.getByText('2 notes')).toBeVisible();
      await expect(page.locator('article', { hasText: 'Note only' })).toHaveCount(1);

      const pinnedCard = page.locator('#pinned-context-card');
      await pinnedCard.getByRole('button', { name: 'Edit context' }).click();
      await pinnedCard
        .locator('#pinned-context-textarea')
        .fill('Loves oolong tea · Architect · Starting ceramics in May');
      await page.locator('#save-pinned-context-button').click();

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('#pinned-context-card')).toContainText(
        'Starting ceramics in May',
      );

      await page.locator('#back-to-home-link').click();
      await page.locator('#sort-oldest-button').click();
      const firstRow = page.locator('ul[aria-label="Friends directory"] > li').first();
      await expect(firstRow).toContainText('Elena');
      await expect(firstRow).toContainText('40 days ago');

      await page.locator('#friend-search-input').fill('sourdough focaccia');
      await expect(page.locator('ul[aria-label="Friends directory"] > li')).toHaveCount(1);
      await expect(firstRow).toContainText('sourdough focaccia');

      await firstRow.locator('a').click();
      await page.locator('article').first().getByRole('button', { name: /Edit note from/ }).click();
      await editor.click();
      await page.keyboard.type(' (ordered online)');
      await page.locator('#note-save-button').click();
      await expect(page.locator('article').first()).toContainText('(ordered online)');

      await page.locator('article').first().getByRole('button', { name: /Delete note from/ }).click();
      await page.locator('#confirm-delete-note-button').click();
      await expect(page.locator('article')).toHaveCount(1);

      await page.locator('#delete-friend-button').click();
      await page.locator('#confirm-delete-friend-button').click();
      await expect(page).toHaveURL(/\/$/);
      await expect(
        page.locator('ul[aria-label="Friends directory"] a', { hasText: 'Elena' }),
      ).toHaveCount(0);
    });
  }
});
