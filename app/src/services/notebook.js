// Caiet de inginerie (docs/design-caiet-outreach.md §2): engineering notebook entries with authors, structured fields,
// award tags and evidence files. Used by routes/caiet.js, the AI tools (ai/tools-caiet.js, the "DA" confirmation in
// ai/pending.js) and - read-only - by other modules that build the portfolio (`list`, `forPortfolio`).
const path = require("path");
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const rules = require("../domain/rules");
const { portfolioName } = require("../domain/name");
const { normalizePhone } = require("../domain/phone");
const { utcToBucharest } = require("../domain/time");
const files = require("./jurnal-files");

const TEXT_FIELDS = ["work_done", "decision", "options_compared", "decision_reason", "test_method", "test_result", "lesson", "next_steps"];
const MAX_AUTHORS = 20;
const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const today = () => utcToBucharest(Date.now()).date;
const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const labelOf = (list, key) => (list.find((x) => x.key === key) || {}).label || key;

function meta(actor) {
  assertCan(actor, "notebook.view");
  return {
    subsystems: rules.NOTEBOOK_SUBSYSTEMS,
    types: rules.NOTEBOOK_TYPES,
    awards: rules.PORTFOLIO_AWARDS,
    field_labels: rules.NOTEBOOK_FIELD_LABELS,
    evidence_from: rules.PORTFOLIO_EVIDENCE_FROM,
    members: db.prepare("SELECT id, full_name AS name FROM members WHERE status IN ('activ','pauza') ORDER BY full_name").all(),
    sessions: db.prepare("SELECT id, date, title, type FROM attendance_sessions WHERE date <= ? ORDER BY date DESC, id DESC LIMIT 40").all(today()),
    can_create: can(actor, "notebook.create"),
  };
}

// ─── Validation (shared by the route and the AI draft) ───

function text(v, label, max = rules.NOTEBOOK_TEXT_MAX) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (s.length > max) throw new DomainError("INVALID", `${label} poate avea cel mult ${max} de caractere.`);
  return s || null;
}

function cleanDate(v) {
  const d = v ? String(v).trim().slice(0, 10) : today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d))) throw new DomainError("INVALID", "Data nu e validă (AAAA-LL-ZZ).");
  if (d > today()) throw new DomainError("INVALID", "Data nu poate fi în viitor.");
  return d;
}

function cleanAuthors(ids, fallbackId) {
  const list = [...new Set((Array.isArray(ids) && ids.length ? ids : [fallbackId]).map(Number))];
  if (list.some((id) => !Number.isInteger(id))) throw new DomainError("INVALID", "Autori invalizi.");
  if (list.length > MAX_AUTHORS) throw new DomainError("INVALID", `Cel mult ${MAX_AUTHORS} de autori.`);
  for (const id of list) {
    if (!db.prepare("SELECT 1 FROM members WHERE id = ?").get(id)) throw new DomainError("INVALID", "Unul dintre autori nu există.");
  }
  return list;
}

// data (route body or AI draft) -> clean object; throws DomainError on the first problem. No write.
function clean(data, fallbackAuthorId) {
  const d = data || {};
  const subsystem = String(d.subsystem || "");
  if (!rules.NOTEBOOK_SUBSYSTEMS.some((s) => s.key === subsystem)) throw new DomainError("INVALID", "Alege subsistemul.");
  const type = rules.NOTEBOOK_TYPES.find((t) => t.key === d.type);
  if (!type) throw new DomainError("INVALID", "Alege tipul intrării.");
  const title = text(d.title, "Titlul", rules.NOTEBOOK_TITLE_MAX);
  if (!title) throw new DomainError("INVALID", "Scrie un titlu.");
  const out = { entry_date: cleanDate(d.entry_date), subsystem, type: type.key, title };
  for (const f of TEXT_FIELDS) out[f] = text(d[f], rules.NOTEBOOK_FIELD_LABELS[f]);
  for (const f of type.requires) {
    if (!out[f]) throw new DomainError("INVALID", `Pentru tipul „${type.label}” completează: ${rules.NOTEBOOK_FIELD_LABELS[f]}.`);
  }
  const value = d.test_value === undefined || d.test_value === null || d.test_value === "" ? null : Number(d.test_value);
  if (value !== null && !Number.isFinite(value)) throw new DomainError("INVALID", "Valoarea testului trebuie să fie un număr.");
  out.test_value = value;
  out.test_unit = text(d.test_unit, "Unitatea", 20);
  const awards = [...new Set(Array.isArray(d.awards) ? d.awards : [])];
  if (awards.some((a) => !rules.PORTFOLIO_AWARDS.some((x) => x.key === a))) throw new DomainError("INVALID", "Premiu necunoscut.");
  out.awards = rules.PORTFOLIO_AWARDS.map((a) => a.key).filter((k) => awards.includes(k));
  out.session_id = d.session_id ? Number(d.session_id) : null;
  if (out.session_id && !db.prepare("SELECT 1 FROM attendance_sessions WHERE id = ?").get(out.session_id)) {
    throw new DomainError("INVALID", "Ședința aleasă nu există.");
  }
  out.author_ids = cleanAuthors(d.author_ids, fallbackAuthorId);
  return out;
}

