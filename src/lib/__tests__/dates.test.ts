/**
 * @fileoverview Unit tests for timezone-safe calendar date helpers in
 * src/lib/dates.ts.
 */

import { describe, expect, it } from 'vitest';

import {
  daysBetweenLocalDates,
  formatDaysSinceMet,
  formatNoteDateDisplay,
  getTodayLocalIso,
  isValidIsoDate,
  subtractDaysIso,
} from '@/lib/dates';

describe('getTodayLocalIso', () => {
  it('formats local year, month, and day with zero padding', () => {
    const earlyJan = new Date(2026, 0, 5, 23, 59, 59);
    const lateNov = new Date(2026, 10, 27, 0, 1, 0);

    expect(getTodayLocalIso(earlyJan)).toBe('2026-01-05');
    expect(getTodayLocalIso(lateNov)).toBe('2026-11-27');
  });
});

describe('isValidIsoDate', () => {
  it('accepts valid YYYY-MM-DD dates including leap days', () => {
    expect(isValidIsoDate('2026-11-27')).toBe(true);
    expect(isValidIsoDate('2024-02-29')).toBe(true);
    expect(isValidIsoDate('2000-02-29')).toBe(true);
  });

  it('rejects impossible calendar dates and malformed strings', () => {
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2025-02-29')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('2026-00-10')).toBe(false);
    expect(isValidIsoDate('2026-04-31')).toBe(false);
    expect(isValidIsoDate('2026-1-5')).toBe(false);
    expect(isValidIsoDate('not-a-date')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
  });
});

describe('subtractDaysIso', () => {
  it('handles month, year, and leap-year boundaries', () => {
    expect(subtractDaysIso('2026-11-27', 0)).toBe('2026-11-27');
    expect(subtractDaysIso('2026-03-01', 1)).toBe('2026-02-28');
    expect(subtractDaysIso('2024-03-01', 1)).toBe('2024-02-29');
    expect(subtractDaysIso('2026-01-01', 1)).toBe('2025-12-31');
    expect(subtractDaysIso('2026-11-27', -3)).toBe('2026-11-30');
  });

  it('is immune to DST spring-forward and fall-back transitions', () => {
    // US DST 2026: Spring forward on March 8, Fall back on November 1.
    expect(subtractDaysIso('2026-03-09', 2)).toBe('2026-03-07');
    expect(subtractDaysIso('2026-11-02', 2)).toBe('2026-10-31');
  });

  it('throws an Error for invalid inputs and out-of-range offsets', () => {
    expect(() => subtractDaysIso('2026-02-30', 1)).toThrow(Error);
    expect(() => subtractDaysIso('2026-11-27', Number.NaN)).toThrow(Error);
    expect(() => subtractDaysIso('2026-01-01', 1e15)).toThrow(Error);
    expect(() => subtractDaysIso('0000-01-01', 1)).toThrow(Error);
    expect(() => subtractDaysIso('9999-12-31', -1)).toThrow(Error);
  });
});

describe('daysBetweenLocalDates', () => {
  it('returns exact calendar-day deltas across past, present, and future', () => {
    expect(Object.is(daysBetweenLocalDates('2026-11-27', '2026-11-27'), 0)).toBe(
      true,
    );
    expect(daysBetweenLocalDates('2026-11-26', '2026-11-27')).toBe(1);
    expect(daysBetweenLocalDates('2026-11-04', '2026-11-27')).toBe(23);
    expect(daysBetweenLocalDates('2026-11-30', '2026-11-27')).toBe(-3);
  });

  it('computes exact day counts across DST and leap-year boundaries', () => {
    expect(daysBetweenLocalDates('2026-03-07', '2026-03-09')).toBe(2);
    expect(daysBetweenLocalDates('2026-10-31', '2026-11-02')).toBe(2);
    expect(daysBetweenLocalDates('2024-02-28', '2024-03-01')).toBe(2);
    expect(daysBetweenLocalDates('2025-02-28', '2025-03-01')).toBe(1);
  });

  it('throws an Error on invalid ISO calendar dates', () => {
    expect(() => daysBetweenLocalDates('2026-02-30', '2026-11-27')).toThrow(
      Error,
    );
  });
});

describe('formatDaysSinceMet', () => {
  it('formats null, today, singular, plural, and future counts', () => {
    expect(formatDaysSinceMet(null)).toBe('No meetups yet');
    expect(formatDaysSinceMet(0)).toBe('Met today');
    expect(formatDaysSinceMet(1)).toBe('1 day ago');
    expect(formatDaysSinceMet(14)).toBe('14 days ago');
    expect(formatDaysSinceMet(-5)).toBe('In 5d');
  });

  it('handles NaN, Infinity, and fractional day inputs safely', () => {
    expect(formatDaysSinceMet(Number.NaN)).toBe('No meetups yet');
    expect(formatDaysSinceMet(Number.POSITIVE_INFINITY)).toBe('No meetups yet');
    expect(formatDaysSinceMet(Number.NEGATIVE_INFINITY)).toBe('No meetups yet');
    expect(formatDaysSinceMet(0.5)).toBe('Met today');
    expect(formatDaysSinceMet(1.9)).toBe('1 day ago');
  });
});

describe('formatNoteDateDisplay', () => {
  it('formats YYYY-MM-DD in UTC without timezone day shifting', () => {
    expect(formatNoteDateDisplay('2026-11-27')).toBe('Nov 27, 2026');
    expect(formatNoteDateDisplay('2026-01-01')).toBe('Jan 1, 2026');
    expect(formatNoteDateDisplay('2024-02-29')).toBe('Feb 29, 2024');
  });

  it('returns the raw value when given an invalid date string', () => {
    expect(formatNoteDateDisplay('invalid-date')).toBe('invalid-date');
  });
});
