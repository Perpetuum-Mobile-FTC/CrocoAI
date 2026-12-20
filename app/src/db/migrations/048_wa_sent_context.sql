-- Ce a primit cineva de pe numărul echipei în afara conversației cu AI-ul (remindere, notificări, mesaje și fișiere trimise
-- prin LUCID), ca asistentul să știe la ce se referă. Se șterge după 72 de ore și nu apare nicăieri în platformă.
CREATE TABLE wa_sent_context (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL, -- telefon sau id de grup (@g.us)
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_wa_sent_context_chat ON wa_sent_context(chat_id, created_at);
