// Positive / negative behaviours (catalog: domain/behaviors.js; who gives them to whom: policy behaviors.*).
// Counts are for the current season (rules.seasonFor); the list keeps everything until retention removes it.
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const { seasonFor } = require("../domain/rules");
const { bucharestToUtcMs } = require("../domain/time");
const catalogDef = require("../domain/behaviors");
const { deliver } = require("./delivery");

const MAX_MEMBERS = 60;

function seasonStart(now = new Date()) {
  const season = seasonFor(now);
  return { id: season.id, from: new Date(bucharestToUtcMs(season.from, "00:00")).toISOString() };
}

function requireMember(id) {
  const m = db.prepare("SELECT * FROM members WHERE id = ?").get(id);
  if (!m) throw new DomainError("NOT_FOUND", "Membru negăsit.");
  return m;
}

// Catalog for the form. Whoever cannot record anything does not need it.
function catalog(actor) {
  assertCan(actor, "behaviors.record");
  return { types: catalogDef.TYPES, groups: catalogDef.GROUPS, note_max: catalogDef.NOTE_MAX, items: catalogDef.CATALOG.filter((b) => !b.retired) };
}

function decorate(actor, row) {
  const b = catalogDef.get(row.behavior_key) || { label: row.behavior_key, icon: "", group: "general" };
  return {
    id: row.id, member_id: row.member_id, key: row.behavior_key, type: row.type, label: b.label, icon: b.icon, group: b.group,
    article: b.article || null, note: row.note, recorded_by_name: row.recorded_by_name || null, created_at: row.created_at,
    can_delete: can(actor, "behaviors.delete", row),
  };
}

const SELECT = "SELECT b.*, a.full_name AS recorded_by_name FROM behaviors b LEFT JOIN members a ON a.id = b.recorded_by";

function counts(memberId, from) {
  const c = { pozitiv: 0, negativ: 0 };
  for (const r of db.prepare("SELECT type, COUNT(*) n FROM behaviors WHERE member_id = ? AND created_at >= ? GROUP BY type").all(memberId, from)) c[r.type] = r.n;
  return c;
}

// ─── TikTok (Art. 29.4): a task for every TIKTOK_EVERY negative behaviours in the season ───
const TIKTOK_TITLE = "Fă un TikTok pentru echipă (Art. 29.4)";

function tiktokTasks(memberId, from) {
  return db.prepare("SELECT * FROM tasks WHERE kind = 'tiktok' AND assigned_member_id = ? AND created_at >= ? ORDER BY id DESC").all(memberId, from);
}

function tiktokInfo(memberId, from, negative) {
  const tasks = tiktokTasks(memberId, from);
  const every = catalogDef.TIKTOK_EVERY;
  return { every, left: every - (negative % every), pending: tasks.filter((t) => t.status === "pending").length, done: tasks.filter((t) => t.status === "done").length };
}

// After a negative one was recorded. Only on the threshold itself, so a task a leader deleted does not come back.
function addTiktok(actor, member, from) {
  const negative = counts(member.id, from).negativ;
  if (negative % catalogDef.TIKTOK_EVERY !== 0 || tiktokTasks(member.id, from).length >= negative / catalogDef.TIKTOK_EVERY) return false;
  db.prepare("INSERT INTO tasks (title, assigned_member_id, assigned_name, created_by, kind) VALUES (?, ?, ?, ?, 'tiktok')")
    .run(TIKTOK_TITLE, member.id, member.full_name, actor.id);
  return true;
}

// After a mistake was deleted: the TikTok it triggered goes too, unless already made.
function dropTiktok(memberId, from) {
  const tasks = tiktokTasks(memberId, from);
  const expected = Math.floor(counts(memberId, from).negativ / catalogDef.TIKTOK_EVERY);
  const last = tasks.find((t) => t.status === "pending");
  if (tasks.length > expected && last) db.prepare("DELETE FROM tasks WHERE id = ?").run(last.id);
}

