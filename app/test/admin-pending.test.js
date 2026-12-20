// GET /api/home/review: what waits for the actor's decision (Admin → „De aprobat”) - the same items as the Acasă card
// (home.review), so nobody is offered a decision they may not take; the role request inline actions use the existing routes.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");

const env = initEnv("admin_pending");
const { server } = require("../server");
const db = require("../src/db");

let M, BASE, C;
const get = async (cookie, url) => {
  const res = await fetch(`${BASE}${url}`, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, body: await res.json() };
};
before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" },
    { key: "head", role: "head_tech", department: "tehnic" },
    { key: "a", role: "member", department: "tehnic" },
    { key: "c", role: "member", department: "non-tehnic" },
  ]);
  C = { tl: await login(BASE, M.tl.phone), head: await login(BASE, M.head.phone), a: await login(BASE, M.a.phone) };
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

test("review: a member has nothing to decide, anonymous gets 401", async () => {
  const a = await get(C.a, "/api/home/review");
  assert.equal(a.status, 200);
  assert.deepEqual(a.body.items, []);
  assert.equal((await get(null, "/api/home/review")).status, 401);
});

test("review: the team leader sees the role request with its count, exactly the Acasă card items; a head does not", async () => {
  db.prepare("UPDATE members SET requested_role = 'co_leader' WHERE id = ?").run(M.c.id);
  const tl = (await get(C.tl, "/api/home/review")).body.items;
  assert.ok(tl.some((i) => i.key === "roluri" && i.count === 1 && i.link === "/admin?tab=cereri-rol"));
  assert.deepEqual(tl, (await get(C.tl, "/api/home")).body.review);
  assert.ok(!(await get(C.head, "/api/home/review")).body.items.some((i) => i.key === "roluri"), "role requests are for leaders only (members.manage)");
});

test("role requests: the inline Confirmă / Respinge use the existing routes - a head is refused", async () => {
  assert.equal((await get(C.head, "/api/admin/role-requests")).status, 403);
  const rows = (await get(C.tl, "/api/admin/role-requests")).body;
  assert.equal(rows.length, 1);
  const res = await fetch(`${BASE}/api/admin/role-requests/${rows[0].id}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: C.tl }, body: JSON.stringify({ approve: false }) });
  assert.equal(res.status, 200);
  assert.deepEqual((await get(C.tl, "/api/home/review")).body.items.filter((i) => i.key === "roluri"), []);
});
