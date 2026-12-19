-- Positive / negative behaviours recorded by leaders for a member (catalog: src/domain/behaviors.js).
-- Feedback, separate from `warnings` (sanctions). `type` is copied from the catalog for counting.
CREATE TABLE behaviors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  behavior_key TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('pozitiv', 'negativ')),
  note TEXT,
  recorded_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_behaviors_member ON behaviors(member_id, created_at);
