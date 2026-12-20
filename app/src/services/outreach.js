// Outreach (docs/design-caiet-outreach.md §3): events with impact numbers + evidence (Reach) and STEM contacts
// (Connect). Sponsors live in services/sponsors.js. Rights: outreach.view / outreach.manage (policy.js).
const path = require("path");
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const rules = require("../domain/rules");
const { utcToBucharest } = require("../domain/time");
const files = require("./jurnal-files");

const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const today = () => utcToBucharest(Date.now()).date;
const RECRUITED = rules.OUTREACH_RECRUITED.map((r) => r.key);
const MAX_COUNT = 100000;

function text(v, label, max = 4000) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (s.length > max) throw new DomainError("INVALID", `${label} poate avea cel mult ${max} de caractere.`);
  return s || null;
}

function cleanDate(v, label = "Data") {
  const d = String(v || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d))) throw new DomainError("INVALID", `${label} nu e validă (AAAA-LL-ZZ).`);
  return d;
}

function count(v, label) {
  if (v === undefined || v === null || v === "") return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > MAX_COUNT) throw new DomainError("INVALID", `${label}: un număr întreg, cel puțin 0.`);
  return n;
}

// ─── Events ───

function cleanEvent(d) {
  const name = text(d.name, "Numele", 200);
  if (!name) throw new DomainError("INVALID", "Scrie numele evenimentului.");
  const audience = d.audience_type ? String(d.audience_type) : null;
  if (audience && !rules.OUTREACH_AUDIENCES.some((a) => a.key === audience)) throw new DomainError("INVALID", "Tip de public necunoscut.");
  const out = {
    event_date: cleanDate(d.event_date), name, place: text(d.place, "Locul", 200), objective: text(d.objective, "Obiectivul"),
    strategy: text(d.strategy, "Strategia"), audience_type: audience, people_reached: count(d.people_reached, "Persoane atinse"),
    outcome: text(d.outcome, "Rezultatul"),
  };
  for (const r of rules.OUTREACH_RECRUITED) out[r.key] = count(d[r.key], r.label);
  const ids = [...new Set((Array.isArray(d.member_ids) ? d.member_ids : []).map(Number))];
  if (ids.some((id) => !Number.isInteger(id) || !db.prepare("SELECT 1 FROM members WHERE id = ?").get(id))) {
    throw new DomainError("INVALID", "Unul dintre membri nu există.");
  }
  out.member_ids = ids;
  return out;
}

const EVENT_COLUMNS = ["event_date", "name", "place", "objective", "strategy", "audience_type", "people_reached", ...RECRUITED, "outcome"];

function eventRow(id) {
  const r = db.prepare("SELECT * FROM outreach_events WHERE id = ?").get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Eveniment negăsit.");
  return r;
}

function decorateEvent(actor, r) {
  const members = db.prepare(`SELECT m.id, m.full_name AS name FROM outreach_event_members x JOIN members m ON m.id = x.member_id
    WHERE x.event_id = ? ORDER BY m.full_name`).all(r.id);
  return {
    ...Object.fromEntries(["id", ...EVENT_COLUMNS, "created_by", "created_at", "updated_at"].map((k) => [k, r[k]])),
    audience_label: r.audience_type ? (rules.OUTREACH_AUDIENCES.find((a) => a.key === r.audience_type) || {}).label || r.audience_type : null,
    recruited_total: RECRUITED.reduce((s, k) => s + (r[k] || 0), 0),
    members,
    files: db.prepare("SELECT id, filename, mime, size FROM outreach_files WHERE event_id = ? ORDER BY id").all(r.id),
    portfolio_eligible: rules.portfolioEligible(r.event_date),
    can_manage: can(actor, "outreach.manage"),
  };
}

function totals(events) {
  const t = { events: events.length, people_reached: 0, recruited_total: 0, members_involved: 0 };
  for (const k of RECRUITED) t[k] = 0;
  const members = new Set();
  for (const e of events) {
    t.people_reached += e.people_reached;
    for (const k of RECRUITED) t[k] += e[k];
    t.recruited_total += e.recruited_total;
    e.members.forEach((m) => members.add(m.id));
  }
  t.members_involved = members.size;
  return t;
}

