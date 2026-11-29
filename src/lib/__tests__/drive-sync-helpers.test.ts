/**
 * @fileoverview Unit tests for selecting intervening Drive journal revisions
 * to reconcile after a concurrent upload bumped the file version.
 */

import { describe, expect, it } from 'vitest';

import { selectSkippedRevisionIds } from '@/lib/drive/drive-sync-helpers';

describe('selectSkippedRevisionIds', () => {
  const revisions = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'];

  it('returns revisions strictly between the previous and new heads', () => {
    expect(selectSkippedRevisionIds(revisions, 'r2', 'r5')).toEqual(['r3', 'r4']);
  });

  it('returns nothing when no revision sits between the heads', () => {
    expect(selectSkippedRevisionIds(revisions, 'r4', 'r5')).toEqual([]);
    expect(selectSkippedRevisionIds(revisions, 'r5', 'r4')).toEqual([]);
  });

  it('merges everything after the previous head when the new head is not listed yet', () => {
    expect(selectSkippedRevisionIds(revisions, 'r4', 'r7')).toEqual(['r5', 'r6']);
    expect(selectSkippedRevisionIds(revisions, 'r4', null)).toEqual(['r5', 'r6']);
  });

  it('falls back to the latest revisions before the new head when the previous head is missing', () => {
    expect(selectSkippedRevisionIds(revisions, 'pruned', 'r6')).toEqual(['r3', 'r4', 'r5']);
    expect(selectSkippedRevisionIds(revisions, null, null)).toEqual(['r4', 'r5', 'r6']);
    expect(selectSkippedRevisionIds(['r1'], null, 'r1')).toEqual([]);
  });
});
