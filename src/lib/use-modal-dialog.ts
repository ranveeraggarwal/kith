/**
 * @fileoverview Shared accessible dialog hook managing an ordered modal stack,
 * `inert` background isolation on `.app-root`, keyboard focus trapping, focus
 * restoration, Escape dismissal, and body scroll locking.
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
  disableEscape?: boolean;
  skipInitialFocus?: boolean;
  onClose: () => void;
  containerRef: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

const modalStack: symbol[] = [];
let savedBodyOverflow = '';

function setAppRootInert(inert: boolean): void {
  if (typeof document === 'undefined') {
    return;
  }
  const appRoot = document.querySelector('.app-root');
  if (!(appRoot instanceof HTMLElement)) {
    return;
  }
  if (inert) {
    appRoot.setAttribute('inert', '');
  } else {
    appRoot.removeAttribute('inert');
  }
}

function pushModalToStack(token: symbol): void {
  if (modalStack.length === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setAppRootInert(true);
  }
  modalStack.push(token);
}

function removeModalFromStack(token: symbol): void {
  const index = modalStack.lastIndexOf(token);
  if (index >= 0) {
    modalStack.splice(index, 1);
  }
  if (modalStack.length === 0) {
    document.body.style.overflow = savedBodyOverflow;
    setAppRootInert(false);
  }
}

function isTopOfStack(token: symbol): boolean {
  return modalStack.length > 0 && modalStack[modalStack.length - 1] === token;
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

/** Enforces WCAG modal stack focus trapping, `inert` background, focus restore, and Escape. */
export function useModalDialog(options: UseModalDialogOptions): void {
  const {
    isOpen,
    disabled = false,
    disableEscape = false,
    skipInitialFocus = false,
    onClose,
    containerRef,
    initialFocusRef,
  } = options;
  const onCloseRef = useRef<() => void>(onClose);
  const disabledRef = useRef<boolean>(disabled);
  const disableEscapeRef = useRef<boolean>(disableEscape);

  useEffect(() => {
    onCloseRef.current = onClose;
    disabledRef.current = disabled;
    disableEscapeRef.current = disableEscape;
  }, [onClose, disabled, disableEscape]);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const token = Symbol('kith-modal');
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pushModalToStack(token);

    const container = containerRef.current;
    if (!skipInitialFocus && container !== null && !container.contains(document.activeElement)) {
      const target = initialFocusRef?.current ?? getFocusableElements(container)[0] ?? container;
      target.focus();
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (!isTopOfStack(token)) {
        return;
      }
      if (event.key === 'Escape' && !disabledRef.current && !disableEscapeRef.current) {
        event.preventDefault();
        onCloseRef.current();
      } else if (event.key === 'Tab' && containerRef.current !== null) {
        trapTabFocus(event, containerRef.current);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      removeModalFromStack(token);
      if (previousFocus !== null && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [isOpen, skipInitialFocus, containerRef, initialFocusRef]);
}
