// Comportamente: who records for whom, catalog, notification, counts, delete, home card, retention.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("behaviors");
const { server } = require("../server");
const db = require("../src/db");
const behaviors = require("../src/services/behaviors");
const { CATALOG } = require("../src/domain/behaviors");

let BASE, M;
const cookies = {};
async function call(who, method, path, body) {
  cookies[who] = cookies[who] || await login(BASE, M[who].phone);
  const res = await fetch(`${BASE}${path}`, { method, headers: { "Content-Type": "application/json", Cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}
const give = (who, to, key = "rob_cod", note) => call(who, "POST", "/api/behaviors", { member_ids: [].concat(to).map((k) => M[k].id), key, note });

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "cl", role: "co_leader" }, { key: "mentor", role: "mentor" },
    { key: "ht", role: "head_tech", department: "tehnic" }, { key: "hn", role: "head_nontech", department: "non-tehnic" },
    { key: "t1", role: "member", department: "tehnic" }, { key: "n1", role: "volunteer", department: "non-tehnic" },
    { key: "both", role: "member", department: "ambele" }, { key: "left", role: "member", department: "tehnic", status: "iesit" },
  ]);
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

test("catalog: unique keys, both types in both groups", async () => {
  assert.equal(new Set(CATALOG.map((b) => b.key)).size, CATALOG.length);
  for (const type of ["pozitiv", "negativ"]) for (const group of ["general", "robotica"]) {
    assert.ok(CATALOG.filter((b) => b.type === type && b.group === group).length >= 5, `${type}/${group}`);
  }
  assert.equal((await call("ht", "GET", "/api/behaviors/catalog")).body.items.length, CATALOG.filter((b) => !b.from_rules || require("../src/domain/behaviors").rulesActive(new Date().toISOString().slice(0, 10))).length);
  assert.equal((await call("t1", "GET", "/api/behaviors/catalog")).status, 403);
});

test("head -> own department only; TL and co-leader -> everyone incl. heads; nobody else", async () => {
  for (const [who, to, status] of [
    ["ht", "t1", 200], ["ht", "both", 200], ["ht", "n1", 403], ["ht", "hn", 403], ["ht", "ht", 403],
    ["hn", "n1", 200], ["hn", "t1", 403],
    ["tl", "ht", 200], ["cl", "hn", 200], ["tl", "n1", 200], ["cl", "tl", 403], ["tl", "cl", 403], ["tl", "mentor", 403], ["tl", "left", 403],
    ["mentor", "t1", 403], ["t1", "both", 403], ["t1", "t1", 403],
  ]) assert.equal((await give(who, to)).status, status, `${who} -> ${to}`);
});

test("several members: all or nothing", async () => {
  const n = () => db.prepare("SELECT COUNT(*) c FROM behaviors").get().c;
  const start = n();
  assert.equal((await give("ht", ["t1", "n1"])).status, 403);
  assert.equal(n(), start);
  assert.equal((await give("tl", ["t1", "n1", "t1"])).body.length, 2, "duplicates counted once");
});

test("validation: unknown key, missing members, note required for „altceva”", async () => {
  assert.equal((await give("tl", "t1", "inexistent")).status, 400);
  assert.equal((await give("tl", [])).status, 400);
  assert.equal((await give("tl", "t1", "altul_negativ", "  ")).status, 400);
  assert.equal((await give("tl", "t1", "altul_negativ", "A plecat fără să anunțe")).status, 200);
  assert.equal((await give("tl", "t1", "rob_cod", "x".repeat(501))).status, 400);
});

test("member sees own list, counts and author; others only by right; notification without details in a negative title", async () => {
  await give("hn", "n1", "rob_fara_protectie", "la lipit");
  const own = (await call("n1", "GET", `/api/behaviors/member/${M.n1.id}`)).body;
  assert.equal(own.can_record, false);
  assert.equal(own.items[0].note, "la lipit");
  assert.equal(own.items[0].recorded_by_name, M.hn.full_name);
  assert.equal(own.items[0].can_delete, false);
  assert.equal(own.counts.pozitiv + own.counts.negativ, own.items.length);
  const notif = db.prepare("SELECT * FROM notifications WHERE member_id = ? AND type = 'behavior' ORDER BY id DESC").get(M.n1.id);
  assert.equal(notif.title, "Ai un comportament nou de îmbunătățit");
  assert.equal(notif.link, `/membri/${M.n1.id}?tab=comportamente`);
  for (const [who, status] of [["t1", 403], ["ht", 403], ["hn", 200], ["mentor", 200], ["cl", 200]]) {
    assert.equal((await call(who, "GET", `/api/behaviors/member/${M.n1.id}`)).status, status, who);
  }
  assert.equal((await call("n1", "GET", "/api/home")).body.behaviors.items.length, Math.min(3, own.items.length));
  assert.equal((await call("tl", "GET", "/api/home")).body.behaviors, null);
  assert.equal((await call("n1", "GET", `/api/members/${M.n1.id}`)).body.can_view_behaviors, true);
  assert.equal((await call("t1", "GET", `/api/members/${M.n1.id}`)).body.can_view_behaviors, false);
});

