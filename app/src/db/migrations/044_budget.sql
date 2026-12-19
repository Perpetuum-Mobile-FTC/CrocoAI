-- Buget (docs/design-buget.md): one ledger for income and expenses + a planned amount per category and season.
-- Amounts are integer bani. Rows are never hard-deleted (soft delete, audit_log keeps who/what).
-- sponsor_id / inventory_item_id: plain nullable integers, placeholders for the sponsors and shopping-list
-- tables of other branches (validated in services/budget.js once they exist, no FK on purpose).
CREATE TABLE budget_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('incasare', 'cheltuiala')),
  entry_date TEXT NOT NULL,                          -- YYYY-MM-DD
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'RON',
  exchange_rate REAL,                                -- RON for 1 unit; NULL for RON
  amount_ron_cents INTEGER NOT NULL CHECK (amount_ron_cents > 0),
  source_type TEXT,                                  -- income: sponsor | donatie | grant | scoala | altele
  source_name TEXT,
  sponsor_id INTEGER,
  category TEXT,                                     -- expense: rules.BUDGET_EXPENSE_CATEGORIES
  description TEXT,
  supplier TEXT,
  status TEXT CHECK (status IN ('planificata', 'platita')), -- expense only
  paid_by TEXT,
  reimburse_to_member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  reimburse_to_name TEXT,
  reimburse_status TEXT CHECK (reimburse_status IN ('de_rambursat', 'rambursat')),
  inventory_item_id INTEGER,
  notes TEXT,
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER,
  stored_name TEXT,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  delete_reason TEXT
);
CREATE INDEX idx_budget_entries_date ON budget_entries(entry_date);

CREATE TABLE budget_plan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season TEXT NOT NULL,                              -- e.g. 2026-2027 (rules.seasonFor)
  category TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  updated_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (season, category)
);
