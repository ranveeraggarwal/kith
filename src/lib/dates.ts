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
 * Parses a YYYY-MM-DD string into numeric calendar components if valid.
 *
 * @param value Candidate calendar date string.
 * @returns Parsed year, month (1-12), and day (1-31), or null if invalid.
 */
function parseIsoDateParts(
  value: string,
): { year: number; month: number; day: number } | null {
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

  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  probe.setUTCHours(0, 0, 0, 0);

  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

/**
 * Converts a validated YYYY-MM-DD date string into a UTC midnight timestamp.
 *
 * @param isoDate Calendar date in YYYY-MM-DD format.
 * @returns Milliseconds since the Unix epoch at UTC midnight.
 */
function parseIsoDateToUtcMs(isoDate: string): number {
  const parts = parseIsoDateParts(isoDate);
  if (parts === null) {
    throw new Error(`Invalid ISO calendar date: "${isoDate}".`);
  }

  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * Formats calendar components into a zero-padded YYYY-MM-DD string.
 *
 * @param year Full calendar year.
 * @param month Calendar month (1-12).
 * @param day Day of month (1-31).
 * @returns ISO calendar date string.
 */
function formatIsoDateParts(year: number, month: number, day: number): string {
  const paddedYear = String(year).padStart(4, '0');
  const paddedMonth = String(month).padStart(2, '0');
  const paddedDay = String(day).padStart(2, '0');
  return `${paddedYear}-${paddedMonth}-${paddedDay}`;
}

/**
 * Validates whether a string is a real calendar date in YYYY-MM-DD format.
 * Rejects impossible calendar dates such as 2026-02-30 or 2026-13-01.
 *
 * @param value Candidate date string to validate.
 * @returns True when the string represents a valid YYYY-MM-DD calendar date.
 */
export function isValidIsoDate(value: string): boolean {
  return parseIsoDateParts(value) !== null;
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
  return formatIsoDateParts(
    shiftedDate.getUTCFullYear(),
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
  if (dayDiff === 0) {
    return 0;
  }
  return dayDiff;
}

/**
 * Formats a computed meetup recency count into a human-readable badge label.
 *
 * @param daysSinceMet Whole days since the latest meetup, or null if never met.
 * @returns Display label for friend directory rows and profile headers.
 */
export function formatDaysSinceMet(daysSinceMet: number | null): string {
  if (daysSinceMet === null) {
    return 'No meetups yet';
  }
  if (daysSinceMet === 0) {
    return 'Met today';
  }
  if (daysSinceMet === 1) {
    return '1 day ago';
  }
  if (daysSinceMet > 1) {
    return `${daysSinceMet} days ago`;
  }
  return `In ${Math.abs(daysSinceMet)}d`;
}

/**
 * Formats a YYYY-MM-DD calendar date into a readable label such as
 * "Nov 27, 2026" using UTC formatting so local timezones cannot shift the day.
 *
 * @param noteDateIso Note calendar date in YYYY-MM-DD format.
 * @returns Human-readable date string, or the raw input if invalid.
 */
export function formatNoteDateDisplay(noteDateIso: string): string {
  const parts = parseIsoDateParts(noteDateIso);
  if (parts === null) {
    return noteDateIso;
  }

  const utcDate = new Date(0);
  utcDate.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  utcDate.setUTCHours(0, 0, 0, 0);
  return NOTE_DATE_FORMATTER.format(utcDate);
}
