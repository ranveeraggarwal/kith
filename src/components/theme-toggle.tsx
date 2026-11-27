/**
 * @fileoverview Accessible light/dark theme toggle persisting preference to localStorage.
 */

'use client';

import { Moon, Sun } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';

import type { ThemePreference } from '@/lib/types';

const THEME_STORAGE_KEY = 'kith:theme';

/**
 * Reads the currently active resolved theme from the document root.
 */
function readResolvedTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') {
    return 'light';
  }
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'dark' ? 'dark' : 'light';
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
 * Evening Ink Dark modes.
 */
export function ThemeToggle(): ReactElement {
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    setResolvedTheme(readResolvedTheme());
  }, []);

  const handleToggle = (): void => {
    const nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark';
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
      {resolvedTheme === 'dark' ? (
        <Sun size={20} strokeWidth={1.8} aria-hidden="true" />
      ) : (
        <Moon size={20} strokeWidth={1.8} aria-hidden="true" />
      )}
    </button>
  );
}
