-- Caiet de inginerie + Outreach (docs/design-caiet-outreach.md). Lists (subsystems, types, awards, audiences,
-- sponsor statuses/levels/benefits) live in src/domain/rules.js; files under data/jurnal/ (never served statically).
CREATE TABLE notebook_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_date TEXT NOT NULL, -- YYYY-MM-DD
  subsystem TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  work_done TEXT,
  decision TEXT,
  options_compared TEXT,
  decision_reason TEXT,
  test_method TEXT,
  test_result TEXT,
  test_value REAL,
  test_unit TEXT,
  lesson TEXT,
  next_steps TEXT,
  awards TEXT NOT NULL DEFAULT '[]', -- JSON array of rules.PORTFOLIO_AWARDS keys
  session_id INTEGER REFERENCES attendance_sessions(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'web', -- web | chat | whatsapp
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_notebook_entries_date ON notebook_entries(entry_date);
CREATE INDEX idx_notebook_entries_subsystem ON notebook_entries(subsystem, entry_date);

CREATE TABLE notebook_authors (
  entry_id INTEGER NOT NULL REFERENCES notebook_entries(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (entry_id, member_id)
);
CREATE INDEX idx_notebook_authors_member ON notebook_authors(member_id);

-- entry_id NULL = a WhatsApp photo waiting for its entry ("DA"); removed by retention after 24 h.
CREATE TABLE notebook_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER REFERENCES notebook_entries(id) ON DELETE CASCADE,
  member_id INTEGER REFERENCES members(id) ON DELETE SET NULL, -- uploader
  filename TEXT NOT NULL,
  path TEXT NOT NULL, -- relative to data/jurnal/
  view_path TEXT, -- 1600px JPEG variant of an image
  mime TEXT,
  size INTEGER,
  wa_msg_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_notebook_files_entry ON notebook_files(entry_id);

CREATE TABLE outreach_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_date TEXT NOT NULL, -- YYYY-MM-DD
  name TEXT NOT NULL,
  place TEXT,
  objective TEXT,
  strategy TEXT,
  audience_type TEXT,
  people_reached INTEGER NOT NULL DEFAULT 0,
  recruited_teams INTEGER NOT NULL DEFAULT 0,
  recruited_coaches INTEGER NOT NULL DEFAULT 0,
  recruited_mentors INTEGER NOT NULL DEFAULT 0,
  recruited_volunteers INTEGER NOT NULL DEFAULT 0,
  outcome TEXT,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_outreach_events_date ON outreach_events(event_date);

CREATE TABLE outreach_event_members (
  event_id INTEGER NOT NULL REFERENCES outreach_events(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, member_id)
);

CREATE TABLE outreach_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES outreach_events(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  path TEXT NOT NULL, -- relative to data/jurnal/
  mime TEXT,
  size INTEGER,
  uploaded_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_outreach_files_event ON outreach_files(event_id);

-- Minimal personal data: no phone / email / address. person_name is erased by retention (rules.RETENTION.stemContacts).
CREATE TABLE stem_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_name TEXT,
  organization TEXT,
  field TEXT,
  interaction_dates TEXT NOT NULL DEFAULT '[]', -- JSON array of YYYY-MM-DD
  last_interaction TEXT, -- max of interaction_dates, for retention
  learned TEXT,
  changed TEXT,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sponsors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company TEXT NOT NULL,
  contact_person TEXT,
  status TEXT NOT NULL DEFAULT 'de_contactat',
  amount REAL, -- RON; visible only with sponsors.view_amounts
  benefits_done TEXT NOT NULL DEFAULT '{}', -- JSON { benefit_key: true }
  owner_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  follow_up_date TEXT, -- YYYY-MM-DD
  follow_up_task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  notes TEXT,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
