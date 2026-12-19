-- Mobile apps (2026-10-22): one row per installed app. token = APNs device token (ios) or ntfy topic (android);
-- secret_hash = sha256 hex of the android heartbeat secret.
CREATE TABLE devices (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK(platform IN ('ios','android')),
  token TEXT NOT NULL UNIQUE,
  secret_hash TEXT,
  app_version TEXT,
  push_enabled INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_devices_member ON devices(member_id);