test("team summary: a head sees only their people, leaders and mentors everyone who can receive", async () => {
  const ids = async (who) => (await call(who, "GET", "/api/behaviors/summary")).body.members.map((m) => m.id);
  const ht = await ids("ht");
  assert.ok(ht.includes(M.t1.id) && ht.includes(M.both.id) && !ht.includes(M.n1.id) && !ht.includes(M.hn.id) && !ht.includes(M.ht.id));
  const tl = await ids("tl");
  for (const k of ["t1", "n1", "ht", "hn", "both"]) assert.ok(tl.includes(M[k].id), k);
  for (const k of ["tl", "cl", "mentor", "left"]) assert.ok(!tl.includes(M[k].id), k);
  assert.ok((await call("mentor", "GET", "/api/behaviors/summary")).body.members.every((m) => !m.can_record));
  assert.equal((await call("t1", "GET", "/api/behaviors/summary")).status, 403);
});

test("delete: author or leaders, not another head, not the member", async () => {
  const mk = async () => (await give("ht", "both")).body[0].id;
  const a = await mk();
  for (const who of ["both", "hn", "mentor"]) assert.equal((await call(who, "DELETE", `/api/behaviors/${a}`)).status, 403, who);
  assert.equal((await call("ht", "DELETE", `/api/behaviors/${a}`)).status, 200);
  assert.equal((await call("cl", "DELETE", `/api/behaviors/${await mk()}`)).status, 200);
  assert.equal((await call("cl", "DELETE", `/api/behaviors/${a}`)).status, 404);
});

test("TikTok (Art. 29.4): a task at every 5 negatives, not deletable by the member, gone with a mistake", async () => {
  const info = async () => (await call("tl", "GET", `/api/behaviors/member/${M.hn.id}`)).body;
  const tasks = () => db.prepare("SELECT * FROM tasks WHERE kind = 'tiktok' AND assigned_member_id = ? ORDER BY id").all(M.hn.id);
  db.prepare("DELETE FROM behaviors WHERE member_id = ?").run(M.hn.id);
  await give("tl", "hn", "progres");
  for (let i = 0; i < 4; i++) await give("tl", "hn", "intarzie");
  assert.equal(tasks().length, 0);
  assert.equal((await info()).tiktok.left, 1);
  const fifth = (await give("tl", "hn", "intarzie")).body[0].id;
  assert.equal(tasks().length, 1);
  assert.deepEqual((await info()).tiktok, { every: 5, left: 5, pending: 1, done: 0 });
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE member_id = ? AND link = '/taskuri' AND title LIKE '%TikTok%'").get(M.hn.id));
  assert.equal((await call("tl", "GET", "/api/behaviors/summary")).body.members.find((m) => m.id === M.hn.id).tiktok_pending, 1);

  // even a head cannot delete their own; a head who may not see the behaviours does not see the task
  assert.equal((await call("hn", "DELETE", `/api/tasks/${tasks()[0].id}`)).status, 403);
  const listed = async (who) => (await call(who, "GET", "/api/tasks")).body.some((t) => t.id === tasks()[0].id);
  assert.equal(await listed("hn"), true);
  assert.equal(await listed("cl"), true);
  assert.equal(await listed("ht"), false);

  await call("tl", "DELETE", `/api/behaviors/${fifth}`);
  assert.equal(tasks().length, 0, "mistake deleted -> task gone");
  await give("tl", "hn", "intarzie");
  assert.equal((await call("hn", "PATCH", `/api/tasks/${tasks()[0].id}`, { status: "done" })).status, 200);
  for (let i = 0; i < 5; i++) await give("cl", "hn", "neatent");
  assert.deepEqual((await info()).tiktok, { every: 5, left: 5, pending: 1, done: 1 });
  await call("tl", "DELETE", `/api/tasks/${tasks()[1].id}`); // waived by a leader: the next negative does not bring it back
  await give("tl", "hn", "neatent");
  assert.equal(tasks().length, 1);
});

test("counts are per season; retention removes rows older than 3 years", () => {
  const ins = db.prepare("INSERT INTO behaviors (member_id, behavior_key, type, created_at) VALUES (?, 'progres', 'pozitiv', ?)");
  const before = behaviors.listFor(M.tl, M.both.id);
  const ago = (y) => { const d = new Date(); d.setFullYear(d.getFullYear() - y); return d.toISOString(); };
  ins.run(M.both.id, ago(2)); ins.run(M.both.id, ago(4));
  const now = behaviors.listFor(M.tl, M.both.id);
  assert.deepEqual(now.counts, before.counts);
  assert.equal(now.items.length, before.items.length + 2);
  assert.equal(require("../src/services/retention").run().behaviors, 1);
});

test("every behavior icon is a name from public/js/icons.js (no emojis in the UI)", async () => {
  const { ICON_PATHS } = await import("../public/js/icons.js");
  for (const b of require("../src/domain/behaviors").CATALOG) assert.ok(ICON_PATHS[b.icon], `${b.key}: unknown icon "${b.icon}"`);
});
