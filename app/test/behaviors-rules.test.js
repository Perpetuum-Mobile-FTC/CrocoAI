// Art. 29.5-29.10: start date, written reason, talk at 3, messages at 10 and 15, contesting. test/behaviors.test.js covers the rest.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("behaviors-rules");
const { server } = require("../server");
const db = require("../src/db");
const def = require("../src/domain/behaviors");
const { easter, isWorkday, addWorkdays } = require("../src/domain/workdays");

let BASE, M;
const cookies = {};
const START = def.RULES_FROM;
async function call(who, method, path, body) {
  cookies[who] = cookies[who] || await login(BASE, M[who].phone);
  const res = await fetch(`${BASE}${path}`, { method, headers: { "Content-Type": "application/json", Cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}
const give = async (who, to, n = 1, note = "ieri, la atelier") => {
  let r;
  for (let i = 0; i < n; i++) r = await call(who, "POST", "/api/behaviors", { member_ids: [M[to].id], key: "intarzie", note });
  return r;
};
const card = async (who, of) => (await call(who, "GET", `/api/behaviors/member/${M[of].id}`)).body;
const talks = (of) => db.prepare("SELECT * FROM tasks WHERE kind = 'discutie' AND about_member_id = ?").all(M[of].id);
const notified = (who, like) => db.prepare("SELECT COUNT(*) c FROM notifications WHERE member_id = ? AND title LIKE ?").get(M[who].id, like).c;

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "cl", role: "co_leader" }, { key: "mentor", role: "mentor" },
    { key: "ht", role: "head_tech", department: "tehnic" }, { key: "hn", role: "head_nontech", department: "non-tehnic" },
    { key: "t1", role: "member", department: "tehnic" }, { key: "n1", role: "member", department: "non-tehnic" },
  ]);
});
beforeEach(() => { def.RULES_FROM = "2020-01-01"; db.exec("DELETE FROM behaviors; DELETE FROM tasks; DELETE FROM notifications;"); });
after(async () => { def.RULES_FROM = START; await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

test("working days: weekends, fixed and Easter holidays", () => {
  assert.equal(easter(2027), "2027-05-02");
  for (const d of ["2027-01-01", "2027-01-07", "2027-04-30", "2027-05-03", "2027-06-21", "2027-01-16"]) assert.equal(isWorkday(d), false, d);
  assert.equal(addWorkdays("2026-12-21", 15), "2027-01-15", "announced on 21 December -> in force on the 16th");
});

test("before the start date nothing changes: no reason needed, no talk, no contest", async () => {
  def.RULES_FROM = "2999-01-01";
  assert.equal((await give("ht", "t1", 3, "")).status, 200);
  assert.equal(talks("t1").length, 0);
  const i = (await card("t1", "t1")).items[0];
  assert.equal(i.can_contest, false);
  assert.equal((await call("t1", "POST", `/api/behaviors/${i.id}/contest`, { text: "x" })).status, 400);
  assert.equal((await call("ht", "POST", "/api/behaviors", { member_ids: [M.t1.id], key: "comentariu_decizie", note: "x" })).status, 400);
  assert.ok(!(await call("ht", "GET", "/api/behaviors/catalog")).body.items.some((b) => b.key === "comentariu_decizie"));
});

test("a negative one needs a written reason, a positive one does not", async () => {
  assert.equal((await give("ht", "t1", 1, " ")).status, 400);
  assert.equal((await call("ht", "POST", "/api/behaviors", { member_ids: [M.t1.id], key: "rob_cod" })).status, 200);
  assert.equal((await call("ht", "POST", "/api/behaviors", { member_ids: [M.t1.id], key: "comentariu_decizie", note: "pe grup" })).status, 200);
});

test("3 negatives: one talk for the department's head, hidden from the member and the other head", async () => {
  await give("tl", "t1", 2);
  assert.equal(talks("t1").length, 0);
  const third = (await give("tl", "t1")).body[0].id;
  assert.equal(talks("t1").length, 1);
  assert.equal(talks("t1")[0].assigned_member_id, M.ht.id);
  assert.ok(talks("t1")[0].due_date);
  const sees = async (who) => (await call(who, "GET", "/api/tasks")).body.some((t) => t.kind === "discutie");
  assert.deepEqual([await sees("ht"), await sees("tl"), await sees("hn"), await sees("t1")], [true, true, false, false]);
  await call("tl", "DELETE", `/api/behaviors/${third}`);
  assert.equal(talks("t1").length, 0, "below 3 again -> the talk goes");
  await give("cl", "hn", 3);
  assert.equal(db.prepare("SELECT role FROM members WHERE id = ?").get(talks("hn")[0].assigned_member_id).role, "team_leader", "a head talks with the Team Leader");
});

test("10 and 15: TL and Co-Leader get a message, the member at 10", async () => {
  await give("ht", "t1", 9);
  assert.equal(notified("tl", "%avertisment%"), 0);
  await give("ht", "t1");
  assert.deepEqual([notified("tl", "%verbal%"), notified("cl", "%verbal%"), notified("t1", "Ai un mesaj%"), notified("hn", "%")], [1, 1, 1, 0]);
  await give("ht", "t1", 5);
  assert.deepEqual([notified("tl", "%scris%"), notified("cl", "%scris%")], [1, 1]);
});

test("contest: not counted while open; the recorder does not decide; rejected -> mentor -> final", async () => {
  const id = (await give("tl", "t1", 3)).body[0].id;
  const path = `/api/behaviors/${id}/contest`;
  assert.equal((await call("n1", "POST", path, { text: "nu" })).status, 403);
  assert.equal((await call("t1", "POST", path, { text: " " })).status, 400);
  assert.equal((await call("t1", "POST", path, { text: "Nu eram acolo" })).status, 200);
  assert.equal((await card("t1", "t1")).counts.negativ, 2);
  assert.equal(talks("t1").length, 0);
  assert.equal((await call("t1", "POST", path, { text: "din nou" })).status, 403);
  assert.deepEqual([notified("cl", "Contestație%"), notified("tl", "Contestație%"), notified("mentor", "Contestație%")], [1, 0, 0]);
  const review = async (who) => ((await call(who, "GET", "/api/home/review")).body.items.find((i) => i.key === "contestatii") || { count: 0 }).count;
  assert.deepEqual([await review("cl"), await review("tl"), await review("mentor")], [1, 0, 0]);

  for (const who of ["tl", "ht", "mentor", "t1"]) assert.equal((await call(who, "POST", `${path}/decide`, { accept: true, note: "ok" })).status, 403, who);
  assert.equal((await call("cl", "POST", `${path}/decide`, { accept: false })).status, 400, "reason required");
  assert.equal((await call("cl", "POST", `${path}/decide`, { accept: false, note: "Erai pe listă" })).status, 200);
  assert.equal((await card("t1", "t1")).counts.negativ, 3);
  assert.equal(talks("t1").length, 1, "counts again -> the talk is back");

  assert.equal((await call("t1", "POST", `${path}/mentor`)).status, 200);
  assert.equal((await card("t1", "t1")).counts.negativ, 2);
  assert.equal((await call("cl", "POST", `${path}/decide`, { accept: false, note: "x" })).status, 403);
  assert.equal((await call("mentor", "POST", `${path}/decide`, { accept: false, note: "Rămâne" })).status, 200);
  const row = (await card("t1", "t1")).items.find((i) => i.id === id);
  assert.deepEqual([row.contest.status, row.can_contest, row.can_escalate], ["respinsa_mentor", false, false]);
});

test("an accepted contest cancels it; after 5 working days it is too late", async () => {
  const id = (await give("ht", "t1")).body[0].id;
  await call("t1", "POST", `/api/behaviors/${id}/contest`, { text: "Greșit" });
  assert.equal((await call("tl", "POST", `/api/behaviors/${id}/contest/decide`, { accept: true, note: "Așa e" })).body.contest.status, "admisa");
  assert.equal((await card("t1", "t1")).counts.negativ, 0);
  const old = (await give("ht", "t1")).body[0].id;
  db.prepare("UPDATE behaviors SET created_at = ? WHERE id = ?").run(new Date(Date.now() - 30 * 86400000).toISOString(), old);
  assert.equal((await card("t1", "t1")).items.find((i) => i.id === old).can_contest, false);
  assert.equal((await call("t1", "POST", `/api/behaviors/${old}/contest`, { text: "târziu" })).status, 400);
});
