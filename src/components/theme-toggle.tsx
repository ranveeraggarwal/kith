/**
 * @fileoverview Accessible light/dark theme toggle persisting preference to localStorage.
 */

'use client';

import { Moon, Sun } from 'lucide-react';
import type { ReactElement } from 'react';
import { useEffect, useState } from 'react';

import type { ThemePreference } from '@/lib/types';

import styles from './theme-toggle.module.css';

const THEME_STORAGE_KEY = 'kith:theme';

/** Reads the currently active resolved theme from the document root. */
function readResolvedTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') {
    return 'light';
  }
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'dark' ? 'dark' : 'light';
}

/** Reads the persisted theme preference, defaulting to 'system'. */
function readStoredPreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw;
    }
  } catch {
    // Ignore storage read restrictions.
  }
  return 'system';
}

/**
 * Persists a theme choice and updates the root data-theme attribute.
 *
 * @param nextTheme Target resolved theme ('light' or 'dark').
 */
function applyTheme(nextTheme: 'light' | 'dark'): void {
  document.documentElement.setAttribute('data-theme', nextTheme);
  try {
    const preference: ThemePreference = nextTheme;
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

/**
 * Renders a 44x44 theme toggle button switching between Warm Paper Light and
 * Evening Ink Dark modes with zero dark-mode initial icon flash.
 */
export function ThemeToggle(): ReactElement {
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    setResolvedTheme(readResolvedTheme());

    if (typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemChange = (event: MediaQueryListEvent): void => {
      if (readStoredPreference() !== 'system') {
        return;
      }
      const nextTheme = event.matches ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', nextTheme);
      setResolvedTheme(nextTheme);
    };

    mediaQuery.addEventListener('change', handleSystemChange);
    return () => {
      mediaQuery.removeEventListener('change', handleSystemChange);
    };
  }, []);

  const handleToggle = (): void => {
    const nextTheme = readResolvedTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(nextTheme);
    setResolvedTheme(nextTheme);
  };

  const nextLabel =
    resolvedTheme === 'dark'
      ? 'Switch to light theme'
      : 'Switch to dark theme';

  return (
    <button
      id="theme-toggle-button"
      type="button"
      className="icon-btn"
      onClick={handleToggle}
      aria-label={nextLabel}
      title={nextLabel}
    >
      <Sun
        size={20}
        strokeWidth={1.8}
        className={styles.sunIcon}
        aria-hidden="true"
      />
      <Moon
        size={20}
        strokeWidth={1.8}
        className={styles.moonIcon}
        aria-hidden="true"
      />
    </button>
  );
}
