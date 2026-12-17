-- Crystal 5S Audit - 0009_photo_date.sql
-- Store Vietnam calendar date (YYYY-MM-DD) for each photo.
-- Defaults to upload date for non-admin users; Admin can set/edit date on improvement ('after') photos.

ALTER TABLE photos ADD COLUMN photo_date TEXT;

UPDATE photos
SET photo_date = date(datetime(created_at, '+7 hours'))
WHERE photo_date IS NULL AND created_at IS NOT NULL AND length(created_at) >= 19;

UPDATE photos
SET photo_date = substr(created_at, 1, 10)
WHERE photo_date IS NULL AND created_at IS NOT NULL AND length(created_at) >= 10;
