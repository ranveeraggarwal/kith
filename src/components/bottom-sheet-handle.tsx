/**
 * @fileoverview Interactive drag handle rendered at the top of mobile bottom
 * sheets to support pulling a sheet downward to dismiss it.
 */

'use client';

import type { ReactElement, RefObject } from 'react';

import { useBottomSheetDrag } from '@/lib/use-bottom-sheet-drag';

/** Props for the BottomSheetHandle component. */
export interface BottomSheetHandleProps {
  sheetRef: RefObject<HTMLElement | null>;
  onDismiss: () => void;
  disabled?: boolean;
}

/**
 * Renders the top grab pill on mobile bottom sheets and binds pointer
 * drag-to-dismiss gestures onto the referenced sheet element.
 */
export function BottomSheetHandle({
  sheetRef,
  onDismiss,
  disabled = false,
}: BottomSheetHandleProps): ReactElement {
  const dragHandlers = useBottomSheetDrag({
    sheetRef,
    onDismiss,
    disabled,
  });

  return (
    <div
      className="modal-sheet-handle"
      data-sheet-handle="true"
      aria-hidden="true"
      {...dragHandlers}
    >
      <span className="modal-sheet-handle-bar" />
    </div>
  );
}
