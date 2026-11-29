/**
 * @fileoverview Unit tests for tracked mutation sequence bumping.
 */

import { describe, expect, it } from 'vitest';

import { runTrackedMutation } from '@/lib/mutation-seq';

describe('runTrackedMutation', () => {
  it('bumps the sequence before and after the task so overlapping loads are discarded', async () => {
    const seqRef = { current: 0 };
    let seqSeenByOverlappingLoad = -1;
    const result = await runTrackedMutation(seqRef, async () => {
      seqSeenByOverlappingLoad = seqRef.current;
      return 'done';
    });
    expect(result).toBe('done');
    expect(seqSeenByOverlappingLoad).toBe(1);
    expect(seqRef.current).toBe(2);
    expect(seqRef.current).not.toBe(seqSeenByOverlappingLoad);
  });

  it('still applies the trailing bump when the task throws', async () => {
    const seqRef = { current: 5 };
    await expect(
      runTrackedMutation(seqRef, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(seqRef.current).toBe(7);
  });
});
