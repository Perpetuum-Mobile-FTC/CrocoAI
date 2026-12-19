-- „Am uitat parola”: a 6-digit WhatsApp code (same limits as registration, otp_sends) lets a member set a new password.
CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  code_expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_member ON password_resets(member_id);
