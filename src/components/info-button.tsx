/**
 * @fileoverview Top-bar info icon button that opens Kith's About & Self-Hosting
 * modal / bottom sheet.
 */

'use client';

import { Info } from 'lucide-react';
import type { ReactElement } from 'react';
import { useState } from 'react';

import { InfoModal } from '@/components/info-modal';

/**
 * Renders the top-bar info button (`#info-button`) and manages InfoModal state.
 */
export function InfoButton(): ReactElement {
  const [isOpen, setIsOpen] = useState<boolean>(false);

  return (
    <>
      <button
        id="info-button"
        type="button"
        className="icon-btn"
        onClick={() => setIsOpen(true)}
        aria-label="About Kith"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title="About Kith"
      >
        <Info size={20} strokeWidth={1.8} aria-hidden="true" />
      </button>

      <InfoModal isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </>
  );
}
