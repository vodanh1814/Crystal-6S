import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isValidCalendarDate,
  extractVietnamDate,
  resolvePhotoDate,
  enrichPhotoDate,
  resolveEffectiveFixedDate,
  resolveUploadPhotoDate,
  validateAdminEditDate,
} from './photoDate.ts';
import {
  extractVietnamDate as clientExtractVietnamDate,
  resolveDisplayPhotoDate,
} from '../../src/lib/date.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

test('isValidCalendarDate validates real calendar dates and rejects invalid ones', () => {
  assert.equal(isValidCalendarDate('2026-12-17'), true);
  assert.equal(isValidCalendarDate('2024-02-29'), true); // leap year
  assert.equal(isValidCalendarDate('2026-02-29'), false); // non-leap year
  assert.equal(isValidCalendarDate('2026-02-30'), false);
  assert.equal(isValidCalendarDate('2026-13-01'), false);
  assert.equal(isValidCalendarDate('2026-00-10'), false);
  assert.equal(isValidCalendarDate('17-12-2026'), false);
  assert.equal(isValidCalendarDate(''), false);
});

test('extractVietnamDate preserves plain YYYY-MM-DD and shifts UTC timestamps to UTC+7', () => {
  // Plain calendar date stays unchanged
  assert.equal(extractVietnamDate('2026-12-17'), '2026-12-17');
  assert.equal(clientExtractVietnamDate('2026-12-17'), '2026-12-17');

  // UTC morning stays same Vietnam calendar day
  assert.equal(extractVietnamDate('2026-12-17 03:30:00'), '2026-12-17');
  assert.equal(clientExtractVietnamDate('2026-12-17 03:30:00'), '2026-12-17');

  // UTC 18:30:00 rolls over to next Vietnam day (01:30:00 UTC+7)
  assert.equal(extractVietnamDate('2026-12-17 18:30:00'), '2026-12-18');
  assert.equal(clientExtractVietnamDate('2026-12-17 18:30:00'), '2026-12-18');

  // ISO Z timestamp
  assert.equal(extractVietnamDate('2026-12-17T17:00:00.000Z'), '2026-12-18');
  assert.equal(clientExtractVietnamDate('2026-12-17T17:00:00.000Z'), '2026-12-18');

  assert.equal(extractVietnamDate(null), '');
  assert.equal(clientExtractVietnamDate(undefined), '');
});

test('resolvePhotoDate, enrichPhotoDate, and resolveDisplayPhotoDate prefer photo_date with created_at fallback', () => {
  assert.equal(
    resolvePhotoDate({ photo_date: '2026-12-10', created_at: '2026-12-17 04:00:00' }),
    '2026-12-10'
  );
  assert.equal(
    resolvePhotoDate({ photo_date: null, created_at: '2026-12-17 18:00:00' }),
    '2026-12-18'
  );
  assert.equal(
    resolveDisplayPhotoDate('2026-12-10', '2026-12-17 04:00:00'),
    '2026-12-10'
  );
  assert.equal(
    resolveDisplayPhotoDate(null, '2026-12-17 18:00:00'),
    '2026-12-18'
  );

  const enriched = enrichPhotoDate({ id: 7, kind: 'after', created_at: '2026-12-17 02:00:00' });
  assert.equal(enriched.photo_date, '2026-12-17');
});

test('resolveEffectiveFixedDate selects latest valid date across after photos or uses fallback', () => {
  const photos = [
    { photo_date: '2026-12-10', created_at: '2026-12-17 01:00:00' },
    { photo_date: '2026-12-14', created_at: '2026-12-17 01:00:00' },
    { photo_date: null, created_at: '2026-12-12 01:00:00' },
  ];
  assert.equal(resolveEffectiveFixedDate(photos, '2026-12-17'), '2026-12-14');
  assert.equal(resolveEffectiveFixedDate([], '2026-12-17'), '2026-12-17');
});