// The AI draft goes through the same validation before it is shown for "DA".
function validateDraft(actor, data) {
  assertCan(actor, "notebook.create", null, "Doar membrii activi pot scrie în caiet.");
  return clean(data, actor.id);
}

// ─── Rows ───

function row(id) {
  const r = db.prepare(`SELECT e.*, m.full_name AS created_by_name, s.date AS session_date, s.title AS session_title
    FROM notebook_entries e LEFT JOIN members m ON m.id = e.created_by LEFT JOIN attendance_sessions s ON s.id = e.session_id
    WHERE e.id = ?`).get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Intrare negăsită în caiet.");
  return r;
}

function authorsOf(entryId) {
  return db.prepare(`SELECT m.id, m.full_name, m.first_name, m.last_name FROM notebook_authors a JOIN members m ON m.id = a.member_id
    WHERE a.entry_id = ? ORDER BY m.full_name`).all(entryId);
}

function filesOf(entryId) {
  return db.prepare("SELECT * FROM notebook_files WHERE entry_id = ? ORDER BY id").all(entryId);
}

const target = (r, authors) => ({ created_by: r.created_by, author_ids: authors.map((a) => a.id) });

function decorate(actor, r) {
  const authors = authorsOf(r.id);
  return {
    id: r.id, entry_date: r.entry_date, subsystem: r.subsystem, subsystem_label: labelOf(rules.NOTEBOOK_SUBSYSTEMS, r.subsystem),
    type: r.type, type_label: labelOf(rules.NOTEBOOK_TYPES, r.type), title: r.title,
    ...Object.fromEntries(TEXT_FIELDS.map((f) => [f, r[f]])),
    test_value: r.test_value, test_unit: r.test_unit,
    awards: JSON.parse(r.awards || "[]"),
    session: r.session_id ? { id: r.session_id, date: r.session_date, title: r.session_title } : null,
    authors: authors.map((a) => ({ id: a.id, name: a.full_name })),
    files: filesOf(r.id).map((f) => ({ id: f.id, filename: f.filename, mime: f.mime, size: f.size, is_image: files.isImage(f) })),
    source: r.source, created_by: r.created_by, created_by_name: r.created_by_name || null,
    created_at: r.created_at, updated_at: r.updated_at,
    portfolio_eligible: rules.portfolioEligible(r.entry_date),
    can_edit: can(actor, "notebook.edit", target(r, authors)),
    can_delete: can(actor, "notebook.delete", r),
  };
}

// filters: { subsystem, award, type, author_id, from, to, q, eligibleOnly } -> entries, newest first.
function list(actor, filters = {}) {
  assertCan(actor, "notebook.view");
  const f = filters || {};
  let sql = "SELECT e.id FROM notebook_entries e WHERE 1=1";
  const params = [];
  if (f.subsystem) { sql += " AND e.subsystem = ?"; params.push(f.subsystem); }
  if (f.type) { sql += " AND e.type = ?"; params.push(f.type); }
  if (f.award) { sql += " AND EXISTS (SELECT 1 FROM json_each(e.awards) WHERE value = ?)"; params.push(f.award); }
  if (f.author_id) { sql += " AND EXISTS (SELECT 1 FROM notebook_authors a WHERE a.entry_id = e.id AND a.member_id = ?)"; params.push(Number(f.author_id)); }
  if (f.from) { sql += " AND e.entry_date >= ?"; params.push(String(f.from).slice(0, 10)); }
  if (f.to) { sql += " AND e.entry_date <= ?"; params.push(String(f.to).slice(0, 10)); }
  if (f.eligibleOnly) { sql += " AND e.entry_date >= ?"; params.push(rules.PORTFOLIO_EVIDENCE_FROM); }
  sql += " ORDER BY e.entry_date DESC, e.id DESC";
  let entries = db.prepare(sql).all(...params).map((x) => decorate(actor, row(x.id)));
  const words = fold(f.q).split(/\s+/).filter(Boolean);
  if (words.length) {
    entries = entries.filter((e) => {
      const hay = fold([e.title, ...TEXT_FIELDS.map((k) => e[k]), e.subsystem_label, e.type_label].join(" "));
      return words.every((w) => hay.includes(w));
    });
  }
  return entries;
}