// range: { from, to } (YYYY-MM-DD); from defaults to the portfolio start (1 Jan 2026), to = today.
function listEvents(actor, { from, to } = {}) {
  assertCan(actor, "outreach.view");
  const range = { from: from ? cleanDate(from, "De la") : rules.PORTFOLIO_EVIDENCE_FROM, to: to ? cleanDate(to, "Până la") : null };
  const rows = db.prepare(`SELECT * FROM outreach_events WHERE event_date >= ? AND (? IS NULL OR event_date <= ?) ORDER BY event_date DESC, id DESC`)
    .all(range.from, range.to, range.to);
  const events = rows.map((r) => decorateEvent(actor, r));
  return {
    range, events, totals: totals(events),
    definitions: rules.OUTREACH_DEFINITIONS, audiences: rules.OUTREACH_AUDIENCES, recruited_types: rules.OUTREACH_RECRUITED,
    can_manage: can(actor, "outreach.manage"),
  };
}

function getEvent(actor, id) {
  assertCan(actor, "outreach.view");
  return decorateEvent(actor, eventRow(id));
}

function writeEventMembers(id, ids) {
  db.prepare("DELETE FROM outreach_event_members WHERE event_id = ?").run(id);
  for (const m of ids) db.prepare("INSERT INTO outreach_event_members (event_id, member_id) VALUES (?, ?)").run(id, m);
}

const MANAGE_TEXT = "Doar conducerea și departamentul Non-Tehnic pot modifica outreach-ul.";

function createEvent(actor, data) {
  assertCan(actor, "outreach.manage", null, MANAGE_TEXT);
  const c = cleanEvent(data || {});
  const id = db.transaction(() => {
    const newId = db.prepare(`INSERT INTO outreach_events (${EVENT_COLUMNS.join(", ")}, created_by) VALUES (${EVENT_COLUMNS.map(() => "?").join(", ")}, ?)`)
      .run(...EVENT_COLUMNS.map((k) => c[k]), actor.id).lastInsertRowid;
    writeEventMembers(newId, c.member_ids);
    return newId;
  })();
  return getEvent(actor, id);
}

function updateEvent(actor, id, patch = {}) {
  assertCan(actor, "outreach.manage", null, MANAGE_TEXT);
  const r = eventRow(id);
  const current = { ...r, member_ids: db.prepare("SELECT member_id FROM outreach_event_members WHERE event_id = ?").all(r.id).map((x) => x.member_id) };
  const c = cleanEvent({ ...current, ...patch });
  db.transaction(() => {
    db.prepare(`UPDATE outreach_events SET ${EVENT_COLUMNS.map((k) => `${k} = ?`).join(", ")}, updated_at = ${stamp} WHERE id = ?`)
      .run(...EVENT_COLUMNS.map((k) => c[k]), r.id);
    writeEventMembers(r.id, c.member_ids);
  })();
  return getEvent(actor, r.id);
}

function removeEvent(actor, id) {
  assertCan(actor, "outreach.manage", null, MANAGE_TEXT);
  const r = eventRow(id);
  db.prepare("DELETE FROM outreach_events WHERE id = ?").run(r.id);
  files.removeDir(path.join("outreach", String(r.id)));
  return { ok: true };
}

async function addEventFiles(actor, id, list) {
  assertCan(actor, "outreach.manage", null, MANAGE_TEXT);
  const r = eventRow(id);
  if (!Array.isArray(list) || !list.length) throw new DomainError("INVALID", "Alege cel puțin un fișier.");
  for (const f of list) {
    const s = await files.save(path.join("outreach", String(r.id)), f);
    files.remove(s.view_path); // evidence is shown as is (screenshots), no view variant kept
    db.prepare("INSERT INTO outreach_files (event_id, filename, path, mime, size, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)")
      .run(r.id, s.filename, s.path, s.mime, s.size, actor.id);
  }
  return getEvent(actor, r.id);
}

function fileRow(id) {
  const f = db.prepare("SELECT * FROM outreach_files WHERE id = ?").get(Number(id));
  if (!f) throw new DomainError("NOT_FOUND", "Fișier negăsit.");
  return f;
}

function removeEventFile(actor, fileId) {
  assertCan(actor, "outreach.manage", null, MANAGE_TEXT);
  const f = fileRow(fileId);
  db.prepare("DELETE FROM outreach_files WHERE id = ?").run(f.id);
  files.remove(f.path);
  return getEvent(actor, f.event_id);
}

function openEventFile(actor, fileId) {
  assertCan(actor, "outreach.view");
  return files.open(fileRow(fileId), { original: true });
}

// ─── STEM contacts (Connect) ───

