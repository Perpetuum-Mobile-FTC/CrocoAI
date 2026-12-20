-- Citirea nocturnă a grupurilor WhatsApp (docs/design-citire-grupuri.md).
-- Cursor per grup: ultimul mesaj (messages.id) citit cu succes; NULL = grup neciti încă (prima rulare: doar ultimele 24 h).
CREATE TABLE wa_scan_groups (
  group_id TEXT PRIMARY KEY,
  last_message_id INTEGER,
  last_scanned_at TEXT,
  last_status TEXT, -- ok | nimic_nou | banal | eșuat | buget
  last_error TEXT
);

-- O rulare (automată la 03:30 sau „Rulează acum”). Starea trăiește în baza de date: o repornire nu pierde nimic.
CREATE TABLE wa_scan_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL, -- ziua Europe/Bucharest (YYYY-MM-DD)
  mode TEXT NOT NULL CHECK (mode IN ('auto','manual')),
  triggered_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'running', -- running | done | partial | failed | no_ai
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT,
  groups_total INTEGER NOT NULL DEFAULT 0,
  groups_new INTEGER NOT NULL DEFAULT 0, -- grupuri cu mesaje noi
  groups_scanned INTEGER NOT NULL DEFAULT 0, -- grupuri la care s-a făcut apel AI
  groups_failed INTEGER NOT NULL DEFAULT 0,
  items_added INTEGER NOT NULL DEFAULT 0,
  items_proposed INTEGER NOT NULL DEFAULT 0,
  note TEXT -- ex. „Bugetul zilnic de tokeni a fost atins”
);
CREATE INDEX idx_wa_scan_runs_day ON wa_scan_runs(day, mode);

-- Ce a găsit citirea. status: added (adăugat automat) | proposed (propunere) | cancelled (anulat) | kept (anulare refuzată: modificat între timp)
-- | approved (propunere acceptată) | dismissed (propunere respinsă). `ref_*` = elementul creat; `ref_snapshot` = rândul așa cum l-am creat,
-- ca Anulează să șteargă doar ce n-a atins nimeni.
CREATE TABLE wa_scan_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER REFERENCES wa_scan_runs(id) ON DELETE SET NULL,
  group_id TEXT NOT NULL,
  group_name TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('event','task','link','contact','sponsor')),
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  data TEXT NOT NULL, -- JSON validat (câmpurile din care se creează elementul)
  reason TEXT, -- de ce e doar propunere
  source_date TEXT NOT NULL, -- ziua mesajelor (YYYY-MM-DD)
  dedup_text TEXT NOT NULL, -- cheia de comparare cu elementele din nopțile următoare
  ref_type TEXT,
  ref_id INTEGER,
  ref_snapshot TEXT,
  decided_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  decided_at TEXT,
  note TEXT,
  digested_at TEXT, -- când a intrat într-o notificare de dimineață
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_wa_scan_items_created ON wa_scan_items(created_at);
CREATE INDEX idx_wa_scan_items_kind ON wa_scan_items(kind, created_at);
