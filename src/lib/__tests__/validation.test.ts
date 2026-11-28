/**
 * @fileoverview Unit tests for shared field length constants and pure validation
 * helpers in src/lib/validation.ts (Issue #13).
 */

import { describe, expect, it } from 'vitest';

import { htmlToPlainText, sanitizeNoteHtml } from '@/lib/sanitize';
import {
  assertValidNoteLengths,
  MAX_FRIEND_NAME_LENGTH,
  MAX_FRIEND_TAG_LENGTH,
  MAX_NOTE_HTML_LENGTH,
  MAX_NOTE_TEXT_LENGTH,
  MAX_PINNED_CONTEXT_LENGTH,
  validateFirstName,
  validateLastNameOrTag,
  validatePinnedContext,
} from '@/lib/validation';

describe('validation length constants', () => {
  it('matches the Postgres CHECK constraint limits', () => {
    expect(MAX_FRIEND_NAME_LENGTH).toBe(100);
    expect(MAX_FRIEND_TAG_LENGTH).toBe(100);
    expect(MAX_PINNED_CONTEXT_LENGTH).toBe(5_000);
    expect(MAX_NOTE_HTML_LENGTH).toBe(100_000);
    expect(MAX_NOTE_TEXT_LENGTH).toBe(100_000);
  });
});

describe('validateFirstName', () => {
  it('accepts exact max length including surrounding whitespace trimmed before check', () => {
    const exact = 'a'.repeat(MAX_FRIEND_NAME_LENGTH);
    expect(validateFirstName(exact)).toBe(exact);
    expect(validateFirstName(`  ${exact}  `)).toBe(exact);
  });

  it('rejects empty, whitespace-only, and over-limit first names', () => {
    expect(() => validateFirstName('')).toThrow('First name is required.');
    expect(() => validateFirstName('   \t\n  ')).toThrow('First name is required.');
    expect(() => validateFirstName('a'.repeat(MAX_FRIEND_NAME_LENGTH + 1))).toThrow(
      '100 characters or fewer',
    );
  });
});

describe('validateLastNameOrTag', () => {
  it('normalizes blank inputs to null and accepts exact max length after trim', () => {
    expect(validateLastNameOrTag(null)).toBeNull();
    expect(validateLastNameOrTag(undefined)).toBeNull();
    expect(validateLastNameOrTag('')).toBeNull();
    expect(validateLastNameOrTag('   ')).toBeNull();

    const exact = 'b'.repeat(MAX_FRIEND_TAG_LENGTH);
    expect(validateLastNameOrTag(exact)).toBe(exact);
    expect(validateLastNameOrTag(`  ${exact}  `)).toBe(exact);
  });

  it('rejects tags exceeding 100 characters after trim', () => {
    expect(() => validateLastNameOrTag('b'.repeat(MAX_FRIEND_TAG_LENGTH + 1))).toThrow(
      '100 characters or fewer',
    );
  });
});

describe('validatePinnedContext', () => {
  it('normalizes undefined and accepts exact 5,000 characters after trim', () => {
    expect(validatePinnedContext(undefined)).toBe('');
    expect(validatePinnedContext('   ')).toBe('');

    const exact = 'c'.repeat(MAX_PINNED_CONTEXT_LENGTH);
    expect(validatePinnedContext(exact)).toBe(exact);
    expect(validatePinnedContext(`  ${exact}  `)).toBe(exact);
  });

  it('rejects pinned context exceeding 5,000 characters', () => {
    expect(() => validatePinnedContext('c'.repeat(MAX_PINNED_CONTEXT_LENGTH + 1))).toThrow(
      '5,000 characters or fewer',
    );
  });
});

describe('assertValidNoteLengths', () => {
  it('accepts exact 100,000-character HTML and plain text', () => {
    const exactHtml = 'd'.repeat(MAX_NOTE_HTML_LENGTH);
    const exactText = 'e'.repeat(MAX_NOTE_TEXT_LENGTH);
    expect(() => assertValidNoteLengths(exactHtml, exactText)).not.toThrow();
  });

  it('rejects HTML or plain text exceeding 100,000 characters', () => {
    expect(() =>
      assertValidNoteLengths('d'.repeat(MAX_NOTE_HTML_LENGTH + 1), 'short'),
    ).toThrow('100,000 characters');
    expect(() =>
      assertValidNoteLengths('<p>ok</p>', 'e'.repeat(MAX_NOTE_TEXT_LENGTH + 1)),
    ).toThrow('100,000 characters');
  });

  it('evaluates post-sanitization lengths so stripped scripts do not cause false rejects', () => {
    const hugeScript = `<script>${'x'.repeat(120_000)}</script>`;
    const rawUnderAfterSanitize = `<p>Catch-up notes</p>${hugeScript}`;
    const sanitized = sanitizeNoteHtml(rawUnderAfterSanitize);
    const plain = htmlToPlainText(sanitized);

    expect(rawUnderAfterSanitize.length).toBeGreaterThan(MAX_NOTE_HTML_LENGTH);
    expect(sanitized).toBe('<p>Catch-up notes</p>');
    expect(() => assertValidNoteLengths(sanitized, plain)).not.toThrow();

    const repeatedFormatted = '<p><strong>hi</strong></p>'.repeat(4_000);
    const sanitizedLong = sanitizeNoteHtml(repeatedFormatted);
    const plainLong = htmlToPlainText(sanitizedLong);
    expect(sanitizedLong.length).toBeGreaterThan(MAX_NOTE_HTML_LENGTH);
    expect(plainLong.length).toBeLessThan(MAX_NOTE_TEXT_LENGTH);
    expect(() => assertValidNoteLengths(sanitizedLong, plainLong)).toThrow('100,000 characters');
  });
});