function cleanContact(d) {
  const out = {
    person_name: text(d.person_name, "Numele persoanei", 120), organization: text(d.organization, "Organizația", 200),
    field: text(d.field, "Domeniul", 200), learned: text(d.learned, "Ce am învățat"), changed: text(d.changed, "Ce am schimbat"),
  };
  if (!out.person_name && !out.organization) throw new DomainError("INVALID", "Scrie persoana sau organizația.");
  const raw = Array.isArray(d.interaction_dates) ? d.interaction_dates : String(d.interaction_dates || "").split(/[,\s]+/);
  const dates = [...new Set(raw.filter(Boolean).map((x) => cleanDate(x, "Data interacțiunii")))].sort();
  if (!dates.length) throw new DomainError("INVALID", "Adaugă cel puțin o dată a interacțiunii.");
  if (dates[dates.length - 1] > today()) throw new DomainError("INVALID", "Data interacțiunii nu poate fi în viitor.");
  out.interaction_dates = dates;
  return out;
}

function contactRow(id) {
  const r = db.prepare("SELECT * FROM stem_contacts WHERE id = ?").get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Contact negăsit.");
  return r;
}

function decorateContact(actor, r) {
  return {
    id: r.id, person_name: r.person_name, organization: r.organization, field: r.field, learned: r.learned, changed: r.changed,
    interaction_dates: JSON.parse(r.interaction_dates || "[]"), last_interaction: r.last_interaction,
    portfolio_eligible: rules.portfolioEligible(r.last_interaction), can_manage: can(actor, "outreach.manage"),
  };
}

function listContacts(actor) {
  assertCan(actor, "outreach.view");
  return {
    contacts: db.prepare("SELECT * FROM stem_contacts ORDER BY last_interaction DESC, id DESC").all().map((r) => decorateContact(actor, r)),
    retention_months: rules.RETENTION.stemContacts.months,
    can_manage: can(actor, "outreach.manage"),
  };
}

const CONTACT_COLUMNS = ["person_name", "organization", "field", "learned", "changed"];

function saveContact(actor, id, data) {
  assertCan(actor, "outreach.manage", null, MANAGE_TEXT);
  return writeContact(actor, actor.id, id, data);
}

// Unchecked create for the nightly group reading (created_by NULL). `viewer` only shapes the returned row.
function insertContact(createdBy, data) {
  return writeContact(null, createdBy, null, data);
}

function writeContact(actor, createdBy, id, data) {
  const current = id ? decorateContact(actor, contactRow(id)) : {};
  const c = cleanContact({ ...current, ...(data || {}) });
  const vals = [...CONTACT_COLUMNS.map((k) => c[k]), JSON.stringify(c.interaction_dates), c.interaction_dates[c.interaction_dates.length - 1]];
  if (id) {
    db.prepare(`UPDATE stem_contacts SET ${CONTACT_COLUMNS.map((k) => `${k} = ?`).join(", ")}, interaction_dates = ?, last_interaction = ?, updated_at = ${stamp} WHERE id = ?`)
      .run(...vals, Number(id));
    return decorateContact(actor, contactRow(id));
  }
  const newId = db.prepare(`INSERT INTO stem_contacts (${CONTACT_COLUMNS.join(", ")}, interaction_dates, last_interaction, created_by)
    VALUES (${CONTACT_COLUMNS.map(() => "?").join(", ")}, ?, ?, ?)`).run(...vals, createdBy).lastInsertRowid;
  return decorateContact(actor, contactRow(newId));
}

const createContact = (actor, data) => saveContact(actor, null, data);
const updateContact = (actor, id, data) => { contactRow(id); return saveContact(actor, id, data); };

function removeContact(actor, id) {
  assertCan(actor, "outreach.manage", null, MANAGE_TEXT);
  db.prepare("DELETE FROM stem_contacts WHERE id = ?").run(contactRow(id).id);
  return { ok: true };
}

// Retention (rules.RETENTION.stemContacts): erase the person's name, keep organization + learning. Returns the count.
function anonymizeOldContacts(now = new Date()) {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - rules.RETENTION.stemContacts.months);
  return db.prepare(`UPDATE stem_contacts SET person_name = NULL, updated_at = ${stamp} WHERE person_name IS NOT NULL AND last_interaction < ?`)
    .run(d.toISOString().slice(0, 10)).changes;
}

module.exports = {
  listEvents, getEvent, createEvent, updateEvent, removeEvent, addEventFiles, removeEventFile, openEventFile,
  listContacts, createContact, insertContact, updateContact, removeContact, anonymizeOldContacts,
};
