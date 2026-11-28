/**
 * @fileoverview Banner informing the user when Kith is running in Local Preview
 * Mode, escalating to a prominent non-dismissable warning when a production
 * build lacks Supabase credentials or has a partial/invalid configuration.
 */

'use client';

import { AlertTriangle, Sparkles } from 'lucide-react';
import type { ReactElement } from 'react';

import {
  isPartialSupabaseConfig,
  isUnconfiguredProductionPreview,
} from '@/lib/supabase/config';

import styles from './app-header.module.css';

/**
 * Renders either a high-contrast configuration warning alert or the calm
 * informational ribbon for Local Preview Mode.
 */
export function PreviewModeBanner(): ReactElement {
  const isPartialConfig = isPartialSupabaseConfig();
  const isWarning = isPartialConfig || isUnconfiguredProductionPreview();

  if (isWarning) {
    const title = isPartialConfig
      ? 'Supabase configuration incomplete'
      : 'Production Preview Warning';
    const detail = isPartialConfig
      ? 'Supabase credentials are missing or invalid. Notes are saved only in this browser and will not sync.'
      : 'Supabase credentials are not configured. Notes are saved only in this browser and will not sync.';

    return (
      <div className={styles.previewBannerWarning} role="alert">
        <AlertTriangle
          size={16}
          strokeWidth={2}
          className={styles.previewIcon}
          aria-hidden="true"
        />
        <span>
          <strong>{title}</strong> — {detail}
        </span>
      </div>
    );
  }

  return (
    <div className={styles.previewBanner} role="status">
      <Sparkles
        size={15}
        strokeWidth={1.9}
        className={styles.previewIcon}
        aria-hidden="true"
      />
      <span>
        <strong>Local Preview Mode</strong> — saved in this browser.
      </span>
    </div>
  );
}
