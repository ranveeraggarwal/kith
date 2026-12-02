/**
 * @fileoverview Shared React context and SSR-safe external store for Kith's
 * display-layer privacy mode toggle persisted in sessionStorage.
 */

'use client';

import type { ReactElement, ReactNode } from 'react';
import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';

import {
  createPrivacyModeStore,
  getSafeSessionStorage,
} from '@/lib/privacy-storage';

/** Public state and actions exposed by `usePrivacyMode`. */
export interface PrivacyContextValue {
  isPrivacyMode: boolean;
  setPrivacyMode: (enabled: boolean) => void;
  togglePrivacyMode: () => void;
}

/** Props for `PrivacyProvider`. */
export interface PrivacyProviderProps {
  children: ReactNode;
}

const privacyStore = createPrivacyModeStore(() =>
  typeof window === 'undefined' ? null : getSafeSessionStorage(window),
);

function getServerPrivacySnapshot(): boolean {
  return false;
}

const DEFAULT_PRIVACY_CONTEXT: PrivacyContextValue = {
  isPrivacyMode: false,
  setPrivacyMode: () => {},
  togglePrivacyMode: () => {},
};

const PrivacyContext = createContext<PrivacyContextValue>(DEFAULT_PRIVACY_CONTEXT);

/**
 * Provides display-layer privacy mode state to all Kith routes while remaining
 * hydration-safe under Next.js App Router SSR.
 */
export function PrivacyProvider({
  children,
}: PrivacyProviderProps): ReactElement {
  const isPrivacyMode = useSyncExternalStore(
    privacyStore.subscribe,
    privacyStore.getSnapshot,
    getServerPrivacySnapshot,
  );

  const value = useMemo<PrivacyContextValue>(
    () => ({
      isPrivacyMode,
      setPrivacyMode: (enabled: boolean) => {
        privacyStore.setPrivacyMode(enabled);
      },
      togglePrivacyMode: () => {
        privacyStore.togglePrivacyMode();
      },
    }),
    [isPrivacyMode],
  );

  return (
    <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>
  );
}

/**
 * Reads Kith's current display-layer privacy mode state and toggle callbacks.
 */
export function usePrivacyMode(): PrivacyContextValue {
  return useContext(PrivacyContext);
}
