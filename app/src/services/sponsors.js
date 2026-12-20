// Sponsori (docs/design-caiet-outreach.md §3, Sustain). Level and benefits come from rules.js (by amount); the amount
// itself is shown/set only with sponsors.view_amounts. A follow-up date creates one task (+ reminder) for the owner.
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const rules = require("../domain/rules");
const { bucharestToUtcMs } = require("../domain/time");

const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const FOLLOWUP_KIND = "sponsor_followup";
const label = (list, key) => (list.find((x) => x.key === key) || {}).label || key;

function text(v, name, max) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (s.length > max) throw new DomainError("INVALID", `${name} poate avea cel mult ${max} de caractere.`);
  return s || null;
}

function row(id) {
  const r = db.prepare("SELECT s.*, m.full_name AS owner_name FROM sponsors s LEFT JOIN members m ON m.id = s.owner_id WHERE s.id = ?").get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Sponsor negăsit.");
  return r;
}

function decorate(actor, r) {
  const level = rules.sponsorLevel(r.amount);
  const done = JSON.parse(r.benefits_done || "{}");
  const showAmount = can(actor, "sponsors.view_amounts");
  return {
    id: r.id, company: r.company, contact_person: r.contact_person, status: r.status, status_label: label(rules.SPONSOR_STATUSES, r.status),
    amount: showAmount ? r.amount : null, amount_hidden: !showAmount,
    level, level_label: level ? label(rules.SPONSOR_LEVELS, level) : null,
    benefits: rules.sponsorBenefits(level).map((b) => ({ ...b, done: !!done[b.key] })),
    owner_id: r.owner_id, owner_name: r.owner_name || null, follow_up_date: r.follow_up_date, follow_up_task_id: r.follow_up_task_id,
    notes: r.notes, created_at: r.created_at, updated_at: r.updated_at,
  };
}

function list(actor) {
  assertCan(actor, "sponsors.view");
  const sponsors = db.prepare("SELECT s.*, m.full_name AS owner_name FROM sponsors s LEFT JOIN members m ON m.id = s.owner_id ORDER BY s.company COLLATE NOCASE").all()
    .map((r) => decorate(actor, r));
  const byStatus = Object.fromEntries(rules.SPONSOR_STATUSES.map((s) => [s.key, sponsors.filter((x) => x.status === s.key).length]));
  const signed = sponsors.filter((s) => s.status === "semnat");
  return {
    sponsors,
    summary: { by_status: byStatus, signed_total: can(actor, "sponsors.view_amounts") ? signed.reduce((s, x) => s + (x.amount || 0), 0) : null },
    statuses: rules.SPONSOR_STATUSES, levels: rules.SPONSOR_LEVELS, benefits: rules.SPONSOR_BENEFITS,
    members: db.prepare("SELECT id, full_name AS name FROM members WHERE status = 'activ' ORDER BY full_name").all(),
    can_manage: can(actor, "sponsors.manage"), can_view_amounts: can(actor, "sponsors.view_amounts"),
  };
}

function get(actor, id) {
  assertCan(actor, "sponsors.view");
  return decorate(actor, row(id));
}

function clean(actor, d, current = {}) {
  const company = text(d.company, "Firma", 200);
  if (!company) throw new DomainError("INVALID", "Scrie numele firmei.");
  if (!rules.SPONSOR_STATUSES.some((s) => s.key === d.status)) throw new DomainError("INVALID", "Status necunoscut.");
  const out = { company, contact_person: text(d.contact_person, "Persoana de contact", 120), status: d.status, notes: text(d.notes, "Notițele", 4000) };
  // The amount: only who may see it may change it; anyone else keeps the stored value untouched.
  out.amount = current.amount === undefined ? null : current.amount;
  if (d.amount !== undefined && can(actor, "sponsors.view_amounts")) {
    const n = d.amount === null || d.amount === "" ? null : Number(d.amount);
    if (n !== null && (!Number.isFinite(n) || n < 0)) throw new DomainError("INVALID", "Suma trebuie să fie un număr pozitiv (RON).");
    out.amount = n;
  }
  out.owner_id = d.owner_id ? Number(d.owner_id) : null;
  if (out.owner_id && !db.prepare("SELECT 1 FROM members WHERE id = ? AND status = 'activ'").get(out.owner_id)) {
    throw new DomainError("INVALID", "Responsabilul trebuie să fie un membru activ.");
  }
  out.follow_up_date = d.follow_up_date ? String(d.follow_up_date).slice(0, 10) : null;
  if (out.follow_up_date && (!/^\d{4}-\d{2}-\d{2}$/.test(out.follow_up_date) || isNaN(Date.parse(out.follow_up_date)))) {
    throw new DomainError("INVALID", "Data de follow-up nu e validă (AAAA-LL-ZZ).");
  }
  return out;
}

