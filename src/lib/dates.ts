/**
 * @fileoverview Timezone-safe calendar date utilities for YYYY-MM-DD dates.
 * Uses explicit UTC calendar arithmetic so local timezone offsets and DST
 * transitions never shift meetup dates by a day.
 */

const MS_PER_DAY = 86_400_000;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const NOTE_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * Parses and validates a YYYY-MM-DD calendar date into a UTC midnight Date.
 * Rejects impossible calendar dates such as 2026-02-30 or 2026-13-01.
 *
 * @param value Candidate calendar date string.
 * @returns UTC midnight Date instance, or null when invalid.
 */
function parseIsoDateToUtcDate(value: string): Date | null {
  const match = ISO_DATE_PATTERN.exec(value);
  if (match === null) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const utcDate = new Date(0);
  utcDate.setUTCFullYear(year, month - 1, day);
  utcDate.setUTCHours(0, 0, 0, 0);

  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  return utcDate;
}

/** Converts a validated YYYY-MM-DD date string into a UTC midnight timestamp. */
function parseIsoDateToUtcMs(isoDate: string): number {
  const utcDate = parseIsoDateToUtcDate(isoDate);
  if (utcDate === null) {
    throw new Error(`Invalid ISO calendar date: "${isoDate}".`);
  }
  return utcDate.getTime();
}

/** Formats calendar components into a zero-padded YYYY-MM-DD string. */
function formatIsoDateParts(year: number, month: number, day: number): string {
  const paddedYear = String(year).padStart(4, '0');
  const paddedMonth = String(month).padStart(2, '0');
  const paddedDay = String(day).padStart(2, '0');
  return `${paddedYear}-${paddedMonth}-${paddedDay}`;
}

/**
 * Validates whether a string is a real calendar date in YYYY-MM-DD format.
 *
 * @param value Candidate date string to validate.
 * @returns True when the string represents a valid YYYY-MM-DD calendar date.
 */
export function isValidIsoDate(value: string): boolean {
  return parseIsoDateToUtcDate(value) !== null;
}

/**
 * Returns today's calendar date in the caller's local timezone as YYYY-MM-DD.
 *
 * @param now Optional Date instance for deterministic testing.
 * @returns Local calendar date string in YYYY-MM-DD format.
 */
export function getTodayLocalIso(now: Date = new Date()): string {
  return formatIsoDateParts(
    now.getFullYear(),
    now.getMonth() + 1,
    now.getDate(),
  );
}

/**
 * Subtracts a whole number of calendar days from a YYYY-MM-DD date using pure
 * UTC calendar arithmetic so DST changes never cause off-by-one shifts.
 *
 * @param baseIso Starting calendar date in YYYY-MM-DD format.
 * @param days Whole number of days to subtract (negative values add days).
 * @returns Resulting calendar date in YYYY-MM-DD format.
 */
export function subtractDaysIso(baseIso: string, days: number): string {
  if (!Number.isFinite(days)) {
    throw new Error(`Invalid day offset: ${String(days)}.`);
  }

  const baseUtcMs = parseIsoDateToUtcMs(baseIso);
  const shiftedDate = new Date(baseUtcMs - Math.trunc(days) * MS_PER_DAY);
  if (!Number.isFinite(shiftedDate.getTime())) {
    throw new Error(`Date offset overflow for "${baseIso}" by ${String(days)} days.`);
  }
  const year = shiftedDate.getUTCFullYear();
  if (year < 0 || year > 9999) {
    throw new Error(`Shifted year ${String(year)} is outside valid YYYY-MM-DD bounds (0000-9999).`);
  }
  return formatIsoDateParts(
    year,
    shiftedDate.getUTCMonth() + 1,
    shiftedDate.getUTCDate(),
  );
}

/**
 * Computes the signed calendar-day difference between a note date and today.
 * Positive values indicate days in the past; negative values indicate future
 * dates.
 *
 * @param noteDateIso Note calendar date in YYYY-MM-DD format.
 * @param todayIso Reference "today" calendar date in YYYY-MM-DD format.
 * @returns Whole number of calendar days elapsed since noteDateIso.
 */
export function daysBetweenLocalDates(
  noteDateIso: string,
  todayIso: string = getTodayLocalIso(),
): number {
  const noteUtcMs = parseIsoDateToUtcMs(noteDateIso);
  const todayUtcMs = parseIsoDateToUtcMs(todayIso);
  const dayDiff = Math.round((todayUtcMs - noteUtcMs) / MS_PER_DAY);
  return dayDiff === 0 ? 0 : dayDiff;
}

/**
 * Formats a computed meetup recency count into a human-readable badge label.
 *
 * @param daysSinceMet Whole days since the latest meetup, or null if never met.
 * @returns Display label for friend directory rows and profile headers.
 */
export function formatDaysSinceMet(daysSinceMet: number | null): string {
  if (daysSinceMet === null || !Number.isFinite(daysSinceMet)) {
    return 'No meetups yet';
  }
  const wholeDays = Math.trunc(daysSinceMet);
  if (wholeDays === 0) {
    return 'Met today';
  }
  if (wholeDays === 1) {
    return '1 day ago';
  }
  if (wholeDays > 1) {
    return `${wholeDays} days ago`;
  }
  return `In ${Math.abs(wholeDays)}d`;
}

/**
 * Formats a YYYY-MM-DD calendar date into a readable label such as
 * "Nov 27, 2026" using UTC formatting so local timezones cannot shift the day.
 *
 * @param noteDateIso Note calendar date in YYYY-MM-DD format.
 * @returns Human-readable date string, or the raw input if invalid.
 */
export function formatNoteDateDisplay(noteDateIso: string): string {
  const utcDate = parseIsoDateToUtcDate(noteDateIso);
  if (utcDate === null) {
    return noteDateIso;
  }
  return NOTE_DATE_FORMATTER.format(utcDate);
}
