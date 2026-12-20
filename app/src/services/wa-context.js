// What people got from the team number outside the AI conversation (reminders, notifications, messages and files sent through
// LUCID), so „ce ai trimis?” has an answer. Read only by the AI, only in the chat that received it; kept 72 h; never shown in
// the platform. Codes, passwords and completion links must not be noted: callers note explicitly, sendWhatsApp does not.
const db = require("../db");

const KEEP_MS = 72 * 3600 * 1000;
const MAX_BODY = 600;
const cutoff = () => new Date(Date.now() - KEEP_MS).toISOString();

function note(chatId, text, filename) {
  try {
    const id = String(chatId || "");
    const body = [filename ? `[fișier: ${String(filename).slice(0, 120)}]` : "", String(text || "").trim()].filter(Boolean).join(" ").slice(0, MAX_BODY);
    // The owner's private chat with LUCID is a personal assistant, not team data.
    if (!id || !body || id === process.env.OWNER_PHONE) return false;
    db.prepare("DELETE FROM wa_sent_context WHERE created_at < ?").run(cutoff());
    db.prepare("INSERT INTO wa_sent_context (chat_id, body) VALUES (?, ?)").run(id, body);
    return true;
  } catch (err) {
    console.error("[WA-CONTEXT]", err.message);
    return false;
  }
}

function recent(chatId, limit) {
  return db.prepare("SELECT body, created_at FROM wa_sent_context WHERE chat_id = ? AND created_at >= ? ORDER BY id DESC LIMIT ?").all(chatId, cutoff(), limit);
}

module.exports = { note, recent };
