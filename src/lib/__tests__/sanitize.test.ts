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

const ALLOWLISTED_TAG_PATTERN = /<\/?(?:p|strong|em|u|ul|ol|li)>|<br>/g;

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

  it('strips script and style blocks including uppercase and spaced closing tags', () => {
    const raw =
      '<p>Safe</p><SCRIPT type="text/javascript">window.evil = 1;</SCRIPT >' +
      '<style/media=all>.body { display: none; }</style ><p>End</p>';

    expect(sanitizeNoteHtml(raw)).toBe('<p>Safe</p><p>End</p>');
  });

  it('defends against nested script tags, comments, and unclosed tags', () => {
    const nestedScript =
      '<p>Hi</p><scr<script></script>ipt>alert(1)</script>' +
      '<scr<div></div>ipt>alert(2)</script><!-- hidden comment -->' +
      '<img src="x" onerror="alert(3)"';

    expect(sanitizeNoteHtml(nestedScript)).toBe('<p>Hi</p>');
  });

  it('strips slash-separated XSS tags and attributes cleanly', () => {
    expect(sanitizeNoteHtml('<img/src/onerror=alert(1)>')).toBe('');
    expect(sanitizeNoteHtml('<details/open/ontoggle=alert(1)>')).toBe('');
    expect(sanitizeNoteHtml('<svg/onload=alert(1)>')).toBe('');
    expect(sanitizeNoteHtml('<iframe/src=javascript:alert(1)></iframe>')).toBe('');
    expect(sanitizeNoteHtml('<p/onclick=alert(1)>hi</p>')).toBe('<p>hi</p>');
  });

  it('handles unquoted attribute quotes, XML processing instructions, and declarations', () => {
    expect(
      sanitizeNoteHtml('<img src=x title=a"b onerror=alert(1)><p>ok</p>'),
    ).toBe('<p>ok</p>');
    expect(sanitizeNoteHtml('<?xml version="1.0"?><p>hi</p>')).toBe('<p>hi</p>');
    expect(sanitizeNoteHtml('<!DOCTYPE html><p>hi</p>')).toBe('<p>hi</p>');
  });

  it('strips TipTap-pasted strikethrough and link tags while keeping safe text', () => {
    const raw =
      '<h1>Title</h1><p><s>Old</s> and <a href="javascript:alert(1)">Link</a></p>' +
      '<div class="box"><img src="x" onerror="alert(1)"><span> notes</span></div>';

    expect(sanitizeNoteHtml(raw)).toBe('Title<p>Old and Link</p> notes');
  });

  it('normalizes mixed-case allowed tags and escapes residual raw angle brackets', () => {
    expect(sanitizeNoteHtml('<P><Strong>Hi</Strong><BR/>2 < 3 and 5 > 4</P>')).toBe(
      '<p><strong>Hi</strong><br>2 &lt; 3 and 5 &gt; 4</p>',
    );
  });

  it('enforces the fail-closed invariant: no raw < remains outside allowlisted tags', () => {
    const hostilePayloads = [
      '<img/src/onerror=alert(1)>',
      '<details/open/ontoggle=alert(1)>',
      '<svg/onload=alert(1)>',
      '<iframe/src=javascript:alert(1)></iframe>',
      '<p/onclick=alert(1)>hi</p>',
      '<img src=x title=a"b onerror=alert(1)>',
      '<?xml version="1.0"?><p>hi</p>',
      '<!DOCTYPE html><p>hi</p>',
      '<<script>alert(1)</script>',
      '<123 onclick=alert(1)>',
      '<p>a < b > c</p>',
    ];

    for (const payload of hostilePayloads) {
      const sanitized = sanitizeNoteHtml(payload);
      const withoutAllowed = sanitized.replace(ALLOWLISTED_TAG_PATTERN, '');
      expect(withoutAllowed).not.toContain('<');
      expect(withoutAllowed).not.toContain('>');
    }
  });

  it('preserves text after script/style blocks when Unicode U+0130 expands on lowercase', () => {
    const prefixed = `${'İ'.repeat(10)}<script>alert(1)</script><p>Hello world</p>`;
    expect(sanitizeNoteHtml(prefixed)).toBe(`${'İ'.repeat(10)}<p>Hello world</p>`);
    expect(sanitizeNoteHtml('<script>İİ</script><p>Keep me!</p>')).toBe('<p>Keep me!</p>');
    expect(sanitizeNoteHtml('<p>İstanbul</p><style>body{}</style><p>Safe</p>')).toBe(
      '<p>İstanbul</p><p>Safe</p>',
    );
  });

  it('strips repeated script blocks in linear time without quadratic slowdown', () => {
    const repeated = '<script></script>'.repeat(5000);
    const startMs = performance.now();
    const sanitized = sanitizeNoteHtml(repeated);
    const elapsedMs = performance.now() - startMs;

    expect(sanitized).toBe('');
    expect(elapsedMs).toBeLessThan(200);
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

  it('decodes numeric entities without re-decoding escaped entity text', () => {
    expect(htmlToPlainText('<p>&#60;b&#62; &#x1F600;</p>')).toBe('<b> \u{1F600}');
    expect(htmlToPlainText('<p>use &amp;#60;b&amp;#62; for bold</p>')).toBe(
      'use &#60;b&#62; for bold',
    );
    expect(htmlToPlainText('<p>&#1; &#xD800;</p>')).toBe('&#1; &#xD800;');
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
