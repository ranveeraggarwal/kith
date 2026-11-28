/**
 * @fileoverview Opaque-box E2E tests covering the seeded Home friend directory,
 * same-first-name disambiguation, persisted sort modes, instant search with
 * snippets, Friend CRUD with real PNG avatar upload, and field length limits.
 */

import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { createSamplePngBuffer, signInDemoUser } from './helpers';
import { test } from './runtime-sentinel';

async function getDisplayedFriendLabels(page: Page): Promise<string[]> {
  const rows = page.locator('ul[aria-label="Friends directory"] > li a');
  const count = await rows.count();
  const labels: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const text = await rows.nth(index).innerText();
    labels.push(text.replace(/\s+/g, ' ').trim());
  }
  return labels;
}

test.describe('Home directory, search, sorting, and friend CRUD', () => {
  test('renders seeded friends with badges, note counts, and Priya disambiguation', async ({
    page,
  }) => {
    await signInDemoUser(page);

    const directory = page.locator('ul[aria-label="Friends directory"]');
    await expect(directory.locator('li')).toHaveCount(4);

    const labels = await getDisplayedFriendLabels(page);
    expect(labels[0]).toContain('Maya');
    expect(labels[0]).toContain('Design studio');
    expect(labels[0]).toContain('Met today');
    expect(labels[0]).toContain('3 notes');

    expect(labels[1]).toContain('Devon');
    expect(labels[1]).toContain('Running club');
    expect(labels[1]).toContain('5 days ago');
    expect(labels[1]).toContain('2 notes');

    expect(labels[2]).toContain('Priya');
    expect(labels[2]).toContain('College');
    expect(labels[2]).toContain('23 days ago');
    expect(labels[2]).toContain('4 notes');

    expect(labels[3]).toContain('Priya');
    expect(labels[3]).toContain('Work');
    expect(labels[3]).toContain('No meetups yet');
    expect(labels[3]).toContain('0 notes');

    await directory.getByRole('link', { name: /Priya.*College/ }).click();
    await expect(page).toHaveURL(/\/friends\/demo-friend-priya-college$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('College');

    await page.locator('#back-to-home-link').click();
    await expect(page).toHaveURL(/\/$/);
    await directory.getByRole('link', { name: /Priya.*Work/ }).click();
    await expect(page).toHaveURL(/\/friends\/demo-friend-priya-work$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Work');
  });

  test('sorts by Most Recent, Longest Ago, and Most Notes and persists across reload', async ({
    page,
  }) => {
    await signInDemoUser(page);

    await expect(page.locator('#sort-recent-button')).toHaveAttribute('aria-pressed', 'true');
    let labels = await getDisplayedFriendLabels(page);
    expect(labels[0]).toContain('Maya');
    expect(labels[1]).toContain('Devon');
    expect(labels[2]).toContain('College');
    expect(labels[3]).toContain('Work');

    await page.locator('#sort-oldest-button').click();
    await expect(page.locator('#sort-oldest-button')).toHaveAttribute('aria-pressed', 'true');
    labels = await getDisplayedFriendLabels(page);
    expect(labels[0]).toContain('College');
    expect(labels[1]).toContain('Devon');
    expect(labels[2]).toContain('Maya');
    expect(labels[3]).toContain('Work');

    await page.locator('#sort-notes-button').click();
    await expect(page.locator('#sort-notes-button')).toHaveAttribute('aria-pressed', 'true');
    labels = await getDisplayedFriendLabels(page);
    expect(labels[0]).toContain('College');
    expect(labels[1]).toContain('Maya');
    expect(labels[2]).toContain('Devon');
    expect(labels[3]).toContain('Work');

    await page.reload();
    await expect(page.locator('#sort-notes-button')).toHaveAttribute('aria-pressed', 'true');
    labels = await getDisplayedFriendLabels(page);
    expect(labels[0]).toContain('College');
  });

  test('filters instantaneously across name, tag, pinned context, note body, and empty state', async ({
    page,
  }) => {
    await signInDemoUser(page);
    const searchInput = page.locator('#friend-search-input');
    const directory = page.locator('ul[aria-label="Friends directory"]');

    await searchInput.fill('Priya');
    await expect(directory.locator('li')).toHaveCount(2);

    await searchInput.fill('Running club');
    await expect(directory.locator('li')).toHaveCount(1);
    await expect(directory.locator('li').first()).toContainText('Devon');

    await searchInput.fill('Brooklyn');
    await expect(directory.locator('li')).toHaveCount(1);
    await expect(directory.locator('li').first()).toContainText('Maya');
    await expect(directory.locator('li').first()).toContainText('Pinned:');

    await searchInput.fill('grid battery dashboard');
    await expect(directory.locator('li')).toHaveCount(1);
    await expect(directory.locator('li').first()).toContainText('Priya');
    await expect(directory.locator('li').first()).toContainText('grid battery dashboard');

    await searchInput.fill('zzz-unmatched-query-999');
    await expect(directory).toHaveCount(0);
    await expect(page.getByText(/No matches for/)).toBeVisible();
    await page.getByRole('button', { name: 'Clear Search', exact: true }).click();
    await expect(directory.locator('li')).toHaveCount(4);
  });

  test('creates a friend with uploaded PNG avatar, edits profile, enforces limits, and deletes', async ({
    page,
  }) => {
    await signInDemoUser(page);

    await page.locator('#add-friend-button').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await expect(page.locator('#friend-first-name-input')).toHaveAttribute('maxlength', '100');
    await expect(page.locator('#friend-tag-input')).toHaveAttribute('maxlength', '100');
    await expect(page.locator('#friend-pinned-context-input')).toHaveAttribute(
      'maxlength',
      '5000',
    );

    await page.locator('#friend-save-button').click();
    const formAlert = dialog.getByRole('alert');
    await expect(formAlert).toBeVisible();
    await expect(formAlert).toContainText('First name is required');

    await page.locator('#friend-avatar-file-input').setInputFiles({
      name: 'avatar.png',
      mimeType: 'image/png',
      buffer: createSamplePngBuffer(),
    });
    await expect(dialog.locator('img')).toBeVisible();

    await page.locator('#friend-first-name-input').fill('Nadia');
    await page.locator('#friend-tag-input').fill('Pottery class');
    await page.locator('#friend-pinned-context-input').fill('Prefers oat flat whites');
    await page.locator('#friend-save-button').click();
    await expect(dialog).toBeHidden();

    const nadiaRow = page.locator('ul[aria-label="Friends directory"] a', {
      hasText: 'Nadia',
    });
    await expect(nadiaRow).toBeVisible();
    await expect(nadiaRow.locator('img')).toHaveAttribute('src', /^data:image\//);
    await nadiaRow.click();

    await expect(page.getByRole('heading', { level: 1 })).toContainText('Nadia');
    await expect(page.locator('#pinned-context-card')).toContainText('Prefers oat flat whites');

    await page.locator('#edit-friend-button').click();
    await expect(dialog).toBeVisible();
    await page.locator('#friend-tag-input').fill('Ceramics studio');
    await page.locator('#friend-save-button').click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ceramics studio');

    await page.locator('#delete-friend-button').click();
    const confirmDialog = page.getByRole('dialog');
    await expect(confirmDialog).toContainText('Delete Nadia?');
    await page.locator('#confirm-delete-friend-button').click();

    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.locator('ul[aria-label="Friends directory"] a', { hasText: 'Nadia' }),
    ).toHaveCount(0);
  });
});
