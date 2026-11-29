/**
 * @fileoverview Mutation sequence tracking that lets in-flight list loads
 * detect (and re-queue after) local writes that overlapped them.
 */

/** Mutable counter holder compatible with React's `useRef<number>()`. */
export interface MutationSeqRef {
  current: number;
}

/**
 * Runs `task` while bumping `seqRef` both before it starts and after it
 * settles.
 *
 * A load that begins while `task` is still writing records the in-between
 * value, so the trailing bump guarantees that load is discarded and re-queued
 * instead of overwriting the mutation's optimistic UI state with data read
 * before the write committed.
 *
 * @param seqRef Counter compared by loads against their starting value.
 * @param task Local write to perform.
 * @returns The task's result.
 */
export async function runTrackedMutation<T>(
  seqRef: MutationSeqRef,
  task: () => Promise<T>,
): Promise<T> {
  seqRef.current += 1;
  try {
    return await task();
  } finally {
    seqRef.current += 1;
  }
}