function get(actor, id) {
  assertCan(actor, "notebook.view");
  return decorate(actor, row(id));
}

function writeAuthors(entryId, ids) {
  db.prepare("DELETE FROM notebook_authors WHERE entry_id = ?").run(entryId);
  const ins = db.prepare("INSERT INTO notebook_authors (entry_id, member_id) VALUES (?, ?)");
  for (const id of ids) ins.run(entryId, id);
}

const COLUMNS = ["entry_date", "subsystem", "type", "title", ...TEXT_FIELDS, "test_value", "test_unit", "session_id"];

// opts.source: "web" (default) | "chat" | "whatsapp" (AI drafts confirmed with "DA").
function create(actor, data, { source = "web" } = {}) {
  assertCan(actor, "notebook.create", null, "Doar membrii activi pot scrie în caiet.");
  const c = clean(data, actor.id);
  const id = db.transaction(() => {
    const newId = db.prepare(`INSERT INTO notebook_entries (${COLUMNS.join(", ")}, awards, source, created_by)
      VALUES (${COLUMNS.map(() => "?").join(", ")}, ?, ?, ?)`)
      .run(...COLUMNS.map((k) => c[k]), JSON.stringify(c.awards), ["web", "chat", "whatsapp"].includes(source) ? source : "web", actor.id).lastInsertRowid;
    writeAuthors(newId, c.author_ids);
    return newId;
  })();
  return get(actor, id);
}

function assertEdit(actor, r) {
  assertCan(actor, "notebook.edit", target(r, authorsOf(r.id)), "Doar autorii intrării sau conducerea o pot modifica.");
}

// patch = any subset of the create fields; the merged entry is validated like a new one.
function update(actor, id, patch = {}) {
  const r = row(id);
  assertEdit(actor, r);
  const current = { ...r, awards: JSON.parse(r.awards || "[]"), author_ids: authorsOf(r.id).map((a) => a.id) };
  const c = clean({ ...current, ...patch }, actor.id);
  db.transaction(() => {
    db.prepare(`UPDATE notebook_entries SET ${COLUMNS.map((k) => `${k} = ?`).join(", ")}, awards = ?, updated_at = ${stamp} WHERE id = ?`)
      .run(...COLUMNS.map((k) => c[k]), JSON.stringify(c.awards), r.id);
    writeAuthors(r.id, c.author_ids);
  })();
  return get(actor, r.id);
}

function remove(actor, id) {
  const r = row(id);
  assertCan(actor, "notebook.delete", r, "Doar cine a creat intrarea sau conducerea o pot șterge.");
  const stored = filesOf(r.id); // WhatsApp photos live under caiet/inbox/, not in the entry's folder
  db.prepare("DELETE FROM notebook_entries WHERE id = ?").run(r.id); // files rows cascade
  for (const f of stored) files.remove(f.path, f.view_path);
  files.removeDir(path.join("caiet", String(r.id)));
  return { ok: true };
}

// ─── Files ───

