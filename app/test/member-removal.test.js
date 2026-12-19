// Removing a member from the team (services/member-removal.js, policy members.remove) and the alert when someone
// leaves a tracked WhatsApp group by themselves.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("member_removal");
const { server } = require("../server");
const db = require("../src/db");
const removal = require("../src/services/member-removal");

let BASE, M;
const cookies = {};
async function call(who, method, path, body, headers = {}) {
  if (who) cookies[who] = cookies[who] || await login(BASE, M[who].phone);
  const res = await fetch(`${BASE}${path}`, { method, headers: { "Content-Type": "application/json", ...(who ? { Cookie: cookies[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "cl", role: "co_leader" }, { key: "mentor", role: "mentor" },
    { key: "ht", role: "head_tech", department: "tehnic" }, { key: "m1", role: "member", department: "tehnic" },
    { key: "m2", role: "member", department: "non-tehnic" }, { key: "m3", role: "volunteer", department: "non-tehnic" },
    { key: "mentor2", role: "mentor" },
  ]);
  db.prepare("INSERT INTO wa_groups (group_id, name, tracked) VALUES ('g1@g.us', 'General', 1), ('g2@g.us', 'Media', 1), ('g3@g.us', 'Altul', 0)").run();
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

test("a mentor removes a member: status iesit, out of CrocoAI groups, out of every tracked WhatsApp group", async () => {
  const teamId = db.prepare("INSERT INTO teams (name, department) VALUES ('Echipa X', 'tehnic')").run().lastInsertRowid;
  db.prepare("INSERT INTO team_members (team_id, member_id, role) VALUES (?, ?, 'member')").run(teamId, M.m1.id);
  const profile = await call("mentor", "GET", `/api/members/${M.m1.id}`);
  assert.equal(profile.body.can_remove ?? profile.body.member?.can_remove, true);

  const r = await call("mentor", "POST", `/api/members/${M.m1.id}/remove`, { reason: "a plecat" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.member.status, "iesit");
  assert.equal(r.body.groups_removed, 1);
  assert.deepEqual(r.body.whatsapp.map((w) => w.group).sort(), ["General", "Media"]);
  assert.ok(r.body.whatsapp.every((w) => w.ok));
  assert.equal(db.prepare("SELECT reason FROM member_status_history WHERE member_id = ? ORDER BY id DESC").get(M.m1.id).reason, "a plecat");
  assert.equal((await call("mentor", "POST", `/api/members/${M.m1.id}/remove`, {})).status, 400); // already out
});

test("who may remove: not a head of department, not oneself, a leader account only by the TL", async () => {
  assert.equal((await call("ht", "POST", `/api/members/${M.m2.id}/remove`, {})).status, 403);
  assert.equal((await call("cl", "POST", `/api/members/${M.cl.id}/remove`, {})).status, 403);
  assert.equal((await call("mentor", "POST", `/api/members/${M.mentor2.id}/remove`, {})).status, 403);
  assert.equal((await call("cl", "POST", `/api/members/${M.m2.id}/remove`, {})).status, 200);
  assert.equal((await call("tl", "POST", `/api/members/${M.mentor2.id}/remove`, {})).status, 200);
});

test("leaving a tracked WhatsApp group alerts the people who may remove (in-app, never WhatsApp); nobody is removed", async () => {
  const sentBefore = env.waSent.length;
  const notif = () => db.prepare("SELECT COUNT(*) c FROM notifications WHERE type = 'member_left_group'").get().c;
  const event = (body, secret = "test-wa-secret") => call(null, "POST", "/wa/group-event", body, { "x-wa-secret": secret });

  assert.equal((await event({ groupId: "g1@g.us", type: "leave", phones: [M.m3.phone] }, "wrong")).status, 403);
  assert.equal((await event({ groupId: "g3@g.us", type: "leave", phones: [M.m3.phone] })).body.notified, 0); // not tracked
  assert.equal((await event({ groupId: "g1@g.us", type: "remove", phones: [M.m3.phone] })).body.notified, 0); // removed by an admin
  const r = await event({ groupId: "g1@g.us", type: "leave", phones: [`+${M.m3.phone}`] });
  assert.equal(r.status, 200);
  // every active TL / co-leader / mentor (incl. the bootstrap admin TL; mentor2 was removed above)
  const leaders = db.prepare("SELECT COUNT(*) c FROM members WHERE status = 'activ' AND role IN ('team_leader', 'co_leader', 'mentor')").get().c;
  assert.ok(leaders >= 3);
  assert.equal(r.body.notified, leaders);
  assert.equal(notif(), leaders);
  assert.equal(db.prepare("SELECT status FROM members WHERE id = ?").get(M.m3.id).status, "activ");
  await new Promise((res) => setTimeout(res, 50));
  assert.equal(env.waSent.length, sentBefore);
  assert.equal(removal.onGroupLeave({ groupId: "g1@g.us", type: "leave", phones: ["40799999999"] }), 0); // not a member
});