// One pending task per sponsor for the owner: created, moved or removed as the follow-up date / owner change.
function syncFollowUp(sponsorId) {
  const s = row(sponsorId);
  const task = s.follow_up_task_id ? db.prepare("SELECT * FROM tasks WHERE id = ?").get(s.follow_up_task_id) : null;
  const pending = task && task.status === "pending" ? task : null;
  if (!s.follow_up_date || !s.owner_id) {
    if (pending) db.prepare("DELETE FROM tasks WHERE id = ?").run(pending.id);
    db.prepare("UPDATE sponsors SET follow_up_task_id = NULL WHERE id = ?").run(s.id);
    return null;
  }
  const remindMs = bucharestToUtcMs(s.follow_up_date, rules.SPONSOR_FOLLOWUP_TIME);
  const freeSlot = db.prepare(`SELECT COUNT(*) c FROM tasks WHERE assigned_member_id = ? AND id != ? AND remind_at IS NOT NULL
    AND reminded = 0 AND remind_failed = 0 AND status = 'pending'`).get(s.owner_id, pending ? pending.id : 0).c < rules.MAX_ACTIVE_REMINDERS_PER_MEMBER;
  const remindAt = remindMs > Date.now() && freeSlot ? new Date(remindMs).toISOString() : null;
  const title = `Follow-up sponsor: ${s.company}`.slice(0, rules.TASK_TITLE_MAX);
  if (pending && pending.assigned_member_id === s.owner_id && pending.due_date === s.follow_up_date && pending.title === title) return pending.id;
  if (pending) {
    db.prepare("UPDATE tasks SET title = ?, assigned_member_id = ?, assigned_name = ?, due_date = ?, remind_at = ?, reminded = 0, remind_attempts = 0, remind_failed = 0 WHERE id = ?")
      .run(title, s.owner_id, s.owner_name, s.follow_up_date, remindAt, pending.id);
    return pending.id;
  }
  const id = db.prepare("INSERT INTO tasks (title, assigned_member_id, assigned_name, due_date, remind_at, created_by, kind) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(title, s.owner_id, s.owner_name, s.follow_up_date, remindAt, s.created_by, FOLLOWUP_KIND).lastInsertRowid;
  db.prepare("UPDATE sponsors SET follow_up_task_id = ? WHERE id = ?").run(id, s.id);
  return id;
}

const MANAGE_TEXT = "Doar conducerea și departamentul Non-Tehnic pot gestiona sponsorii.";
const COLUMNS = ["company", "contact_person", "status", "amount", "owner_id", "follow_up_date", "notes"];

function create(actor, data) {
  assertCan(actor, "sponsors.manage", null, MANAGE_TEXT);
  return get(actor, insertSponsor(actor, actor.id, data));
}

// Unchecked create for the nightly group reading (created_by NULL, no amount, no owner -> no follow-up task). -> the new id.
function insertSponsor(actor, createdBy, data) {
  const c = clean(actor, { status: "de_contactat", ...(data || {}) });
  return db.transaction(() => {
    const newId = db.prepare(`INSERT INTO sponsors (${COLUMNS.join(", ")}, created_by) VALUES (${COLUMNS.map(() => "?").join(", ")}, ?)`)
      .run(...COLUMNS.map((k) => c[k]), createdBy).lastInsertRowid;
    syncFollowUp(newId);
    return newId;
  })();
}

function update(actor, id, patch = {}) {
  assertCan(actor, "sponsors.manage", null, MANAGE_TEXT);
  const r = row(id);
  const c = clean(actor, { ...r, ...patch, amount: patch.amount }, r);
  db.transaction(() => {
    db.prepare(`UPDATE sponsors SET ${COLUMNS.map((k) => `${k} = ?`).join(", ")}, updated_at = ${stamp} WHERE id = ?`).run(...COLUMNS.map((k) => c[k]), r.id);
    syncFollowUp(r.id);
  })();
  return get(actor, r.id);
}

// Tick a delivered benefit of the sponsor's level. body: { key, done }
function setBenefit(actor, id, { key, done } = {}) {
  assertCan(actor, "sponsors.manage", null, MANAGE_TEXT);
  const r = row(id);
  if (!rules.sponsorBenefits(rules.sponsorLevel(r.amount)).some((b) => b.key === key)) {
    throw new DomainError("INVALID", "Beneficiul nu se aplică nivelului acestui sponsor.");
  }
  const map = JSON.parse(r.benefits_done || "{}");
  if (done) map[key] = true; else delete map[key];
  db.prepare(`UPDATE sponsors SET benefits_done = ?, updated_at = ${stamp} WHERE id = ?`).run(JSON.stringify(map), r.id);
  return get(actor, r.id);
}

function remove(actor, id) {
  assertCan(actor, "sponsors.manage", null, MANAGE_TEXT);
  const r = row(id);
  db.transaction(() => {
    if (r.follow_up_task_id) db.prepare("DELETE FROM tasks WHERE id = ? AND status = 'pending'").run(r.follow_up_task_id);
    db.prepare("DELETE FROM sponsors WHERE id = ?").run(r.id);
  })();
  return { ok: true };
}

// Retention (rules.RETENTION.sponsorContacts): erase the contact person of refused sponsors. Returns the count.
function anonymizeRefused(now = new Date()) {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - rules.RETENTION.sponsorContacts.months);
  return db.prepare("UPDATE sponsors SET contact_person = NULL WHERE contact_person IS NOT NULL AND status = ? AND updated_at < ?")
    .run(rules.RETENTION.sponsorContacts.status, d.toISOString()).changes;
}

module.exports = { list, get, create, insertSponsor, update, setBenefit, remove, anonymizeRefused, FOLLOWUP_KIND };
