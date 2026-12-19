// Statistici (GET /api/stats): TL + co-leader only (policy stats.view), four sections, numbers on seeded data.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");

const env = initEnv("stats");
const { server } = require("../server");
const db = require("../src/db");
const stats = require("../src/services/stats");

let BASE;
let M;
before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" },
    { key: "co", role: "co_leader" },
    { key: "head", role: "head_tech", department: "tehnic" },
    { key: "mentor", role: "mentor" },
    { key: "a", role: "member", department: "non-tehnic" },
    { key: "b", role: "member", department: "tehnic" },
    { key: "c", role: "member", department: "non-tehnic" },
    { key: "paused", role: "member", status: "pauza" },
  ]);
  // b and c still on the temporary password; c never logged in. The paused member is not counted at all.
  db.prepare("UPDATE members SET must_change_password = 1 WHERE id IN (?, ?, ?)").run(M.b.id, M.c.id, M.paused.id);
  db.prepare("UPDATE members SET last_login = '2026-12-01T10:00:00Z', last_seen_at = '2026-12-01T10:00:00Z' WHERE id IN (?, ?)").run(M.a.id, M.b.id);
  db.prepare("UPDATE members SET last_login = NULL, last_seen_at = NULL WHERE id = ?").run(M.c.id);
  db.prepare("INSERT INTO nontech_choices (member_id, team_key, primary_role, chosen_by) VALUES (?, 'x', 'y', ?)").run(M.a.id, M.a.id);
  db.prepare("INSERT INTO ai_usage (member_id, channel, cost_usd) VALUES (?, 'web', 0.05), (?, 'wa', 0.01)").run(M.a.id, M.a.id);
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  env.cleanup();
});

const get = async (cookie) => {
  const res = await fetch(`${BASE}/api/stats`, { headers: { Cookie: cookie } });
  return { status: res.status, body: await res.json() };
};

test("TL and co-leader get the four sections; member, head and mentor get 403", async () => {
  for (const k of ["tl", "co"]) {
    const r = await get(await login(BASE, M[k].phone));
    assert.equal(r.status, 200, k);
    for (const s of ["members", "attendance", "regional", "usage"]) {
      assert.ok(r.body[s] && !r.body[s].error, `${k}: section ${s} computed (${r.body[s] && r.body[s].error})`);
    }
    for (const s of ["inventory", "notebook", "portfolio", "outreach", "posts", "budget"]) assert.ok(!r.body.regional[s].error, `regional.${s}`);
  }
  for (const k of ["a", "head", "mentor"]) {
    assert.equal((await get(await login(BASE, M[k].phone))).status, 403, k);
  }
});

test("members section: temporary-password and never-logged-in counts, worst first", async () => {
  const m = stats.overview(db.prepare("SELECT * FROM members WHERE id = ?").get(M.tl.id)).members;
  const activeCount = db.prepare("SELECT COUNT(*) AS c FROM members WHERE status = 'activ'").get().c;
  const tempCount = db.prepare("SELECT COUNT(*) AS c FROM members WHERE status = 'activ' AND must_change_password = 1").get().c;
  assert.equal(m.totals.active, activeCount);
  assert.equal(m.totals.temp_password, tempCount);
  assert.equal(m.totals.changed_password, activeCount - tempCount);
  assert.ok(!m.members.some((r) => r.id === M.paused.id), "paused members are not listed");
  const row = (id) => m.members.find((r) => r.id === id);
  assert.equal(row(M.b.id).temp_password, true);
  assert.equal(row(M.a.id).temp_password, false);
  assert.equal(row(M.c.id).never_logged_in, true);
  assert.equal(m.members[0].never_logged_in, true, "never logged in comes first");
  // Non-Tehnic role: only for eligible members (non-tehnic / ambele members), the choice shown when made.
  assert.equal(row(M.a.id).nontech_eligible, true);
  assert.ok(row(M.a.id).nontech_choice);
  assert.equal(row(M.c.id).nontech_choice, null);
  assert.equal(row(M.b.id).nontech_eligible, false);
});

test("usage section counts AI messages and cost", () => {
  const u = stats.overview(db.prepare("SELECT * FROM members WHERE id = ?").get(M.co.id)).usage;
  assert.equal(u.totals.messages, 2);
  assert.equal(u.totals.cost_usd, 0.06);
  assert.equal(u.days.length, 14);
  assert.equal(u.days.reduce((n, d) => n + d.messages, 0), 2);
  assert.equal(u.top_members[0].id, M.a.id);
  assert.equal(u.top_members[0].web, 1);
  assert.equal(u.top_members[0].whatsapp, 1);
});