// data: { member_ids: [..], key, note }. One behaviour for one or more members, all or nothing.
function record(actor, data) {
  assertCan(actor, "behaviors.record");
  const d = data || {};
  const ids = [...new Set((Array.isArray(d.member_ids) ? d.member_ids : []).map(Number))];
  if (!ids.length || ids.some((id) => !Number.isInteger(id))) throw new DomainError("INVALID", "Alege cel puțin un membru.");
  if (ids.length > MAX_MEMBERS) throw new DomainError("INVALID", `Poți alege cel mult ${MAX_MEMBERS} de membri odată.`);
  const b = catalogDef.get(d.key);
  if (!b || b.retired) throw new DomainError("INVALID", "Alege un comportament din listă.");
  const note = typeof d.note === "string" ? d.note.trim() : "";
  if (b.needs_note && !note) throw new DomainError("INVALID", "Scrie în notă despre ce e vorba.");
  if (note.length > catalogDef.NOTE_MAX) throw new DomainError("INVALID", `Nota are maximum ${catalogDef.NOTE_MAX} de caractere.`);
  const members = ids.map(requireMember);
  for (const m of members) {
    assertCan(actor, "behaviors.record", m, `Nu îi poți înregistra comportamente lui ${m.full_name}.`);
  }

  const insert = db.prepare("INSERT INTO behaviors (member_id, behavior_key, type, note, recorded_by) VALUES (?, ?, ?, ?, ?)");
  const { from } = seasonStart();
  const tiktok = [];
  const rowIds = db.transaction(() => members.map((m) => {
    const id = insert.run(m.id, b.key, b.type, note || null, actor.id).lastInsertRowid;
    if (b.type === "negativ" && addTiktok(actor, m, from)) tiktok.push(m);
    return id;
  }))();

  // In-app + push, no WhatsApp. The title reaches the lock screen, so a negative one does not say what it is about.
  const title = b.type === "pozitiv" ? `Comportament pozitiv: ${b.label}` : "Ai un comportament nou de îmbunătățit";
  const body = [b.type === "pozitiv" ? null : b.label, note || null].filter(Boolean).join(" — ");
  for (const m of members) {
    deliver(m.id, { type: "behavior", title, body, link: `/membri/${m.id}?tab=comportamente` });
  }
  for (const m of tiktok) {
    deliver(m.id, { type: "behavior", title: "Ai de făcut un TikTok pentru echipă", body: `Ai ajuns la ${catalogDef.TIKTOK_EVERY} comportamente negative (Art. 29.4). Îl găsești la Taskuri.`, link: "/taskuri" });
  }
  return rowIds.map((id) => decorate(actor, db.prepare(`${SELECT} WHERE b.id = ?`).get(id)));
}

function listFor(actor, memberId) {
  const member = requireMember(memberId);
  assertCan(actor, "behaviors.view", member);
  const season = seasonStart();
  const c = counts(member.id, season.from);
  return {
    season: season.id,
    counts: c,
    tiktok: tiktokInfo(member.id, season.from, c.negativ),
    can_record: can(actor, "behaviors.record", member),
    items: db.prepare(`${SELECT} WHERE b.member_id = ? ORDER BY b.created_at DESC, b.id DESC`).all(member.id).map((r) => decorate(actor, r)),
  };
}

// Team page: every member who can receive behaviours and whom the actor may see, with the season's counts.
function summary(actor) {
  assertCan(actor, "behaviors.view_team");
  const season = seasonStart();
  const members = db.prepare("SELECT * FROM members WHERE status IN ('activ', 'pauza') ORDER BY full_name").all()
    .filter((m) => can(actor, "behaviors.receive", m) && Number(m.id) !== Number(actor.id) && can(actor, "behaviors.view", m));
  return {
    season: season.id,
    members: members.map((m) => ({ id: m.id, name: m.full_name, role: m.role, department: m.department,
      counts: counts(m.id, season.from), tiktok_pending: tiktokTasks(m.id, season.from).filter((t) => t.status === "pending").length, can_record: can(actor, "behaviors.record", m) })),
  };
}

// A mistake: the author or a Team Leader / Co-Leader takes it back.
function remove(actor, id) {
  const row = db.prepare("SELECT * FROM behaviors WHERE id = ?").get(id);
  if (!row) throw new DomainError("NOT_FOUND", "Comportament negăsit.");
  assertCan(actor, "behaviors.delete", row, "Doar autorul sau Team Leader-ul / Co-Leader-ul pot șterge comportamentul.");
  const { from } = seasonStart();
  db.transaction(() => {
    db.prepare("DELETE FROM behaviors WHERE id = ?").run(row.id);
    if (row.type === "negativ" && row.created_at >= from) dropTiktok(row.member_id, from);
  })();
  return { ok: true };
}

module.exports = { catalog, record, listFor, summary, remove };
