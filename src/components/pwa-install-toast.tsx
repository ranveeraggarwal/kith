/**
 * @fileoverview Non-intrusive bottom toast prompting browser visitors to install
 * Kith as a standalone PWA via Chromium's `beforeinstallprompt` flow or iOS
 * Safari's Share → Add to Home Screen instructions.
 */

'use client';

import { Download, Share, X } from 'lucide-react';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';

import type {
  BeforeInstallPromptEvent,
  InstallPromptMode,
} from '@/lib/pwa-install';
import {
  getSafeLocalStorage,
  isBeforeInstallPromptEvent,
  isInstallPromptDismissed,
  isIosSafariEnvironment,
  isStandaloneDisplayMode,
  persistInstallPromptDismissed,
} from '@/lib/pwa-install';

import styles from './pwa-install-toast.module.css';

const IOS_PROMPT_DELAY_MS = 1200;

/**
 * Listens globally for PWA install eligibility and displays a compact,
 * dismissible bottom toast when the app is not yet installed.
 */
export function PwaInstallToast(): ReactElement | null {
  const pathname = usePathname();
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const [promptMode, setPromptMode] = useState<InstallPromptMode | null>(null);
  const [isPrompting, setIsPrompting] = useState<boolean>(false);

  useEffect(() => {
    if (isStandaloneDisplayMode(window)) {
      return;
    }

    let iosTimerId: number | null = null;

    function clearIosTimer(): void {
      if (iosTimerId !== null) {
        window.clearTimeout(iosTimerId);
        iosTimerId = null;
      }
    }

    function handleBeforeInstallPrompt(event: Event): void {
      if (!isBeforeInstallPromptEvent(event)) {
        return;
      }
      event.preventDefault();
      deferredPromptRef.current = event;
      clearIosTimer();

      if (
        isStandaloneDisplayMode(window) ||
        isInstallPromptDismissed(getSafeLocalStorage(window))
      ) {
        return;
      }
      setPromptMode('native');
    }

    function handleAppInstalled(): void {
      clearIosTimer();
      deferredPromptRef.current = null;
      setPromptMode(null);
      setIsPrompting(false);
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    const isIosSafari = isIosSafariEnvironment({
      userAgent: window.navigator.userAgent,
      maxTouchPoints: window.navigator.maxTouchPoints ?? 0,
      isStandalone: false,
    });
    if (isIosSafari && !isInstallPromptDismissed(getSafeLocalStorage(window))) {
      iosTimerId = window.setTimeout(() => {
        if (
          deferredPromptRef.current === null &&
          !isStandaloneDisplayMode(window) &&
          !isInstallPromptDismissed(getSafeLocalStorage(window))
        ) {
          setPromptMode('ios-safari');
        }
      }, IOS_PROMPT_DELAY_MS);
    }

    return () => {
      clearIosTimer();
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  if (promptMode === null) {
    return null;
  }

  async function handleInstallClick(): Promise<void> {
    const promptEvent = deferredPromptRef.current;
    if (promptEvent === null || isPrompting) {
      return;
    }

    setIsPrompting(true);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'dismissed') {
        persistInstallPromptDismissed(getSafeLocalStorage(window));
      }
    } catch {
      // Close quietly if the browser rejects a stale or cancelled prompt.
    } finally {
      deferredPromptRef.current = null;
      setPromptMode(null);
      setIsPrompting(false);
    }
  }

  function handleDismissClick(): void {
    persistInstallPromptDismissed(getSafeLocalStorage(window));
    setPromptMode(null);
  }

  const isFriendDetailRoute = pathname.startsWith('/friends/');
  const toastClassName = isFriendDetailRoute
    ? `${styles.toast} ${styles.toastAboveFab}`
    : styles.toast;

  return (
    <aside
      id="pwa-install-toast"
      className={toastClassName}
      role="status"
      aria-live="polite"
      aria-label="Install Kith app"
    >
      <Image
        src="/icons/icon-192.png"
        alt=""
        width={36}
        height={36}
        className={styles.appIcon}
        aria-hidden="true"
      />

      <div className={styles.copy}>
        <p className={styles.title}>
          {promptMode === 'native' ? 'Install Kith' : 'Add Kith to Home Screen'}
        </p>
        {promptMode === 'native' ? (
          <p className={styles.subtitle}>Keep your journal one tap away.</p>
        ) : (
          <p className={styles.subtitle}>
            <span>Tap</span>
            <Share
              size={14}
              strokeWidth={2.2}
              className={styles.shareIcon}
              aria-hidden="true"
            />
            <span>Share, then Add to Home Screen.</span>
          </p>
        )}
      </div>

      <div className={styles.actions}>
        {promptMode === 'native' ? (
          <button
            id="pwa-install-button"
            type="button"
            className={`btn btn-primary ${styles.installBtn}`}
            disabled={isPrompting}
            onClick={() => {
              void handleInstallClick();
            }}
          >
            <Download size={16} strokeWidth={2.2} aria-hidden="true" />
            <span>{isPrompting ? 'Installing…' : 'Install'}</span>
          </button>
        ) : null}

        <button
          id="pwa-install-dismiss-button"
          type="button"
          className={`icon-btn ${styles.dismissBtn}`}
          aria-label="Dismiss install prompt"
          onClick={handleDismissClick}
        >
          <X size={18} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
