-- Roluri în Departamentul Non-Tehnic (docs/design-roluri-nontehnic.md). Catalog: src/domain/nontech-roles.js
-- (only its keys are stored here). One current choice per member; the round can be locked by the head.
CREATE TABLE nontech_choices (
  member_id INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  team_key TEXT NOT NULL,
  primary_role TEXT NOT NULL,
  secondary_role TEXT,
  chosen_by INTEGER REFERENCES members(id) ON DELETE SET NULL, -- the member, or the head who set it
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Per team: the coordinator picked by the head (group leader ★) and the CrocoAI group made by „Aplică în grupuri”.
CREATE TABLE nontech_teams (
  team_key TEXT PRIMARY KEY,
  coordinator_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  group_id INTEGER REFERENCES teams(id) ON DELETE SET NULL
);

-- Area leads („Responsabil TikTok”, …; areas in src/domain/nontech-roles.js): one per area, a member of its team.
CREATE TABLE nontech_area_leads (
  area_key TEXT PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  appointed_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  appointed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_nontech_area_leads_member ON nontech_area_leads(member_id);

CREATE TABLE nontech_round (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  locked INTEGER NOT NULL DEFAULT 0,
  changed_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  changed_at TEXT,
  notified_at TEXT
);
INSERT INTO nontech_round (id) VALUES (1);
