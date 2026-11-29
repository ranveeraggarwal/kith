/**
 * @fileoverview Dismissible error banner displaying Google Drive OAuth callback
 * failures on the Home Screen and cleaning query params from the URL.
 */

'use client';

import { useSearchParams } from 'next/navigation';
import type { ReactElement } from 'react';
import { useEffect, useState } from 'react';

import styles from '@/app/home.module.css';

function describeDriveCallbackError(code: string): string {
  if (code === 'cancelled') {
    return 'Google Drive connection was cancelled. Your journal stays saved locally.';
  }
  if (code === 'not_configured') {
    return 'Google Drive sync is not configured on this deployment. Your journal stays saved locally.';
  }
  if (code === 'scope_missing') {
    return 'Google Drive app data permission was not checked. Please reconnect and allow Kith to store its own app data in Drive.';
  }
  if (code === 'missing_refresh_token') {
    return 'Google did not return an offline refresh token. Remove Kith from Google Account permissions and reconnect.';
  }
  if (code === 'invalid_state') {
    return 'The Google Sign-In session expired before completing. Please try connecting again.';
  }
  return 'Could not connect Google Drive. Please try again.';
}

/** Renders a dismissible alert banner when Google Drive OAuth redirects with `?drive_error=`. */
export function DriveCallbackBanner(): ReactElement | null {
  const searchParams = useSearchParams();
  const driveErrorParam = searchParams.get('drive_error');
  const driveStatusParam = searchParams.get('drive');
  // Latch the initial error in state so Next.js 16's patched history.replaceState does not clear it.
  const [latchedError] = useState<string | null>(() => driveErrorParam);
  const [dismissed, setDismissed] = useState<boolean>(false);

  useEffect(() => {
    if (driveErrorParam === null && driveStatusParam === null) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    params.delete('drive_error');
    params.delete('drive');
    const nextSearch = params.toString();
    const nextUrl =
      nextSearch.length > 0 ? `${window.location.pathname}?${nextSearch}` : window.location.pathname;
    window.history.replaceState({}, '', nextUrl);
  }, [driveErrorParam, driveStatusParam]);

  if (latchedError === null || dismissed) {
    return null;
  }
  return (
    <div className={styles.errorBanner} role="alert">
      <span>{describeDriveCallbackError(latchedError)}</span>
      <button type="button" className="btn btn-ghost" onClick={() => setDismissed(true)}>
        Dismiss
      </button>
    </div>
  );
}