async function addFiles(actor, id, list) {
  const r = row(id);
  assertEdit(actor, r);
  if (!Array.isArray(list) || !list.length) throw new DomainError("INVALID", "Alege cel puțin un fișier.");
  for (const f of list) {
    const s = await files.save(path.join("caiet", String(r.id)), f);
    db.prepare("INSERT INTO notebook_files (entry_id, member_id, filename, path, view_path, mime, size) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(r.id, actor.id, s.filename, s.path, s.view_path, s.mime, s.size);
  }
  return get(actor, r.id);
}

function fileRow(fileId) {
  const f = db.prepare("SELECT * FROM notebook_files WHERE id = ?").get(Number(fileId));
  if (!f || !f.entry_id) throw new DomainError("NOT_FOUND", "Fișier negăsit.");
  return f;
}

function removeFile(actor, fileId) {
  const f = fileRow(fileId);
  assertEdit(actor, row(f.entry_id));
  db.prepare("DELETE FROM notebook_files WHERE id = ?").run(f.id);
  files.remove(f.path, f.view_path);
  return get(actor, f.entry_id);
}

function openFile(actor, fileId, opts) {
  assertCan(actor, "notebook.view");
  return files.open(fileRow(fileId), opts);
}

const canCreate = (actor) => can(actor, "notebook.create");

// ─── WhatsApp photos ("croco jurnal: …" + photo, docs/design-caiet-outreach.md §2.4) ───

// A private message meant for the notebook: starts with "jurnal" / "caiet", optionally after "croco".
function isNotebookMessage(textValue) {
  return /^\W*(?:croco(?:ai)?\W+)?(?:jurnal|caiet)\b/i.test(String(textValue || "").normalize("NFD").replace(/[̀-ͯ]/g, ""));
}

// Gateway push without a group: kept as an unattached file of the sender until "DA" (or retention).
async function storeWaMedia({ msgId, from, mimetype, filename, data }) {
  const digits = from ? normalizePhone(from) : null;
  const sender = digits ? db.prepare("SELECT * FROM members WHERE phone = ?").get(digits) : null;
  if (!sender || !can(sender, "notebook.create")) throw new DomainError("FORBIDDEN", "Expeditor necunoscut.");
  if (!/^image\//.test(mimetype || "")) throw new DomainError("INVALID", "Doar poze pentru caiet.");
  if (!data) throw new DomainError("INVALID", "Conținut media lipsă.");
  if (msgId && db.prepare("SELECT 1 FROM notebook_files WHERE wa_msg_id = ?").get(msgId)) return { stored: false };
  const buffer = Buffer.from(data, "base64");
  require("./photos").detectMediaType(mimetype, buffer); // magic bytes
  const s = await files.save(path.join("caiet", "inbox", String(sender.id)),
    { buffer, size: buffer.length, mimetype, originalname: filename || "whatsapp.jpg" });
  const id = db.prepare("INSERT INTO notebook_files (entry_id, member_id, filename, path, view_path, mime, size, wa_msg_id) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)")
    .run(sender.id, s.filename, s.path, s.view_path, s.mime, s.size, msgId || null).lastInsertRowid;
  return { stored: true, notebook_file_id: id };
}

// After "DA": the writer's recent unattached WhatsApp photos go with the new entry. Returns how many.
function attachInbox(actor, entryId) {
  const since = new Date(Date.now() - rules.NOTEBOOK_WA_ATTACH_MINUTES * 60000).toISOString();
  return db.prepare("UPDATE notebook_files SET entry_id = ? WHERE entry_id IS NULL AND member_id = ? AND created_at >= ?")
    .run(entryId, actor.id, since).changes;
}

// Retention: unattached photos older than rules.RETENTION.notebookInbox. Returns the number removed.
function purgeInbox(now = new Date()) {
  const cutoff = new Date(now.getTime() - rules.RETENTION.notebookInbox.hours * 3600000).toISOString();
  const rows = db.prepare("SELECT * FROM notebook_files WHERE entry_id IS NULL AND created_at < ?").all(cutoff);
  for (const f of rows) {
    db.prepare("DELETE FROM notebook_files WHERE id = ?").run(f.id);
    files.remove(f.path, f.view_path);
  }
  return rows.length;
}

// ─── Portfolio (printable export + other modules) ───

// Chronological entries with authors as "Prenume I." (manual A201). filters: { subsystem, award, from, to, all }.
function forPortfolio(actor, filters = {}) {
  const f = filters || {};
  const entries = list(actor, { subsystem: f.subsystem, award: f.award, from: f.from, to: f.to, eligibleOnly: !f.all }).reverse();
  let incomplete = false;
  for (const e of entries) {
    e.authors_portfolio = authorsOf(e.id).map((a) => {
      const p = portfolioName(a);
      if (!p.complete) incomplete = true;
      return p.name;
    });
  }
  return { entries, incomplete_names: incomplete, evidence_from: rules.PORTFOLIO_EVIDENCE_FROM };
}

module.exports = {
  TEXT_FIELDS, meta, canCreate, validateDraft, list, get, create, update, remove, addFiles, removeFile, openFile,
  isNotebookMessage, storeWaMedia, attachInbox, purgeInbox, forPortfolio, labelOf,
};
