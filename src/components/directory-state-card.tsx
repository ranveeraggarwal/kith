/**
 * @fileoverview Centered state card for Home directory load errors, empty
 * journal onboarding, and empty search result feedback.
 */

'use client';

import { AlertCircle, BookOpen, Plus, RefreshCw, SearchX } from 'lucide-react';
import type { ReactElement } from 'react';

import { PRIVACY_READONLY_HINT } from '@/lib/privacy-scramble';

import styles from './directory-state-card.module.css';

/** Discriminated props for the DirectoryStateCard component. */
export type DirectoryStateCardProps =
  | {
      variant: 'error';
      message: string;
      onRetry: () => void;
      isStandalone?: boolean;
    }
  | {
      variant: 'empty';
      onAddFriend: () => void;
      isReadOnly?: boolean;
    }
  | {
      variant: 'no-matches';
      searchQuery: string;
      onClearSearch: () => void;
    };

/**
 * Renders an informative state card for Home directory edge cases.
 */
export function DirectoryStateCard(props: DirectoryStateCardProps): ReactElement {
  if (props.variant === 'error') {
    const HeadingTag = props.isStandalone ? 'h1' : 'h2';
    return (
      <div className={styles.card} role="alert">
        <div className={`${styles.icon} ${styles.iconError}`} aria-hidden="true">
          <AlertCircle size={22} strokeWidth={1.85} />
        </div>
        <HeadingTag className={`serif-heading ${styles.heading}`}>
          Couldn’t open your journal
        </HeadingTag>
        <p className={styles.body}>{props.message}</p>
        <button type="button" className="btn btn-primary" onClick={props.onRetry}>
          <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  if (props.variant === 'empty') {
    const isReadOnly = props.isReadOnly ?? false;
    return (
      <div className={styles.card}>
        <div className={styles.icon} aria-hidden="true">
          <BookOpen size={22} strokeWidth={1.75} />
        </div>
        <h2 className={`serif-heading ${styles.heading}`}>Your journal is ready</h2>
        <p className={styles.body}>
          Add your first friend to remember the stories, favorites, and catch-ups
          that matter most.
        </p>
        <button
          type="button"
          className="btn btn-primary"
          disabled={isReadOnly}
          title={isReadOnly ? PRIVACY_READONLY_HINT : undefined}
          aria-describedby={isReadOnly ? 'privacy-readonly-hint' : undefined}
          onClick={props.onAddFriend}
        >
          <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
          <span>Add your first friend</span>
        </button>
      </div>
    );
  }

  return (
    <div className={styles.card} role="status" aria-live="polite">
      <div className={styles.icon} aria-hidden="true">
        <SearchX size={22} strokeWidth={1.75} />
      </div>
      <h2 className={`serif-heading ${styles.heading}`}>
        No matches for “{props.searchQuery}”
      </h2>
      <p className={styles.body}>
        Try searching by first name, context tag, pinned details, or a word from a
        past note.
      </p>
      <button type="button" className="btn btn-secondary" onClick={props.onClearSearch}>
        Clear Search
      </button>
    </div>
  );
}
