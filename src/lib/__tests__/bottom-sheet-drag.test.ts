/**
 * @fileoverview Unit tests for bottom-sheet drag-to-dismiss threshold logic.
 */

import { describe, expect, it } from 'vitest';

import { shouldDismissBottomSheet } from '@/lib/use-bottom-sheet-drag';

describe('shouldDismissBottomSheet', () => {
  it('returns false for zero or upward drags', () => {
    expect(shouldDismissBottomSheet(0, 500, 100)).toBe(false);
    expect(shouldDismissBottomSheet(-80, 500, 100)).toBe(false);
  });

  it('dismisses tall sheets when dragged at least 120px downward slowly', () => {
    expect(shouldDismissBottomSheet(119, 600, 1000)).toBe(false);
    expect(shouldDismissBottomSheet(120, 600, 1000)).toBe(true);
  });

  it('dismisses short sheets using the 25% height ratio with a 64px floor', () => {
    expect(shouldDismissBottomSheet(63, 200, 1000)).toBe(false);
    expect(shouldDismissBottomSheet(64, 200, 1000)).toBe(true);
    expect(shouldDismissBottomSheet(89, 360, 1000)).toBe(false);
    expect(shouldDismissBottomSheet(90, 360, 1000)).toBe(true);
  });

  it('dismisses on a fast downward flick of at least 36px', () => {
    expect(shouldDismissBottomSheet(35, 600, 40)).toBe(false);
    expect(shouldDismissBottomSheet(40, 600, 80)).toBe(true);
    expect(shouldDismissBottomSheet(40, 600, 200)).toBe(false);
  });
});
