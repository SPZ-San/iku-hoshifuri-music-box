-- Audio publishing migration for the existing Audio Archive.
-- Run once in the iku-music-box-feedback D1 database before deploying the new Worker.
-- Existing is_published values represented the old "Mark Ready" flag.
-- D1 enforces foreign keys and ignores PRAGMA foreign_keys=OFF.
-- Defer foreign-key checks until the migration batch completes.
PRAGMA defer_foreign_keys=ON;
ALTER TABLE audio_archive RENAME TO audio_archive_legacy;
CREATE TABLE audio_archive (
  id TEXT PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT,
  collection TEXT NOT NULL CHECK (collection IN ('Songs', 'Performances', 'Miscellaneous', 'Twitter Audio Post', 'Other')),
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  is_ready INTEGER NOT NULL DEFAULT 0 CHECK (is_ready IN (0, 1)),
  is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO audio_archive (id, object_key, filename, title, artist, collection, content_type, size_bytes, is_ready, is_published, created_at, updated_at)
SELECT id, object_key, filename, title, artist, collection, content_type, size_bytes, is_published, 0, created_at, updated_at
FROM audio_archive_legacy;
DROP TABLE audio_archive_legacy;
CREATE INDEX IF NOT EXISTS idx_audio_archive_created_at ON audio_archive (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audio_archive_collection ON audio_archive (collection, created_at DESC);
