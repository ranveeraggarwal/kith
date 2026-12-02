/**
 * @fileoverview Unit tests for deterministic display-only text and rich-text
 * HTML scrambling in Kith privacy mode.
 */

import { describe, expect, it } from 'vitest';

import { getFriendInitials } from '@/lib/avatar-image';
import {
  PRIVACY_READONLY_HINT,
  scrambleHtml,
  scrambleText,
} from '@/lib/privacy-scramble';

describe('privacy-scramble helpers', () => {
  it('exports a non-empty read-only hint', () => {
    expect(PRIVACY_READONLY_HINT.length).toBeGreaterThan(0);
  });

  it('scrambles deterministically across standalone and sentence contexts', () => {
    const first = scrambleText('Alex');
    const second = scrambleText('Alex');
    expect(first).toBe(second);

    const sentence = scrambleText('Met Alex at the cafe');
    expect(sentence).toContain(first);
  });

  it('preserves length, capitalization, punctuation, whitespace, newlines, and emojis', () => {
    expect(scrambleText('')).toBe('');

    const input = 'Alex · Running club!\nLine 2: iPhone 15 🎉';
    const scrambled = scrambleText(input);

    expect(Array.from(scrambled).length).toBe(Array.from(input).length);
    expect(scrambled).toContain(' · ');
    expect(scrambled).toContain('!\n');
    expect(scrambled).toContain(': ');
    expect(scrambled).toContain(' 🎉');

    // Capitalization pattern preserved for 'Alex' (Upper + 3 lower).
    const firstWord = scrambled.slice(0, 4);
    expect(firstWord[0]).toMatch(/[A-Z]/);
    expect(firstWord.slice(1)).toMatch(/^[a-z]{3}$/);

    // CamelCase 'iPhone' preserves lower-Upper-lower pattern.
    const iphoneMatch = scrambled.match(/: ([a-z][A-Z][a-z]{4}) /);
    expect(iphoneMatch).not.toBeNull();
  });

  it('never returns the original word for any non-empty alphanumeric word', () => {
    const samples = ['a', 'I', '0', '9', 'to', 'An', 'Alex', 'Anna', '2026', 'Running'];
    for (const word of samples) {
      const scrambled = scrambleText(word);
      expect(scrambled).not.toBe(word);
      expect(scrambled.length).toBe(word.length);
    }
  });

  it('preserves ASCII vowel, consonant, and digit character classes', () => {
    const scrambled = scrambleText('AbcEiO42');
    expect('AEIOU').toContain(scrambled[0]);
    expect('bcdfghjklmnpqrstvwxyz').toContain(scrambled[1]);
    expect('bcdfghjklmnpqrstvwxyz').toContain(scrambled[2]);
    expect('AEIOU').toContain(scrambled[3]);
    expect('aeiou').toContain(scrambled[4]);
    expect('AEIOU').toContain(scrambled[5]);
    expect('0123456789').toContain(scrambled[6]);
    expect('0123456789').toContain(scrambled[7]);
  });

  it('scrambles accented and non-ASCII Unicode letters while matching case', () => {
    const accented = scrambleText('José Müller');
    expect(accented).not.toBe('José Müller');
    expect(accented).toMatch(/^[A-Z][a-z]{3} [A-Z][a-z]{5}$/);

    const japanese = scrambleText('さくら');
    expect(japanese).not.toBe('さくら');
    expect(japanese).toMatch(/^[a-z]{3}$/);
  });

  it('keeps scrambled initials consistent with scrambled names', () => {
    const first = scrambleText('Maya');
    const tag = scrambleText('Pottery');
    const initials = getFriendInitials(first, tag);
    expect(initials).toBe(`${first[0].toUpperCase()}${tag[0].toUpperCase()}`);
  });

  it('preserves allowlisted HTML tags and entities while scrambling inner text', () => {
    const rawHtml =
      '<p>Met <strong>Alex</strong> &amp; <em>Priya</em> for <u>coffee</u><br>' +
      '5 &lt; 10 &quot;great&quot; &#39;day&#39;&nbsp;&#x27;ok&#x27;</p>' +
      '<ul><li>Bring book</li></ul><ol><li>Plan hike</li></ol>';

    const scrambled = scrambleHtml(rawHtml);

    expect(scrambled).toContain('<p>');
    expect(scrambled).toContain('</p>');
    expect(scrambled).toContain(`<strong>${scrambleText('Alex')}</strong>`);
    expect(scrambled).toContain(`<em>${scrambleText('Priya')}</em>`);
    expect(scrambled).toContain(`<u>${scrambleText('coffee')}</u>`);
    expect(scrambled).toContain('<br>');
    expect(scrambled).toContain('&amp;');
    expect(scrambled).toContain('&lt;');
    expect(scrambled).toContain('&quot;');
    expect(scrambled).toContain('&#39;');
    expect(scrambled).toContain('&nbsp;');
    expect(scrambled).toContain('&#x27;');
    expect(scrambled).toContain('<ul><li>');
    expect(scrambled).toContain('</li></ul><ol><li>');
    expect(scrambled).not.toContain('Alex');
    expect(scrambled).not.toContain('Priya');
    expect(scrambled).not.toContain('coffee');
    expect(scrambled).not.toContain('Bring book');
    expect(scrambled).not.toContain('Plan hike');
  });

  it('maintains fail-closed XSS sanitization on hostile HTML inputs', () => {
    const hostile =
      '<p onclick="alert(1)">Secret <script>alert("xss")</script>' +
      '<img src=x onerror=alert(1)>note</p>';
    const scrambled = scrambleHtml(hostile);

    expect(scrambled).not.toContain('onclick');
    expect(scrambled).not.toContain('<script');
    expect(scrambled).not.toContain('<img');
    expect(scrambled).not.toContain('Secret');
    expect(scrambled).not.toContain('note');
    expect(scrambled.startsWith('<p>')).toBe(true);
    expect(scrambled.endsWith('</p>')).toBe(true);
  });

  it('preserves uppercase-hex and leading-zero numeric HTML5 entities verbatim', () => {
    const rawHtml =
      '<p>&#X3C; &#X3E; &#X27; &#00000060; &#x000003C; &ndash; &mdash; &hellip;</p>';
    const scrambled = scrambleHtml(rawHtml);

    expect(scrambled).toBe(rawHtml);
  });

  it('scrambles non-entity ampersand-wrapped plaintext tokens instead of leaking them', () => {
    const rawHtml = '<p>Password is &MySecretPassword; and &Alex;</p>';
    const scrambled = scrambleHtml(rawHtml);

    expect(scrambled).not.toContain('MySecretPassword');
    expect(scrambled).not.toContain('Alex');
    expect(scrambled).toContain(`&${scrambleText('MySecretPassword')};`);
    expect(scrambled).toContain(`&${scrambleText('Alex')};`);
  });

  it('produces identical scrambled text and initials for NFC and NFD Latin strings', () => {
    const nfcName = 'José';
    const nfdName = nfcName.normalize('NFD');
    expect(nfdName).not.toBe(nfcName);
    expect(scrambleText(nfdName)).toBe(scrambleText(nfcName));

    const nfcFirst = 'Élodie';
    const nfdFirst = nfcFirst.normalize('NFD');
    expect(getFriendInitials(scrambleText(nfdFirst), null)).toBe(
      getFriendInitials(scrambleText(nfcFirst), null),
    );
  });
});
