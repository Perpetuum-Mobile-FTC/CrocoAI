// Reminders = tasks with remind_at (docs/design-meniu-v2.md §2). This is the compatibility layer behind
// /api/reminders and the AI tool creeaza_reminder: same validation/permissions as before (always a member,
// never a raw phone - audit fix B-HIGH-2), but the reminder is stored and sent as a task.
// The `reminders` table is history only (+ legacy phone-only rows the scheduler still sends, migration 018).
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const tasks = require("./tasks");

// Task row -> the reminder shape the old API returned (id = task id).
function toReminder(t) {
  return {
    id: t.id, task_id: t.id, message: t.title, remind_at: t.remind_at,
    target_member_id: t.assigned_member_id, target_name: t.assigned_name,
    sent: t.reminded, attempts: t.remind_attempts, failed: t.remind_failed, created_at: t.created_at,
  };
}

function create(actor, data) {
  const { target_member_id, message, remind_at } = data || {};
  if (!message || !remind_at) throw new DomainError("INVALID", "Mesajul și data sunt obligatorii.");
  const targetId = target_member_id || actor.id;
  assertCan(actor, targetId !== actor.id ? "reminders.create_other" : "reminders.create_self");
  const target = db.prepare("SELECT * FROM members WHERE id = ?").get(targetId);
  if (!target) throw new DomainError("NOT_FOUND", "Membru negăsit.");
  if (target.status !== "activ" && targetId !== actor.id) {
    throw new DomainError("INVALID", "Remindere pot fi create doar pentru membri activi.");
  }
  return toReminder(tasks.create(actor, { title: message, assigned_member_id: targetId, remind_at }));
}

function list(actor, { sent } = {}) {
  return tasks.list(actor, { withReminder: true, reminded: sent }).map(toReminder);
}

function remove(actor, id) {
  const t = db.prepare("SELECT * FROM tasks WHERE id = ? AND remind_at IS NOT NULL").get(id);
  if (!t) throw new DomainError("NOT_FOUND", "Reminder negăsit.");
  if (t.assigned_member_id !== actor.id) assertCan(actor, "reminders.create_other");
  tasks.remove(actor, id);
}

// ─── Pentru un departament / toată echipa ─────────────────────────────────────────────────────
// One task per member (each ticks their own; in-app + push) and ONE message in the audience's WhatsApp group, sent by the
// scheduler. Never a private WhatsApp per member: mass DMs get the number banned.
const AUDIENCES = {
  tehnic: { label: "Departamentul Tehnic", groupEnv: "WA_GROUP_TEHNIC" },
  "non-tehnic": { label: "Departamentul Non-Tehnic", groupEnv: "WA_GROUP_NON_TEHNIC" },
  echipa: { label: "Toată echipa", groupEnv: "TEAM_GROUP_ID" },
};
const groupTarget = (audience) => ({ department: audience === "echipa" ? null : audience });
const waGroupOf = (audience) => process.env[AUDIENCES[audience].groupEnv] || null;

// The audiences this actor may remind (same policy check as createGroup) - the SPA offers exactly these, no role list in it.
function audiencesFor(actor) {
  return Object.keys(AUDIENCES).filter((a) => can(actor, "reminders.create_group", groupTarget(a)));
}

// The invitee rule of meetings, without the author and the App Store review account.
function audienceMembers(actor, audience) {
  const review = db.prepare("SELECT id FROM members WHERE username = 'apple.review'").get();
  return require("./attendance").invitedMemberIds({ target_dept: groupTarget(audience).department })
    .filter((id) => id !== actor.id && !(review && review.id === id));
}

// dryRun: validates and returns what would be created (the AI shows it before asking for „DA”).
function createGroup(actor, data, { dryRun = false } = {}) {
  const { audience, message, remind_at } = data || {};
  if (!Object.hasOwn(AUDIENCES, String(audience))) throw new DomainError("INVALID", "Alege departamentul sau toată echipa.");
  assertCan(actor, "reminders.create_group", groupTarget(audience),
    "Poți pune remindere doar pentru departamentul tău. Pentru ceilalți cere-i Team Leader-ului sau Co-Leader-ului.");
  if (!message || !String(message).trim() || !remind_at) throw new DomainError("INVALID", "Mesajul și data sunt obligatorii.");
  tasks.checkTitle(message);
  const remindAt = tasks.parseRemindAt(remind_at);
  if (Date.parse(remindAt) <= Date.now()) throw new DomainError("INVALID", "Ora reminderului e în trecut.");
  const ids = audienceMembers(actor, audience);
  if (!ids.length) throw new DomainError("INVALID", "Nu e nimeni activ în acest grup.");
  const result = { audience, label: AUDIENCES[audience].label, message: String(message).trim(), remind_at: remindAt, members: ids.length, whatsapp_group: !!waGroupOf(audience) };
  if (dryRun) return result;
  const id = db.transaction(() => {
    const batchId = db.prepare("INSERT INTO reminder_batches (audience, message, remind_at, created_by) VALUES (?, ?, ?, ?)")
      .run(audience, result.message, remindAt, actor.id).lastInsertRowid;
    for (const memberId of ids) tasks.insertTask({ createdBy: actor.id, assigneeId: memberId, title: result.message, remindAt, batchId });
    return batchId;
  })();
  return { id, ...result };
}

// Takes it back for everyone (tasks go with the batch). Whoever may create for that audience may also delete.
function removeGroup(actor, id) {
  const b = db.prepare("SELECT * FROM reminder_batches WHERE id = ?").get(id);
  if (!b) throw new DomainError("NOT_FOUND", "Reminder negăsit.");
  assertCan(actor, "reminders.create_group", groupTarget(b.audience));
  db.transaction(() => {
    db.prepare("DELETE FROM tasks WHERE batch_id = ?").run(b.id);
    db.prepare("DELETE FROM reminder_batches WHERE id = ?").run(b.id);
  })();
}

module.exports = { create, list, remove, toReminder, createGroup, removeGroup, audiencesFor, waGroupOf, AUDIENCES };
