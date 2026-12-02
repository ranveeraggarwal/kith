/**
 * @fileoverview Top-bar icon-only toggle button for Kith's display-layer
 * privacy mode. Matches ThemeToggle's 44x44 touch target and shows an active
 * sage highlight when scrambling is enabled.
 */

'use client';

import { Eye, EyeOff } from 'lucide-react';
import type { ReactElement } from 'react';

import { usePrivacyMode } from '@/components/privacy-context';

import styles from './privacy-toggle.module.css';

/**
 * Renders the top-bar privacy mode toggle button (`#privacy-toggle-button`).
 */
export function PrivacyToggle(): ReactElement {
  const { isPrivacyMode, togglePrivacyMode } = usePrivacyMode();
  const label = isPrivacyMode
    ? 'Turn off privacy mode'
    : 'Turn on privacy mode';

  return (
    <button
      id="privacy-toggle-button"
      type="button"
      className={isPrivacyMode ? `icon-btn ${styles.active}` : 'icon-btn'}
      onClick={togglePrivacyMode}
      aria-pressed={isPrivacyMode}
      aria-label={label}
      title={label}
    >
      {isPrivacyMode ? (
        <EyeOff size={20} strokeWidth={1.8} aria-hidden="true" />
      ) : (
        <Eye size={20} strokeWidth={1.8} aria-hidden="true" />
      )}
    </button>
  );
}
