CREATE TABLE IF NOT EXISTS feedback_submissions (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('suggestion', 'bug', 'correction', 'other')),
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  contact TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewed', 'in_progress', 'resolved', 'dismissed')),
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_feedback_created_at
  ON feedback_submissions (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_feedback_status_created_at
  ON feedback_submissions (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_feedback_ip_hash_created_at
  ON feedback_submissions (ip_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash TEXT NOT NULL,
  attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_admin_login_attempts_ip_time
  ON admin_login_attempts (ip_hash, attempted_at DESC);

CREATE TABLE IF NOT EXISTS audio_archive (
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
CREATE INDEX IF NOT EXISTS idx_audio_archive_created_at ON audio_archive (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audio_archive_collection ON audio_archive (collection, created_at DESC);
