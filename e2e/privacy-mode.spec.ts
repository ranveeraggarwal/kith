/**
 * @fileoverview Opaque-box E2E tests verifying Kith's display-layer privacy
 * mode toggle: deterministic text/HTML scrambling, avatar photo hiding with
 * scrambled initials, read-only guards, sessionStorage persistence across
 * navigation and reloads, and zero mutation of stored IndexedDB data.
 */

import { expect } from '@playwright/test';

import {
  assertImageDecoded,
  assertNoHorizontalOverflow,
  assertTouchTargets,
  createSamplePngBuffer,
  getLocalDaysAgoIso,
  seedLocalJournal,
  setTheme,
} from './helpers';
import { test } from './runtime-sentinel';

test.describe('Display-layer privacy mode toggle', () => {
  test('scrambles names, notes, and avatars, enforces read-only mode, persists across reload, and restores intact', async ({
    page,
  }) => {
    await seedLocalJournal(page);

    // Create a friend with an uploaded avatar photo, tag, pinned context, and rich-text note.
    await page.locator('#add-friend-button').click();
    await page.locator('#friend-avatar-file-input').setInputFiles({
      name: 'alex.png',
      mimeType: 'image/png',
      buffer: createSamplePngBuffer(),
    });
    await page.locator('#friend-first-name-input').fill('Alex');
    await page.locator('#friend-tag-input').fill('Running club');
    await page
      .locator('#friend-pinned-context-input')
      .fill('Training for autumn marathon');
    await page.locator('#friend-save-button').click();

    const alexRow = page.locator('ul[aria-label="Friends directory"] a', {
      hasText: 'Alex',
    });
    await expect(alexRow).toBeVisible();
    await assertImageDecoded(alexRow.locator('img'));

    // Add a formatted note on Alex's profile.
    await alexRow.click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Alex');
    await page.locator('#add-note-fab').click();
    const editor = page.getByRole('textbox', { name: /Note about Alex/ });
    await editor.click();
    await page.locator('#toolbar-bold-button').click();
    await page.keyboard.type('Espresso');
    await page.locator('#toolbar-bold-button').click();
    await page.keyboard.type(' after 10k trail run');
    await page.locator('#note-date-input').fill(getLocalDaysAgoIso(0));
    await page.locator('#note-save-button').click();
    await expect(page.locator('article').first()).toContainText('Espresso');

    // Return to Home and enter a search query before enabling privacy mode.
    await page.locator('#back-to-home-link').click();
    await expect(page).toHaveURL(/\/$/);
    await page.locator('#friend-search-input').fill('Alex');
    await expect(page.locator('ul[aria-label="Friends directory"] > li')).toHaveCount(1);

    // Verify toggle touch target, capture main layout position, and turn privacy mode ON.
    const privacyToggle = page.locator('#privacy-toggle-button');
    await assertTouchTargets(page, ['#privacy-toggle-button']);
    await expect(privacyToggle).toHaveAttribute('aria-pressed', 'false');
    const mainTopBefore = (await page.locator('main').boundingBox())?.y ?? 0;

    await privacyToggle.click();
    await expect(privacyToggle).toHaveAttribute('aria-pressed', 'true');
    const privacyHint = page.locator('#privacy-readonly-hint');
    await expect(privacyHint).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // Toggling privacy mode must not shift page layout, and banner sits at the bottom.
    const mainTopAfter = (await page.locator('main').boundingBox())?.y ?? 0;
    expect(Math.abs(mainTopAfter - mainTopBefore)).toBeLessThanOrEqual(1);
    const viewport = page.viewportSize();
    const hintBox = await privacyHint.boundingBox();
    expect(hintBox).not.toBeNull();
    if (viewport !== null && hintBox !== null) {
      expect(hintBox.y).toBeGreaterThan(viewport.height * 0.75);
    }

    // Verify search is disabled and pre-existing query is hidden (all 5 friends shown).
    const searchInput = page.locator('#friend-search-input');
    await expect(searchInput).toBeDisabled();
    await expect(searchInput).toHaveValue('');
    await expect(page.locator('ul[aria-label="Friends directory"] > li')).toHaveCount(5);

    // Verify real names/tags and avatar photos are hidden on Home.
    const directory = page.locator('ul[aria-label="Friends directory"]');
    await expect(directory).not.toContainText('Alex');
    await expect(directory).not.toContainText('Running club');
    await expect(directory.locator('img')).toHaveCount(0);

    // Verify recency badge, note count, and sort buttons remain unscrambled and functional.
    await expect(directory).toContainText('Met today');
    await expect(directory).toContainText('1 note');
    await expect(page.locator('#add-friend-button')).toBeDisabled();
    await page.locator('#sort-oldest-button').click();
    await expect(page.locator('#sort-oldest-button')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#sort-recent-button').click();

    // Capture scrambled name of the top row (Alex, met today) to confirm consistency on Detail.
    const firstRowLink = directory.locator('a').first();
    const scrambledRowName = (await firstRowLink.textContent()) ?? '';
    expect(scrambledRowName).not.toContain('Alex');
    expect(scrambledRowName).toContain('Met today');

    // Navigate to Detail page and verify sessionStorage persistence + reload persistence.
    await firstRowLink.click();
    await expect(page).toHaveURL(/\/friends\//);
    await expect(privacyToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#privacy-readonly-hint')).toBeVisible();

    const detailHeading = (await page.getByRole('heading', { level: 1 }).textContent()) ?? '';
    expect(detailHeading).not.toContain('Alex');
    expect(detailHeading).not.toContain('Running club');
    const firstScrambledWord = detailHeading.split(' · ')[0]?.trim() ?? '';
    expect(firstScrambledWord.length).toBe(4);
    expect(scrambledRowName).toContain(firstScrambledWord);

    // Reload and confirm privacy mode stays ON in sessionStorage.
    await page.reload();
    await expect(privacyToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { level: 1 })).not.toContainText('Alex');

    // Verify avatar photo hidden, pinned context & rich-text note scrambled while preserving <strong>.
    await expect(page.locator('section[aria-label="Friend profile"] img')).toHaveCount(0);
    const pinnedCard = page.locator('#pinned-context-card');
    await expect(pinnedCard).not.toContainText('Training for autumn marathon');
    await pinnedCard.locator('p').click();
    await expect(page.locator('#pinned-context-textarea')).toHaveCount(0);

    const firstNote = page.locator('article').first();
    await expect(firstNote).not.toContainText('Espresso');
    await expect(firstNote).not.toContainText('trail run');
    await expect(firstNote.locator('strong')).toHaveCount(1);
    await expect(firstNote.locator('strong')).not.toContainText('Espresso');

    // Verify all mutating controls are disabled while order toggle stays enabled.
    await expect(page.locator('#edit-friend-button')).toBeDisabled();
    await expect(page.locator('#delete-friend-button')).toBeDisabled();
    await expect(pinnedCard.getByRole('button', { name: 'Edit context' })).toBeDisabled();
    await expect(page.locator('#add-note-fab')).toBeDisabled();
    await expect(
      firstNote.getByRole('button', { name: /Edit note from/ }),
    ).toBeDisabled();
    await expect(
      firstNote.getByRole('button', { name: /Delete note from/ }),
    ).toBeDisabled();
    await page.locator('#toggle-note-order-button').click();
    await expect(page.locator('#toggle-note-order-button')).toContainText('Oldest first');

    // Check dark theme layout with privacy mode ON.
    await setTheme(page, 'dark');
    await assertNoHorizontalOverflow(page);

    // Turn privacy mode OFF and verify original data restores intact.
    await privacyToggle.click();
    await expect(privacyToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#privacy-readonly-hint')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Alex');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Running club');
    await assertImageDecoded(page.locator('section[aria-label="Friend profile"] img'));
    await expect(pinnedCard).toContainText('Training for autumn marathon');
    await expect(firstNote.locator('strong')).toContainText('Espresso');
    await expect(page.locator('#edit-friend-button')).toBeEnabled();
    await expect(page.locator('#add-note-fab')).toBeEnabled();

    // Toggling privacy mode ON while actively inline-editing PinnedContextCard exits edit mode.
    await pinnedCard.getByRole('button', { name: 'Edit context' }).click();
    await expect(page.locator('#pinned-context-textarea')).toBeVisible();
    await privacyToggle.click();
    await expect(page.locator('#pinned-context-textarea')).toHaveCount(0);
    await expect(pinnedCard).not.toContainText('Training for autumn marathon');
  });
});
