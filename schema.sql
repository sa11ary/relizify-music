CREATE TABLE IF NOT EXISTS users (
  chat_id TEXT PRIMARY KEY,
  first_name TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS artists (
  mbid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  last_checked TEXT
);
CREATE TABLE IF NOT EXISTS subscriptions (
  chat_id TEXT NOT NULL,
  artist_mbid TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(chat_id, artist_mbid)
);
CREATE TABLE IF NOT EXISTS notifications (
  chat_id TEXT NOT NULL,
  release_mbid TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(chat_id, release_mbid)
);
CREATE INDEX IF NOT EXISTS idx_artist_checked ON artists(last_checked);
