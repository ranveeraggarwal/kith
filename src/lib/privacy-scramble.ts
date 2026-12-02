/**
 * @fileoverview Deterministic, display-only text and rich-text HTML scrambler
 * for Kith privacy mode. Preserves word length, capitalization, punctuation,
 * emojis, allowlisted HTML tags, and HTML entities without DOM dependencies.
 */

import { sanitizeNoteHtml } from '@/lib/sanitize';

const LOWER_VOWELS = 'aeiou';
const UPPER_VOWELS = 'AEIOU';
const LOWER_CONSONANTS = 'bcdfghjklmnpqrstvwxyz';
const UPPER_CONSONANTS = 'BCDFGHJKLMNPQRSTVWXYZ';
const LOWER_ALPHA = 'abcdefghijklmnopqrstuvwxyz';
const UPPER_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';

const WORD_TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;
const UNICODE_LETTER_PATTERN = /\p{L}/u;
const UNICODE_NUMBER_PATTERN = /\p{N}/u;
const HTML_PROTECTED_TOKEN_PATTERN =
  /<[^>]*>|&(?:amp|lt|gt|quot|apos|nbsp|ndash|mdash|hellip|copy|reg|trade|lsquo|rsquo|ldquo|rdquo|#\d+|#[xX][0-9a-fA-F]+);/g;

/** Shared read-only hint displayed when privacy mode blocks mutating actions. */
export const PRIVACY_READONLY_HINT = 'Turn off privacy mode to edit';

/** Computes an unsigned 32-bit FNV-1a hash for deterministic word seeding. */
function hashFnv1a(input: string): number {
  let hash = 2_166_136_261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

/** Picks a deterministic replacement character from `pool` different from `original`. */
function pickDifferentChar(
  pool: string,
  original: string,
  hash: number,
): string {
  const excludedIndex = original.length === 1 ? pool.indexOf(original) : -1;
  if (excludedIndex === -1) {
    return pool[(hash >>> 0) % pool.length];
  }
  const availableCount = pool.length - 1;
  const pick = (hash >>> 0) % availableCount;
  const adjustedIndex = pick >= excludedIndex ? pick + 1 : pick;
  return pool[adjustedIndex];
}

/** Scrambles a single character while preserving vowel/consonant/digit/case class. */
function scrambleChar(ch: string, hash: number): string {
  if (DIGITS.includes(ch)) {
    return pickDifferentChar(DIGITS, ch, hash);
  }
  if (LOWER_VOWELS.includes(ch)) {
    return pickDifferentChar(LOWER_VOWELS, ch, hash);
  }
  if (UPPER_VOWELS.includes(ch)) {
    return pickDifferentChar(UPPER_VOWELS, ch, hash);
  }
  if (LOWER_CONSONANTS.includes(ch)) {
    return pickDifferentChar(LOWER_CONSONANTS, ch, hash);
  }
  if (UPPER_CONSONANTS.includes(ch)) {
    return pickDifferentChar(UPPER_CONSONANTS, ch, hash);
  }
  if (UNICODE_LETTER_PATTERN.test(ch)) {
    const isUpper = ch !== ch.toLowerCase();
    const pool = isUpper ? UPPER_ALPHA : LOWER_ALPHA;
    return pickDifferentChar(pool, '', hash);
  }
  if (UNICODE_NUMBER_PATTERN.test(ch)) {
    return pickDifferentChar(DIGITS, '', hash);
  }
  return ch;
}

/** Deterministically scrambles a contiguous word token without ever returning identity. */
function scrambleWord(word: string): string {
  const seed = hashFnv1a(word.toLowerCase());
  const chars = Array.from(word);
  let result = '';
  for (let i = 0; i < chars.length; i += 1) {
    const charHash = Math.imul(seed ^ Math.imul(i + 1, 0x9e3779b1), 16_777_619) >>> 0;
    result += scrambleChar(chars[i], charHash);
  }
  return result;
}

/**
 * Deterministically scrambles all letter and digit words in `text` while
 * preserving word length, capitalization, punctuation, whitespace, and emojis.
 *
 * @param text Plain text to scramble for display.
 */
export function scrambleText(text: string): string {
  if (text.length === 0) {
    return '';
  }
  return text.normalize('NFC').replace(WORD_TOKEN_PATTERN, scrambleWord);
}

/**
 * Sanitizes rich-text note HTML and deterministically scrambles only text nodes,
 * preserving allowlisted HTML tags and HTML entities verbatim.
 *
 * @param rawOrSanitizedHtml Raw or already-sanitized rich-text note HTML.
 */
export function scrambleHtml(rawOrSanitizedHtml: string): string {
  const safeHtml = sanitizeNoteHtml(rawOrSanitizedHtml);
  if (safeHtml.length === 0) {
    return '';
  }
  let output = '';
  let lastIndex = 0;
  for (const match of safeHtml.matchAll(HTML_PROTECTED_TOKEN_PATTERN)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIndex) {
      output += scrambleText(safeHtml.slice(lastIndex, matchIndex));
    }
    output += match[0];
    lastIndex = matchIndex + match[0].length;
  }
  if (lastIndex < safeHtml.length) {
    output += scrambleText(safeHtml.slice(lastIndex));
  }
  return output;
}
