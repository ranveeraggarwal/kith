/**
 * @fileoverview Unit tests for strict allowlist HTML sanitization and
 * plain-text extraction in src/lib/sanitize.ts.
 */

import { describe, expect, it } from 'vitest';

import {
  htmlToPlainText,
  isEmptyNoteHtml,
  sanitizeNoteHtml,
} from '@/lib/sanitize';

describe('sanitizeNoteHtml', () => {
  it('preserves allowed formatting tags and normalizes b/i/br tags', () => {
    const raw =
      '<p>Met for <b>coffee</b> and <i>pastry</i> <u>downtown</u>.<br />Next:</p>' +
      '<ul><li>Plan hike</li></ul><ol><li>Book tickets</li></ol>';

    expect(sanitizeNoteHtml(raw)).toBe(
      '<p>Met for <strong>coffee</strong> and <em>pastry</em> <u>downtown</u>.<br>Next:</p>' +
        '<ul><li>Plan hike</li></ul><ol><li>Book tickets</li></ol>',
    );
  });

  it('strips all attributes from allowed tags including quoted angle brackets', () => {
    const raw =
      '<p class="note" onclick="alert(1)" data-x="a > b">' +
      '<strong style="color:red" onmouseover="evil()">Hello</strong></p>';

    expect(sanitizeNoteHtml(raw)).toBe('<p><strong>Hello</strong></p>');
  });

  it('strips script and style blocks including inner content', () => {
    const raw =
      '<p>Safe</p><script type="text/javascript">window.evil = 1;</script>' +
      '<style>.body { display: none; }</style><p>End</p>';

    expect(sanitizeNoteHtml(raw)).toBe('<p>Safe</p><p>End</p>');
  });

  it('defends against nested script tags, comments, and unclosed tags', () => {
    const nestedScript =
      '<p>Hi</p><scr<script></script>ipt>alert(1)</script>' +
      '<scr<div></div>ipt>alert(2)</script><!-- hidden comment -->' +
      '<img src="x" onerror="alert(3)"';

    expect(sanitizeNoteHtml(nestedScript)).toBe('<p>Hi</p>');
  });

  it('removes disallowed tags while keeping safe inner text', () => {
    const raw =
      '<h1>Title</h1><div class="box"><a href="javascript:alert(1)">Link</a>' +
      '<img src="x" onerror="alert(1)"><span> notes</span></div>';

    expect(sanitizeNoteHtml(raw)).toBe('TitleLink notes');
  });

  it('returns empty string for empty input', () => {
    expect(sanitizeNoteHtml('')).toBe('');
  });
});

describe('htmlToPlainText', () => {
  it('separates block and list items with spaces and collapses whitespace', () => {
    const html =
      '<p>First paragraph</p><p>Second<br>line</p>' +
      '<ul><li>Alpha</li><li>Beta</li></ul>';

    expect(htmlToPlainText(html)).toBe('First paragraph Second line Alpha Beta');
  });

  it('decodes HTML entities in a single pass without double-decoding', () => {
    const html =
      '<p>Tom &amp; Jerry &lt;3 &gt; &quot;quoted&quot; &#39;single&#39;&nbsp;text &amp;lt;</p>';

    expect(htmlToPlainText(html)).toBe(
      'Tom & Jerry <3 > "quoted" \'single\' text &lt;',
    );
  });
});

describe('isEmptyNoteHtml', () => {
  it('returns true for empty markup, whitespace, and stripped scripts', () => {
    expect(isEmptyNoteHtml('')).toBe(true);
    expect(isEmptyNoteHtml('<p></p>')).toBe(true);
    expect(isEmptyNoteHtml('<p><br></p>')).toBe(true);
    expect(isEmptyNoteHtml('<p>&nbsp;   </p>')).toBe(true);
    expect(isEmptyNoteHtml('<ul><li><p></p></li></ul>')).toBe(true);
    expect(isEmptyNoteHtml('<script>alert(1)</script>')).toBe(true);
  });

  it('returns false when visible text is present', () => {
    expect(isEmptyNoteHtml('<p>Grabbed cortados near the park.</p>')).toBe(
      false,
    );
  });
});
