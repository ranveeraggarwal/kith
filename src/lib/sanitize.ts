/**
 * @fileoverview Strict allowlist HTML sanitizer and plain-text extractor for
 * Kith rich-text notes. Uses a linear-time tag scanner and fail-closed angle
 * bracket escaping so it runs identically in browser, SSR, and Node/Vitest.
 */

const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  'p', 'strong', 'em', 'u', 'ul', 'ol', 'li', 'br',
]);
const TAG_ALIASES: Readonly<Record<string, string>> = { b: 'strong', i: 'em' };
const HTML_ENTITY_MAP: Readonly<Record<string, string>> = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"',
  '&#39;': "'", '&#x27;': "'", '&apos;': "'", '&nbsp;': ' ',
};
const SPECIAL_MARKUP: ReadonlyArray<readonly [string, string]> = [
  ['<!--', '-->'],
  ['<?', '?>'],
  ['<![cdata[', ']]>'],
  ['<!', '>'],
];

const MAX_SANITIZE_PASSES = 10;
const CANONICAL_OR_ANGLE_PATTERN = /<\/?(?:p|strong|em|u|ul|ol|li)>|<br>|[<>]/g;
const BLOCK_BREAK_PATTERN = /<\/(?:p|li|div|ul|ol)\s*>|<br\s*\/?>/gi;
/**
 * Named and numeric entities matched in ONE pass, so decoded output is never
 * re-scanned (`&amp;#60;` must become the literal text `&#60;`, not `<`).
 */
const ENTITY_PATTERN = /&(?:amp|lt|gt|quot|apos|nbsp);|&#(\d+);|&#x([0-9a-f]+);/gi;

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(code: number): boolean {
  return isAsciiLetter(code) || (code >= 48 && code <= 57) || code === 45;
}

function isHtmlWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

/** Scans linearly to the closing `>` using HTML5 attribute-quoting rules. */
function findTagEnd(html: string, startIndex: number): number {
  let quote: '' | '"' | "'" = '';
  let expectValue = false;
  let inUnquoted = false;

  for (let i = startIndex; i < html.length; i += 1) {
    const ch = html[i];
    if (quote !== '') {
      if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '>') {
      return i;
    }
    if (inUnquoted) {
      if (isHtmlWhitespace(ch)) {
        inUnquoted = false;
      }
      continue;
    }
    if (expectValue) {
      if (isHtmlWhitespace(ch)) {
        continue;
      }
      expectValue = false;
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else {
        inUnquoted = true;
      }
      continue;
    }
    if (ch === '=') {
      expectValue = true;
    }
  }
  return -1;
}

/** Finds the index past the closing `</script>` or `</style>` tag. */
function findRawBlockCloseEnd(html: string, startIndex: number, tagName: string): number {
  let searchFrom = startIndex;
  while (searchFrom < html.length) {
    const found = html.indexOf('</', searchFrom);
    if (found === -1) {
      return html.length;
    }
    const nameStart = found + 2;
    const afterName = nameStart + tagName.length;
    const nextChar = html[afterName];
    const boundaryOk =
      nextChar === undefined || nextChar === '>' || nextChar === '/' || isHtmlWhitespace(nextChar);
    if (boundaryOk && html.slice(nameStart, afterName).toLowerCase() === tagName) {
      const closeGt = html.indexOf('>', afterName);
      return closeGt === -1 ? html.length : closeGt + 1;
    }
    searchFrom = nameStart;
  }
  return html.length;
}

/** Skips comments, XML processing instructions, CDATA, and declarations. */
function skipSpecialMarkup(html: string, ltIndex: number): number {
  const probe = html.slice(ltIndex, ltIndex + 9).toLowerCase();
  for (const [prefix, terminator] of SPECIAL_MARKUP) {
    if (probe.startsWith(prefix)) {
      const end = html.indexOf(terminator, ltIndex + prefix.length);
      return end === -1 ? html.length : end + terminator.length;
    }
  }
  return -1;
}

/** Normalizes a tag name against Kith's attribute-free allowlist. */
function normalizeAllowedTag(isClosing: boolean, rawTagName: string): string {
  const lower = rawTagName.toLowerCase();
  const canonical = TAG_ALIASES[lower] ?? lower;
  if (!ALLOWED_TAGS.has(canonical)) {
    return '';
  }
  if (canonical === 'br') {
    return isClosing ? '' : '<br>';
  }
  return isClosing ? `</${canonical}>` : `<${canonical}>`;
}