test('resolveUploadPhotoDate restricts custom date editing to Admin uploading after photos only', () => {
  const today = '2026-12-17';

  // Non-admin uploading 'after' photo: always forced to today, ignoring requestedDate
  assert.deepEqual(
    resolveUploadPhotoDate({
      kind: 'after',
      isUserAdmin: false,
      requestedDate: '2026-12-10',
      today,
    }),
    { ok: true, photoDate: today }
  );

  // Admin uploading 'before' photo: always forced to today, ignoring requestedDate
  assert.deepEqual(
    resolveUploadPhotoDate({
      kind: 'before',
      isUserAdmin: true,
      requestedDate: '2026-12-10',
      today,
    }),
    { ok: true, photoDate: today }
  );

  // Admin uploading 'after' photo without date: defaults to today
  assert.deepEqual(
    resolveUploadPhotoDate({
      kind: 'after',
      isUserAdmin: true,
      requestedDate: '',
      today,
    }),
    { ok: true, photoDate: today }
  );

  // Admin uploading 'after' photo with past or today date: accepted
  assert.deepEqual(
    resolveUploadPhotoDate({
      kind: 'after',
      isUserAdmin: true,
      requestedDate: '2026-12-12',
      today,
    }),
    { ok: true, photoDate: '2026-12-12' }
  );

  // Admin uploading 'after' photo with future or invalid date: rejected
  assert.equal(
    resolveUploadPhotoDate({
      kind: 'after',
      isUserAdmin: true,
      requestedDate: '2026-12-18',
      today,
    }).ok,
    false
  );
  assert.equal(
    resolveUploadPhotoDate({
      kind: 'after',
      isUserAdmin: true,
      requestedDate: '2026-02-30',
      today,
    }).ok,
    false
  );
});

test('validateAdminEditDate accepts today/past dates and rejects future or malformed dates', () => {
  const today = '2026-12-17';
  assert.deepEqual(validateAdminEditDate('2026-12-17', today), { ok: true, date: '2026-12-17' });
  assert.deepEqual(validateAdminEditDate('2026-12-01', today), { ok: true, date: '2026-12-01' });
  assert.equal(validateAdminEditDate('2026-12-18', today).ok, false);
  assert.equal(validateAdminEditDate('invalid-date', today).ok, false);
  assert.equal(validateAdminEditDate('', today).ok, false);
});

test('Migration, API routes, and UI enforce Admin-only improvement date editing safely', () => {
  const initSql = readProjectFile('migrations/0001_init.sql');
  const photoDateMigration = readProjectFile('migrations/0009_photo_date.sql');
  const photosRoute = readProjectFile('worker/routes/photos.ts');
  const findingsRoute = readProjectFile('worker/routes/findings.ts');
  const approvalModal = readProjectFile('src/components/PhotoApprovalModal.tsx');
  const photoUpload = readProjectFile('src/components/PhotoUpload.tsx');
  const findingDetail = readProjectFile('src/pages/FindingDetail.tsx');

  // Avoid duplicate column in 0001_init.sql while adding photo_date in 0009_photo_date.sql
  assert.doesNotMatch(initSql, /\bphoto_date\b/);
  assert.match(photoDateMigration, /ALTER TABLE photos ADD COLUMN photo_date TEXT;/);

  // Worker routes enforce isAdmin and sync findings.fixed_at
  assert.match(photosRoute, /photosRouter\.patch\('\/:id'/);
  assert.match(photosRoute, /if \(!isAdmin\(user\)\)/);
  assert.match(photosRoute, /photo\.kind !== 'after'/);
  assert.match(photosRoute, /UPDATE findings SET fixed_at = \? WHERE id = \?/);

  assert.match(findingsRoute, /resolveUploadPhotoDate/);
  assert.match(findingsRoute, /resolveEffectiveFixedDate/);
  assert.match(findingsRoute, /findingsRouter\.patch\('\/:id\/fix-date'/);

  // UI gates date controls on Admin / allowDateEdit / canEditDate
  assert.match(approvalModal, /allowDateEdit && kind === 'after'/);
  assert.match(photoUpload, /allowDateEdit=\{Boolean\(canEditDate && kind === 'after'\)\}/);
  assert.match(photoUpload, /canEditDate && onEditPhotoDate/);
  assert.match(findingDetail, /canEditDate=\{isAdmin\}/);
  assert.match(findingDetail, /\/findings\/\$\{id\}\/fix-date/);
});
