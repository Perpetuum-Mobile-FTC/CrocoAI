-- Art. 29.6 and 29.9 (regulament v1.2): the talk with the department head (tasks.kind = 'discutie') and contesting a behaviour.
ALTER TABLE tasks ADD COLUMN about_member_id INTEGER REFERENCES members(id) ON DELETE CASCADE;
-- contest_status: NULL | deschisa (waits for TL / Co-Leader) | respinsa | la_mentor | respinsa_mentor (final) | admisa (cancelled, not counted)
ALTER TABLE behaviors ADD COLUMN contest_status TEXT;
ALTER TABLE behaviors ADD COLUMN contest_text TEXT;
ALTER TABLE behaviors ADD COLUMN contested_at TEXT;
ALTER TABLE behaviors ADD COLUMN contest_note TEXT;
ALTER TABLE behaviors ADD COLUMN contest_decided_by INTEGER REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE behaviors ADD COLUMN contest_decided_at TEXT;
