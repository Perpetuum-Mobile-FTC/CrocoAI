-- Reminder pentru un departament sau toată echipa: câte un task pe membru (tasks.batch_id) și UN mesaj în grupul de
-- WhatsApp al audienței, trimis de scheduler (wa_sent), nu mesaje private în masă.
CREATE TABLE reminder_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audience TEXT NOT NULL CHECK (audience IN ('tehnic','non-tehnic','echipa')),
  message TEXT NOT NULL,
  remind_at TEXT NOT NULL,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  wa_sent INTEGER NOT NULL DEFAULT 0,
  wa_attempts INTEGER NOT NULL DEFAULT 0,
  wa_failed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
ALTER TABLE tasks ADD COLUMN batch_id INTEGER REFERENCES reminder_batches(id) ON DELETE CASCADE;
CREATE INDEX idx_tasks_batch ON tasks(batch_id);
