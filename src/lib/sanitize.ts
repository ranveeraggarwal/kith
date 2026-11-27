/**
 * @fileoverview Strict allowlist HTML sanitizer and plain-text extractor for
 * Kith rich-text notes. Runs identically in browser, SSR, and Node/Vitest
 * environments without requiring a DOM implementation.
 */

const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  'p',
  'strong',
  'em',
  'u',
  'ul',
  'ol',
  'li',
  'br',
]);

const TAG_ALIASES: Readonly<Record<string, string>> = {
  b: 'strong',
  i: 'em',
};

const HTML_ENTITY_MAP: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

const MAX_SANITIZE_PASSES = 10;

const COMMENT_PATTERN = /<!--[\s\S]*?(?:-->|$)/g;
const SCRIPT_BLOCK_PATTERN = /<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi;
const STYLE_BLOCK_PATTERN = /<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)/gi;
const HTML_TAG_PATTERN =
  /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?\s*\/?>/g;
const UNCLOSED_TAG_PATTERN = /<\/?[a-zA-Z!][^>]*$/g;
const BLOCK_BREAK_PATTERN = /<\/(?:p|li|div|ul|ol)\s*>|<br\s*\/?>/gi;
const ENTITY_PATTERN = /&(?:amp|lt|gt|quot|#39|#x27|apos|nbsp);/gi;

/**
 * Strips HTML comments as well as `<script>` and `<style>` blocks including
 * their inner content, repeating until nested dangerous blocks are gone.
 *
 * @param html Raw HTML fragment.
 * @returns HTML fragment with comments, scripts, and styles removed.
 */
function stripDangerousBlocks(html: string): string {
  let current = html;
  for (let pass = 0; pass < MAX_SANITIZE_PASSES; pass += 1) {
    const next = current
      .replace(COMMENT_PATTERN, '')
      .replace(SCRIPT_BLOCK_PATTERN, '')
      .replace(STYLE_BLOCK_PATTERN, '');
    if (next === current) {
      break;
    }
    current = next;
  }
  return current;
}

/**
 * Normalizes a single matched HTML tag against the Kith allowlist and strips
 * every attribute from allowed tags.
 *
 * @param isClosing Whether the matched tag is a closing tag.
 * @param rawTagName Original tag name as written in the HTML.
 * @returns Canonical attribute-free tag or empty string when disallowed.
 */
function normalizeAllowedTag(isClosing: boolean, rawTagName: string): string {
  const lowerName = rawTagName.toLowerCase();
  const canonicalName = TAG_ALIASES[lowerName] ?? lowerName;

  if (!ALLOWED_TAGS.has(canonicalName)) {
    return '';
  }

  if (canonicalName === 'br') {
    if (isClosing) {
      return '';
    }
    return '<br>';
  }

  if (isClosing) {
    return `</${canonicalName}>`;
  }
  return `<${canonicalName}>`;
}

/**
 * Runs one pass of comment/script/style removal and strict allowlist filtering.
 *
 * @param html Candidate HTML string.
 * @returns Single-pass sanitized HTML string.
 */
function runSanitizePass(html: string): string {
  const withoutBlocks = stripDangerousBlocks(html);
  const filtered = withoutBlocks.replace(
    HTML_TAG_PATTERN,
    (_fullMatch: string, slash: string, tagName: string): string => {
      return normalizeAllowedTag(slash === '/', tagName);
    },
  );
  return filtered.replace(UNCLOSED_TAG_PATTERN, '');
}

/**
 * Sanitizes rich-text note HTML against Kith's strict allowlist (`p`,
 * `strong`, `b`, `em`, `i`, `u`, `ul`, `ol`, `li`, `br`). Normalizes `<b>` to
 * `<strong>` and `<i>` to `<em>`, removes all attributes, comments, scripts,
 * and styles, and strips disallowed tags while preserving safe text.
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

  return current;
}

/**
 * Extracts normalized plain text from sanitized note HTML for search indexing
 * and empty-note checks.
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
  const decoded = withoutTags.replace(
    ENTITY_PATTERN,
    (entity: string): string => {
      return HTML_ENTITY_MAP[entity.toLowerCase()] ?? entity;
    },
  );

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
