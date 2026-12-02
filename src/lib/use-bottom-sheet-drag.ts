/**
 * @fileoverview Pointer drag-to-dismiss hook and threshold logic for mobile
 * bottom sheets.
 */

'use client';

import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { useEffect, useRef } from 'react';

const MAX_DISMISS_DISTANCE_PX = 120;
const MIN_DISMISS_DISTANCE_PX = 64;
const DISMISS_HEIGHT_RATIO = 0.25;
const MIN_FLING_DISTANCE_PX = 36;
const FLING_VELOCITY_PX_PER_MS = 0.45;
const SNAP_BACK_MS = 200;
const SNAP_BACK_TRANSITION = `transform ${SNAP_BACK_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;

/** Options configuring bottom-sheet drag-to-dismiss behavior. */
export interface UseBottomSheetDragOptions {
  sheetRef: RefObject<HTMLElement | null>;
  onDismiss: () => void;
  disabled?: boolean;
}

/** Pointer event handlers bound to a bottom-sheet drag handle. */
export interface BottomSheetDragHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
}

interface ActiveDragState {
  pointerId: number;
  startY: number;
  startTime: number;
}

/**
 * Computes whether a completed downward bottom-sheet drag should dismiss the
 * sheet based on distance traveled relative to sheet height or fling velocity.
 */
export function shouldDismissBottomSheet(
  offsetY: number,
  sheetHeight: number,
  elapsedMs: number,
): boolean {
  if (offsetY <= 0) {
    return false;
  }
  const distanceThreshold = Math.min(
    MAX_DISMISS_DISTANCE_PX,
    Math.max(MIN_DISMISS_DISTANCE_PX, sheetHeight * DISMISS_HEIGHT_RATIO),
  );
  if (offsetY >= distanceThreshold) {
    return true;
  }
  const safeElapsedMs = Math.max(1, elapsedMs);
  const velocityPxPerMs = offsetY / safeElapsedMs;
  return offsetY >= MIN_FLING_DISTANCE_PX && velocityPxPerMs >= FLING_VELOCITY_PX_PER_MS;
}

function tryCapturePointer(target: HTMLElement, pointerId: number): void {
  if (typeof target.setPointerCapture !== 'function') {
    return;
  }
  try {
    target.setPointerCapture(pointerId);
  } catch {
    // Synthetic pointer events in tests may not have an active pointer to capture.
  }
}

/**
 * Binds smooth vertical pointer dragging on a bottom sheet's handle and calls
 * `onDismiss` when dragged past the distance or fling threshold.
 */
export function useBottomSheetDrag(
  options: UseBottomSheetDragOptions,
): BottomSheetDragHandlers {
  const { sheetRef, onDismiss, disabled = false } = options;
  const dragRef = useRef<ActiveDragState | null>(null);
  const snapTimeoutRef = useRef<number | null>(null);
  const onDismissRef = useRef<() => void>(onDismiss);
  const disabledRef = useRef<boolean>(disabled);

  useEffect(() => {
    onDismissRef.current = onDismiss;
    disabledRef.current = disabled;
  }, [onDismiss, disabled]);

  useEffect(() => {
    return () => {
      if (snapTimeoutRef.current !== null) {
        window.clearTimeout(snapTimeoutRef.current);
      }
    };
  }, []);

  function clearSnapTimeout(): void {
    if (snapTimeoutRef.current !== null) {
      window.clearTimeout(snapTimeoutRef.current);
      snapTimeoutRef.current = null;
    }
  }

  function resetSheetPosition(sheet: HTMLElement, animate: boolean): void {
    clearSnapTimeout();
    if (!animate) {
      sheet.style.transition = '';
      sheet.style.transform = '';
      return;
    }
    sheet.style.transition = SNAP_BACK_TRANSITION;
    sheet.style.transform = 'translateY(0)';
    snapTimeoutRef.current = window.setTimeout(() => {
      sheet.style.transition = '';
      sheet.style.transform = '';
      snapTimeoutRef.current = null;
    }, SNAP_BACK_MS);
  }

  function onPointerDown(event: ReactPointerEvent<HTMLElement>): void {
    if (disabledRef.current) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    const sheet = sheetRef.current;
    if (sheet === null) {
      return;
    }
    clearSnapTimeout();
    tryCapturePointer(event.currentTarget, event.pointerId);
    sheet.style.transition = 'none';
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startTime: performance.now(),
    };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>): void {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) {
      return;
    }
    const sheet = sheetRef.current;
    if (sheet === null) {
      return;
    }
    const offsetY = Math.max(0, event.clientY - drag.startY);
    sheet.style.transform = `translateY(${offsetY}px)`;
  }

  function onPointerUp(event: ReactPointerEvent<HTMLElement>): void {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    const sheet = sheetRef.current;
    if (sheet === null) {
      return;
    }
    const offsetY = Math.max(0, event.clientY - drag.startY);
    const elapsedMs = performance.now() - drag.startTime;
    const sheetHeight = sheet.getBoundingClientRect().height;

    if (shouldDismissBottomSheet(offsetY, sheetHeight, elapsedMs)) {
      resetSheetPosition(sheet, offsetY > 0);
      onDismissRef.current();
      return;
    }
    resetSheetPosition(sheet, offsetY > 0);
  }

  function onPointerCancel(event: ReactPointerEvent<HTMLElement>): void {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    const sheet = sheetRef.current;
    if (sheet !== null) {
      resetSheetPosition(sheet, true);
    }
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
  };
}