/** Parses one HTML tag at `ltIndex`, returning its replacement and next cursor. */
function parseTagAt(html: string, ltIndex: number): { nextIndex: number; replacement: string } | null {
  let cursor = ltIndex + 1;
  const isClosing = html[cursor] === '/';
  if (isClosing) {
    cursor += 1;
  }
  if (cursor >= html.length || !isAsciiLetter(html.charCodeAt(cursor))) {
    return null;
  }
  const nameStart = cursor;
  while (cursor < html.length && isTagNameChar(html.charCodeAt(cursor))) {
    cursor += 1;
  }
  const boundaryChar = html[cursor];
  if (boundaryChar !== undefined && boundaryChar !== '>' && boundaryChar !== '/' && !isHtmlWhitespace(boundaryChar)) {
    return null;
  }

  const tagName = html.slice(nameStart, cursor);
  const tagEnd = findTagEnd(html, cursor);
  if (tagEnd === -1) {
    return { nextIndex: html.length, replacement: '' };
  }
  const lowerName = tagName.toLowerCase();
  if (!isClosing && (lowerName === 'script' || lowerName === 'style')) {
    return { nextIndex: findRawBlockCloseEnd(html, tagEnd + 1, lowerName), replacement: '' };
  }
  return { nextIndex: tagEnd + 1, replacement: normalizeAllowedTag(isClosing, tagName) };
}

/** Runs one linear-time stripping and allowlist-normalization pass. */
function runSanitizePass(html: string): string {
  let output = '';
  let index = 0;
  while (index < html.length) {
    const lt = html.indexOf('<', index);
    if (lt === -1) {
      return output + html.slice(index);
    }
    output += html.slice(index, lt);
    const specialEnd = skipSpecialMarkup(html, lt);
    if (specialEnd !== -1) {
      index = specialEnd;
      continue;
    }
    const parsedTag = parseTagAt(html, lt);
    if (parsedTag !== null) {
      output += parsedTag.replacement;
      index = parsedTag.nextIndex;
      continue;
    }
    output += '<';
    index = lt + 1;
  }
  return output;
}

/** Fail-closed backstop: escapes every `<` or `>` outside canonical tags. */
function escapeResidualAngles(html: string): string {
  return html.replace(CANONICAL_OR_ANGLE_PATTERN, (token: string): string => {
    if (token === '<') {
      return '&lt;';
    }
    if (token === '>') {
      return '&gt;';
    }
    return token;
  });
}

/**
 * Sanitizes rich-text note HTML against Kith's strict allowlist (`p`, `strong`,
 * `b`, `em`, `i`, `u`, `ul`, `ol`, `li`, `br`) and escapes residual `<`/`>`.
 *
 * @param rawHtml Untrusted HTML produced by an editor or external input.
 * @returns Sanitized HTML safe for rendering via dangerouslySetInnerHTML.
 */
export function sanitizeNoteHtml(rawHtml: string): string {
  if (rawHtml.length === 0) {
    return '';
  }
  let current = rawHtml;
  for (let pass = 0; pass < MAX_SANITIZE_PASSES; pass += 1) {
    const next = runSanitizePass(current);
    if (next === current) {
      break;
    }
    current = next;
  }
  return escapeResidualAngles(current);
}

function decodeEntity(entity: string, dec?: string, hex?: string): string {
  const named = HTML_ENTITY_MAP[entity.toLowerCase()];
  if (named !== undefined) {
    return named;
  }
  const codePoint = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? '', 16);
  if (
    !Number.isFinite(codePoint) ||
    codePoint < 0x20 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return entity;
  }
  return String.fromCodePoint(codePoint);
}

/**
 * Extracts normalized plain text from sanitized note HTML for search indexing.
 *
 * @param sanitizedHtml Sanitized note HTML string.
 * @returns Plain text with decoded entities and collapsed whitespace.
 */
export function htmlToPlainText(sanitizedHtml: string): string {
  if (sanitizedHtml.length === 0) {
    return '';
  }
  const withSpacing = sanitizedHtml.replace(BLOCK_BREAK_PATTERN, ' ');
  const withoutTags = withSpacing.replace(/<[^>]*>/g, '');
  const decoded = withoutTags.replace(ENTITY_PATTERN, decodeEntity);
  return decoded.replace(/\s+/g, ' ').trim();
}

/**
 * Reports whether raw note HTML contains no visible text after sanitization.
 *
 * @param rawHtml Untrusted HTML from the note editor or a stored draft.
 * @returns True when no visible text characters remain.
 */
export function isEmptyNoteHtml(rawHtml: string): boolean {
  return htmlToPlainText(sanitizeNoteHtml(rawHtml)).length === 0;
}
