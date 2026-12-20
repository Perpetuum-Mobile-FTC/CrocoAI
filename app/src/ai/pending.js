// Pending "DA" confirmations (design v2 §4/§8). Two kinds of action:
// - WhatsApp send (`whatsapp.send`, { to, message }): the AI tool `trimite_whatsapp` never sends directly;
// - notebook entry ({ kind: "caiet", data, source }, docs/design-caiet-outreach.md §2): `propune_intrare_caiet` only
//   drafts it. The action runs deterministically (no LLM call) when the same member replies "DA" in the same chat
//   within 10 minutes; anything else, or expiry, cancels it.
const db = require("../db");
const { sendWhatsApp } = require("../services/wa-gateway");
const { DomainError } = require("../domain/errors");

const TTL_MS = 10 * 60 * 1000;

function create(actor, chatId, action) {
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  const info = db.prepare(`
    INSERT INTO wa_pending_actions (member_id, chat_id, action, expires_at) VALUES (?, ?, ?, ?)
  `).run(actor.id, chatId, JSON.stringify(action), expiresAt);
  return db.prepare("SELECT * FROM wa_pending_actions WHERE id = ?").get(info.lastInsertRowid);
}

// Most recent non-expired pending action for this member in this chat, or null.
function findActive(memberId, chatId) {
  const row = db.prepare(`
    SELECT * FROM wa_pending_actions WHERE member_id = ? AND chat_id = ? ORDER BY id DESC LIMIT 1
  `).get(memberId, chatId);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare("DELETE FROM wa_pending_actions WHERE id = ?").run(row.id);
    return null;
  }
  return row;
}

function remove(id) {
  db.prepare("DELETE FROM wa_pending_actions WHERE id = ?").run(id);
}

// Structured { summary, expires_at } for a pending action, or null - used by the web chat
// response (and GET /api/ai/pending for page reloads) so the frontend shows the DA/Anulează
// buttons from actual state instead of guessing from the reply text.
function toPublic(row) {
  if (!row) return null;
  const action = JSON.parse(row.action);
  return {
    summary: action.type === "inventory_draft"
      ? `Adaugă în stoc piesele recunoscute în poză (ciorna #${action.draft_id})`
      : action.kind === "caiet"
      ? `Salvează în caiet: „${action.data.title}”`
      : action.kind ? action.summary
      : `Trimite WhatsApp către ${action.to}: "${action.message}"`,
    expires_at: row.expires_at,
  };
}

function getPublic(memberId, chatId) {
  return toPublic(findActive(memberId, chatId));
}

// Checks if `text` is a confirmation ("da"/"DA", accents/diacritics-insensitive, whole message).
function isConfirmation(text) {
  return /^da[.!]?$/i.test((text || "").trim());
}

// Executes a pending action and removes it. Returns the confirmation text, or null if none ran.
async function confirmIfAny(memberId, chatId, text) {
  const pending = findActive(memberId, chatId);
  if (!pending) return null;
  remove(pending.id);
  const action = JSON.parse(pending.action);
  // Inventar: parts from a photo (docs/design-inventar.md §5). Not confirmed = the draft stays open in the platform.
  if (action.type === "inventory_draft") {
    if (!isConfirmation(text)) return "Nu am adăugat nimic în stoc (nu ai confirmat cu DA). Ciorna rămâne în platformă: Inventar → Adaugă din poză.";
    const actor = db.prepare("SELECT * FROM members WHERE id = ?").get(memberId);
    try {
      return require("../services/inventory-photo").confirmFromChat(actor, action.draft_id);
    } catch (err) {
      if (err instanceof DomainError) return err.message;
      throw err;
    }
  }
  if (action.kind === "caiet") return isConfirmation(text) ? saveNotebookEntry(memberId, action) : "Am anulat intrarea în caiet (nu ai confirmat cu DA).";
  if (action.kind === "reminder_group") return confirmGroupReminder(memberId, action, text);
  if (action.kind === "lab_day") return confirmLabDay(memberId, action, text);
  if (!isConfirmation(text)) {
    return "Am anulat trimiterea (nu ai confirmat cu DA).";
  }
  const sent = await sendWhatsApp(action.to, action.message);
  return sent
    ? "Am trimis mesajul."
    : "Nu am reușit să trimit mesajul (gateway indisponibil). Încearcă din nou.";
}

// "DA" on a notebook draft: saved through the same service as the web form, with the writer's recent WhatsApp photos.
function saveNotebookEntry(memberId, action) {
  const notebook = require("../services/notebook"); // lazy: pending.js is loaded by the AI tools that notebook does not need
  const actor = db.prepare("SELECT * FROM members WHERE id = ?").get(memberId);
  try {
    const entry = notebook.create(actor, action.data, { source: action.source });
    const photos = notebook.attachInbox(actor, entry.id);
    return `Am salvat în caiet: „${entry.title}” (#${entry.id})${photos ? `, cu ${photos === 1 ? "o poză" : `${photos} poze`}` : ""}. O găsești în CrocoAI → Caiet.`;
  } catch (err) {
    if (err && err.name === "DomainError") return `Nu am putut salva intrarea: ${err.message}`;
    throw err;
  }
}

// Program de lucru (tools-lab.js seteaza_programul_meu): the member's own day, saved through the same service as
// PUT /api/lab/me/days/:date. Rights are re-checked now (the account may have changed in the meantime).
function confirmLabDay(memberId, action, text) {
  if (!isConfirmation(text)) return "Am anulat schimbarea programului (nu ai confirmat cu DA).";
  const { DomainError } = require("../domain/errors");
  const actor = db.prepare("SELECT * FROM members WHERE id = ?").get(memberId);
  try {
    const r = require("../services/lab-schedule").setDay(actor, action.date, action.intervals);
    return `Am salvat programul: ${require("./tools-lab").labDaySummary(r)}.`;
  } catch (err) {
    if (err instanceof DomainError) return `Nu am putut salva programul: ${err.message}`;
    throw err;
  }
}

// „DA” on a reminder for a department / the whole team (tools.js creeaza_reminder). Rights and the time are re-checked now.
function confirmGroupReminder(memberId, action, text) {
  if (!isConfirmation(text)) return "Am anulat reminderul (nu ai confirmat cu DA).";
  const actor = db.prepare("SELECT * FROM members WHERE id = ?").get(memberId);
  try {
    const r = require("../services/reminders").createGroup(actor, action.data);
    return `Reminder creat pentru ${r.label}: ${r.members} ${r.members === 1 ? "persoană" : "persoane"}.`;
  } catch (err) {
    if (err instanceof DomainError) return `Nu am putut crea reminderul: ${err.message}`;
    throw err;
  }
}

module.exports = { create, findActive, remove, isConfirmation, confirmIfAny, getPublic, TTL_MS };
