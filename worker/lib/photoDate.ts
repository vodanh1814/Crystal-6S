/**
 * Pure calendar-date and photo-date helpers for Worker routes.
 * Self-contained with zero external imports to respect tsconfig.worker.json boundaries.
 */

export interface PhotoDateSource {
  photo_date?: string | null;
  created_at?: string | null;
}

const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMP_REGEX = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/;

/**
 * Validates that a string is a real Gregorian calendar date in YYYY-MM-DD format.
 */
export function isValidCalendarDate(dateStr: string): boolean {
  const match = CALENDAR_DATE_REGEX.exec(dateStr);
  if (!match) return false;

  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;

  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Extracts a Vietnam (UTC+7) YYYY-MM-DD calendar date from a plain date or SQLite/ISO UTC timestamp.
 * Plain YYYY-MM-DD values are returned verbatim to avoid timezone drift.
 */
export function extractVietnamDate(timestampOrDate?: string | null): string {
  const trimmed = String(timestampOrDate || '').trim();
  if (!trimmed) return '';

  if (isValidCalendarDate(trimmed)) {
    return trimmed;
  }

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
      const vnDate = new Date(utcMs + 7 * 60 * 60 * 1000);
      return vnDate.toISOString().slice(0, 10);
    }
  }

  const prefix = trimmed.slice(0, 10);
  if (isValidCalendarDate(prefix)) {
    return prefix;
  }

  return '';
}

/**
 * Resolves the effective display/reporting date for a photo row.
 */
export function resolvePhotoDate(photo: PhotoDateSource): string {
  const explicit = String(photo.photo_date || '').trim();
  if (explicit && isValidCalendarDate(explicit)) {
    return explicit;
  }
  return extractVietnamDate(photo.created_at);
}

/**
 * Attaches a resolved `photo_date` string onto a photo object for API responses.
 */
export function enrichPhotoDate<T extends PhotoDateSource>(photo: T): T & { photo_date: string } {
  return {
    ...photo,
    photo_date: resolvePhotoDate(photo),
  };
}

/**
 * Picks the latest valid Vietnam calendar date across improvement ('after') photos,
 * or falls back to `fallbackDate` when none are valid.
 */
export function resolveEffectiveFixedDate(
  afterPhotos: ReadonlyArray<PhotoDateSource>,
  fallbackDate: string
): string {
  let latest = '';
  for (const photo of afterPhotos) {
    const d = resolvePhotoDate(photo);
    if (d && isValidCalendarDate(d) && d > latest) {
      latest = d;
    }
  }
  return latest || fallbackDate;
}

/**
 * Determines the `photo_date` to persist when uploading a photo.
 * Only Admin uploading an 'after' photo may override the date (never in the future);
 * all other uploads default to `today`.
 */
export function resolveUploadPhotoDate(params: {
  kind: 'before' | 'after';
  isUserAdmin: boolean;
  requestedDate?: string | null;
  today: string;
}): { ok: true; photoDate: string } | { ok: false; error: string } {
  if (params.kind === 'after' && params.isUserAdmin) {
    const trimmed = String(params.requestedDate || '').trim();
    if (!trimmed) {
      return { ok: true, photoDate: params.today };
    }
    if (!isValidCalendarDate(trimmed)) {
      return { ok: false, error: 'Invalid photo date format (expected YYYY-MM-DD)' };
    }
    if (trimmed > params.today) {
      return { ok: false, error: 'Improvement photo date cannot be in the future' };
    }
    return { ok: true, photoDate: trimmed };
  }

  return { ok: true, photoDate: params.today };
}

/**
 * Validates an Admin-edited improvement date (YYYY-MM-DD, not in the future).
 */
export function validateAdminEditDate(
  rawDate: unknown,
  today: string
): { ok: true; date: string } | { ok: false; error: string } {
  const trimmed = String(rawDate || '').trim();
  if (!isValidCalendarDate(trimmed)) {
    return { ok: false, error: 'Invalid date format (expected YYYY-MM-DD)' };
  }
  if (trimmed > today) {
    return { ok: false, error: 'Improvement date cannot be in the future' };
  }
  return { ok: true, date: trimmed };
}
