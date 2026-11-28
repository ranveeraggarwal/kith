/**
 * @fileoverview Shared field length constants and pure validation helpers
 * enforced across Kith forms, IndexedDB writes, and Google Drive JSON imports.
 */

/** Maximum character length for a friend's first name. */
export const MAX_FRIEND_NAME_LENGTH = 100;

/** Maximum character length for a friend's last name or context tag. */
export const MAX_FRIEND_TAG_LENGTH = 100;

/** Maximum character length for a friend's pinned context notes. */
export const MAX_PINNED_CONTEXT_LENGTH = 5_000;

/** Maximum character length for sanitized note HTML. */
export const MAX_NOTE_HTML_LENGTH = 100_000;

/** Maximum character length for extracted plain-text note content. */
export const MAX_NOTE_TEXT_LENGTH = 100_000;

/**
 * Trims and validates a friend's first name against required and max-length rules.
 *
 * @param value Raw first name input.
 * @returns Trimmed, non-empty first name within `MAX_FRIEND_NAME_LENGTH`.
 */
export function validateFirstName(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error('First name is required.');
  }
  if (trimmed.length > MAX_FRIEND_NAME_LENGTH) {
    throw new Error(
      `First name must be ${MAX_FRIEND_NAME_LENGTH} characters or fewer.`,
    );
  }
  return trimmed;
}

/**
 * Trims and validates an optional friend last name or context tag.
 *
 * @param value Raw optional tag input.
 * @returns Trimmed tag within `MAX_FRIEND_TAG_LENGTH`, or `null` when blank.
 */
export function validateLastNameOrTag(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_FRIEND_TAG_LENGTH) {
    throw new Error(
      `Last name or context tag must be ${MAX_FRIEND_TAG_LENGTH} characters or fewer.`,
    );
  }
  return trimmed;
}

/**
 * Trims and validates a friend's pinned context field.
 *
 * @param value Raw optional pinned context input.
 * @returns Trimmed pinned context within `MAX_PINNED_CONTEXT_LENGTH`.
 */
export function validatePinnedContext(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (trimmed.length > MAX_PINNED_CONTEXT_LENGTH) {
    throw new Error('Pinned context must be 5,000 characters or fewer.');
  }
  return trimmed;
}

/**
 * Validates post-sanitization note HTML and plain-text character lengths.
 *
 * @param contentHtml Sanitized note HTML string.
 * @param contentText Extracted plain-text note string.
 */
export function assertValidNoteLengths(
  contentHtml: string,
  contentText: string,
): void {
  if (contentText.length > MAX_NOTE_TEXT_LENGTH) {
    throw new Error('Note text must be 100,000 characters or fewer.');
  }
  if (contentHtml.length > MAX_NOTE_HTML_LENGTH) {
    throw new Error(
      'Note content is too long to save (maximum 100,000 characters).',
    );
  }
}
