/**
 * @fileoverview Subtle banner informing the user when Kith is running in
 * zero-config Local Preview Mode backed by browser localStorage.
 */

'use client';

import { Sparkles } from 'lucide-react';
import type { ReactElement } from 'react';

import styles from './app-header.module.css';

/**
 * Renders a compact informational ribbon for Local Preview Mode.
 */
export function PreviewModeBanner(): ReactElement {
  return (
    <div className={styles.previewBanner} role="status">
      <Sparkles size={15} strokeWidth={1.9} aria-hidden="true" />
      <span>
        <strong>Local Preview Mode</strong> — changes save in this browser.
        Add Supabase keys to sync across devices.
      </span>
    </div>
  );
}
