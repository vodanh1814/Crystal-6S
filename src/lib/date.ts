/**
 * Client-side Vietnam time (UTC+7) date helpers.
 */

export function getVietnamToday(now: Date = new Date()): string {
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 10);
}

export function getVietnamCurrentMonth(now: Date = new Date()): string {
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 7);
}

export function getVietnamCurrentYear(now: Date = new Date()): number {
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vnTime.getUTCFullYear();
}

export const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Converts a month number (1..12), a 2-digit string ('01'..'12'),
 * or a 'YYYY-MM' string ('2026-10') into its English short month name ('Jan'..'Dec').
 */
export function getMonthShortName(monthInput: number | string | null | undefined): string {
  if (monthInput === null || monthInput === undefined) return '';
  let mNum: number;
  if (typeof monthInput === 'number') {
    mNum = monthInput;
  } else {
    const str = String(monthInput).trim();
    const parts = str.split('-');
    mNum = parseInt(parts[parts.length - 1], 10);
  }
  if (isNaN(mNum) || mNum < 1 || mNum > 12) return String(monthInput);
  return MONTH_SHORT_NAMES[mNum - 1];
}

/**
 * Formats 'YYYY-MM' into 'Jan 2026', 'Feb 2026', etc.
 */
export function formatMonthYear(monthInput: string | null | undefined): string {
  if (!monthInput) return '';
  const str = String(monthInput).trim();
  const match = str.match(/^(\d{4})-(\d{1,2})$/);
  if (match) {
    const year = match[1];
    const mNum = parseInt(match[2], 10);
    if (mNum >= 1 && mNum <= 12) {
      return `${MONTH_SHORT_NAMES[mNum - 1]} ${year}`;
    }
  }
  return getMonthShortName(str);
}

const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMP_REGEX = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/;

function isValidCalendarDate(dateStr: string): boolean {
  const match = CALENDAR_DATE_REGEX.exec(dateStr);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Extracts a Vietnam (UTC+7) YYYY-MM-DD calendar date from a plain date or UTC timestamp.
 * Plain YYYY-MM-DD dates are preserved verbatim without timezone drift.
 */
export function extractVietnamDate(timestampOrDate?: string | null): string {
  const trimmed = String(timestampOrDate || '').trim();
  if (!trimmed) return '';
  if (isValidCalendarDate(trimmed)) return trimmed;

  const tsMatch = TIMESTAMP_REGEX.exec(trimmed);
  if (tsMatch) {
    const y = Number(tsMatch[1]);
    const m = Number(tsMatch[2]);
    const d = Number(tsMatch[3]);
    const hh = Number(tsMatch[4]);
    const mm = Number(tsMatch[5]);
    const ss = tsMatch[6] ? Number(tsMatch[6]) : 0;
    if (isValidCalendarDate(`${tsMatch[1]}-${tsMatch[2]}-${tsMatch[3]}`)) {
      const utcMs = Date.UTC(y, m - 1, d, hh, mm, ss);
      return new Date(utcMs + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    }
  }

  const prefix = trimmed.slice(0, 10);
  return isValidCalendarDate(prefix) ? prefix : '';
}

/**
 * Resolves the display calendar date for a photo (prefers explicit `photo_date`, falls back to `created_at`).
 */
export function resolveDisplayPhotoDate(
  photoDate?: string | null,
  createdAt?: string | null
): string {
  const explicit = String(photoDate || '').trim();
  if (explicit && isValidCalendarDate(explicit)) return explicit;
  return extractVietnamDate(createdAt);
}
