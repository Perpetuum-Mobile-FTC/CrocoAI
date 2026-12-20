const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { initEnv, makeMembers } = require("./_assign-env");
const env = initEnv("rem_group");
process.env.WA_GROUP_NON_TEHNIC = "nt@g.us";
const db = require("../src/db");
const gateway = require("../src/services/wa-gateway");
const reminders = require("../src/services/reminders");
const tasks = require("../src/services/tasks");
const { weekday } = require("../src/domain/time");

let M;
const AT = "2030-03-04T08:00";
const DUE = new Date("2030-03-04T06:01:00Z");
before(() => {
  M = makeMembers(db, [
    { key: "tl", role: "team_leader", department: "ambele" },
    { key: "hn", role: "head_nontech", department: "ambele" },
    { key: "ht", role: "head_tech", department: "tehnic" },
    { key: "n1", role: "member", department: "non-tehnic" },
    { key: "n2", role: "volunteer", department: "non-tehnic" },
    { key: "t1", role: "member", department: "tehnic" },
  ]);
});
after(() => { db.close(); env.cleanup(); });

test("a head reminds only members of their department; leaders anyone; also through a task with a reminder", () => {
  assert.equal(reminders.create(M.hn, { target_member_id: M.n1.id, message: "X", remind_at: AT }).target_member_id, M.n1.id);
  assert.throws(() => reminders.create(M.hn, { target_member_id: M.t1.id, message: "X", remind_at: AT }), /departamentul tău/);
  assert.throws(() => tasks.create(M.hn, { title: "X", assigned_member_id: M.t1.id, remind_at: AT }), /departamentul tău/);
  const t = tasks.create(M.hn, { title: "X", assigned_member_id: M.t1.id }); // a plain task is still allowed
  assert.throws(() => tasks.update(M.hn, t.id, { remind_at: AT }), /departamentul tău/);
  assert.ok(reminders.create(M.tl, { target_member_id: M.hn.id, message: "X", remind_at: AT }));
  assert.throws(() => reminders.create(M.n1, { target_member_id: M.n2.id, message: "X", remind_at: AT }), /permisiunea/);
});

test("group reminder: one task per member, one WhatsApp message in the group, none in private", async (t) => {
  assert.throws(() => reminders.createGroup(M.hn, { audience: "tehnic", message: "X", remind_at: AT }), /departamentul tău/);
  assert.throws(() => reminders.createGroup(M.hn, { audience: "echipa", message: "X", remind_at: AT }), /departamentul tău/);
  assert.throws(() => reminders.createGroup(M.n1, { audience: "non-tehnic", message: "X", remind_at: AT }), /departamentul tău/);
  assert.throws(() => reminders.createGroup(M.hn, { audience: "non-tehnic", message: "X", remind_at: "2020-01-01T08:00" }), /trecut/);
  db.prepare("UPDATE members SET phone_verified_at = '2026-01-01T00:00:00Z'").run();
  db.prepare("DELETE FROM tasks").run();
  const r = reminders.createGroup(M.hn, { audience: "non-tehnic", message: "Aduceți afișele", remind_at: AT });
  const rows = db.prepare("SELECT assigned_member_id FROM tasks WHERE batch_id = ?").all(r.id).map((x) => x.assigned_member_id);
  assert.deepEqual(rows.sort(), [M.n1.id, M.n2.id].sort());

  const sent = [];
  t.mock.method(global, "fetch", async (url, o) => { sent.push(JSON.parse(o.body)); return new Response('{"ok":true}', { status: 200 }); });
  const scheduler = require("../src/services/reminder-scheduler");
  await scheduler.tick(DUE);
  await scheduler.tick(DUE);
  const mine = sent.filter((s) => /afișele/.test(s.text || ""));
  assert.equal(mine.length, 1);
  assert.equal(mine[0].to, "nt@g.us");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM notifications WHERE body = 'Aduceți afișele'").get().c, 2);

  assert.throws(() => reminders.removeGroup(M.ht, r.id));
  reminders.removeGroup(M.hn, r.id);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM tasks WHERE batch_id = ?").get(r.id).c, 0);
});

test("AI tool: a department needs DA, and a wrong weekday is refused", async () => {
  const { buildToolList } = require("../src/ai/tools");
  const pending = require("../src/ai/pending");
  const list = await buildToolList({ actor: M.hn, channel: "wa", chatId: "c1" });
  const tool = list.find((x) => x.name === "creeaza_reminder");
  const say = async (a) => JSON.stringify(await tool.handler(a, {}));
  const before = db.prepare("SELECT COUNT(*) c FROM reminder_batches").get().c;
  assert.equal(weekday("2030-03-05"), "marți");
  assert.match(await say({ mesaj: "Veniți", cand: "2030-03-05T08:00", zi: "luni", grup: "non-tehnic" }), /e marți, nu luni/);
  assert.match(await say({ mesaj: "Veniți", cand: AT, zi: "luni", grup: "non-tehnic" }), /Răspunde DA/);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM reminder_batches").get().c, before);
  assert.match(await pending.confirmIfAny(M.hn.id, "c1", "da"), /2 persoane/);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM reminder_batches").get().c, before + 1);
});
