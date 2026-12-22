-- Spotify migration: independent from legacy MusicBrainz subscriptions.
CREATE TABLE IF NOT EXISTS spotify_artists (
  spotify_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  image_url TEXT,
  last_checked TEXT
);
CREATE TABLE IF NOT EXISTS spotify_subscriptions (
  chat_id TEXT NOT NULL,
  spotify_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(chat_id,spotify_id)
);
CREATE TABLE IF NOT EXISTS spotify_notifications (
  chat_id TEXT NOT NULL,
  album_id TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(chat_id,album_id)
);
CREATE INDEX IF NOT EXISTS idx_spotify_artist_checked ON spotify_artists(last_checked);
-- Old MusicBrainz subscriptions remain intact but are not automatically mapped.
