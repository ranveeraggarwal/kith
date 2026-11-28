/**
 * @fileoverview Shared accessible dialog hook managing keyboard focus trapping,
 * focus restoration, Escape dismissal, and background body scroll locking.
 */

'use client';

import type { RefObject } from 'react';
import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), ' +
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), ' +
  '[contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/** Options configuring accessible modal dialog behavior. */
export interface UseModalDialogOptions {
  isOpen: boolean;
  disabled?: boolean;
  onClose: () => void;
  containerRef: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

let activeDialogCount = 0;
let savedBodyOverflow = '';

function lockBodyScroll(): void {
  if (activeDialogCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  activeDialogCount += 1;
}

function unlockBodyScroll(): void {
  activeDialogCount = Math.max(0, activeDialogCount - 1);
  if (activeDialogCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
  }
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hasAttribute('hidden') &&
      element.getAttribute('aria-hidden') !== 'true' &&
      element.getClientRects().length > 0,
  );
}

function trapTabFocus(event: KeyboardEvent, container: HTMLElement): void {
  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || active === container || !container.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !container.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

/** Enforces WCAG modal focus trapping, focus restore, Escape, and scroll lock. */
export function useModalDialog(options: UseModalDialogOptions): void {
  const { isOpen, disabled = false, onClose, containerRef, initialFocusRef } = options;
  const onCloseRef = useRef<() => void>(onClose);
  const disabledRef = useRef<boolean>(disabled);

  useEffect(() => {
    onCloseRef.current = onClose;
    disabledRef.current = disabled;
  }, [onClose, disabled]);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockBodyScroll();
    const container = containerRef.current;
    if (container !== null && !container.contains(document.activeElement)) {
      const target = initialFocusRef?.current ?? getFocusableElements(container)[0] ?? container;
      target.focus();
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !disabledRef.current) {
        event.preventDefault();
        onCloseRef.current();
      } else if (event.key === 'Tab' && containerRef.current !== null) {
        trapTabFocus(event, containerRef.current);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      unlockBodyScroll();
      if (previousFocus !== null && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [isOpen, containerRef, initialFocusRef]);
}
