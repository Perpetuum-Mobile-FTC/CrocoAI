// Roluri Non-Tehnic (docs/design-roluri-nontehnic.md): catalog, choosing, lock, head matrix, coordinators,
// area leads (+ tasks for their team), „Aplică în grupuri”, the reminder (never WhatsApp), Acasă card, profile.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("nontech_roles");
const { server } = require("../server");
const db = require("../src/db");
const catalog = require("../src/domain/nontech-roles");
const { can, isAreaLead } = require("../src/domain/policy");
const roles = require("../src/services/nontech-roles");

let BASE, M;
const cookies = {};
async function call(who, method, path, body) {
  cookies[who] = cookies[who] || await login(BASE, M[who].phone);
  const res = await fetch(`${BASE}${path}`, { method, headers: { "Content-Type": "application/json", Cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}
const pick = (who, primary_role, secondary_role) => call(who, "PUT", "/api/nontech-roles/me", { team: catalog.role(primary_role).team_key, primary_role, secondary_role });
const set = (who, to, primary_role, secondary_role) => call(who, "PUT", `/api/nontech-roles/member/${M[to].id}`, { team: catalog.role(primary_role).team_key, primary_role, secondary_role });

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "ht", role: "head_tech", department: "tehnic" },
    { key: "hn", role: "head_nontech", department: "non-tehnic" }, { key: "mentor", role: "mentor" },
    { key: "a", role: "member", department: "non-tehnic" }, { key: "b", role: "volunteer", department: "non-tehnic" },
    { key: "c", role: "member", department: "ambele" }, { key: "d", role: "member", department: "non-tehnic" },
    { key: "t1", role: "member", department: "tehnic" }, { key: "paused", role: "member", department: "non-tehnic", status: "pauza" },
  ]);
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

test("catalog: 4 teams, unique keys, areas in existing teams, choice rules", () => {
  assert.deepEqual(catalog.TEAMS.map((t) => t.key), ["parteneriate", "media", "documentare", "outreach"]);
  const keys = catalog.TEAMS.flatMap((t) => t.roles.map((r) => r.key));
  assert.equal(keys.length, 14);
  assert.equal(new Set(keys).size, keys.length);
  for (const r of catalog.TEAMS.flatMap((t) => t.roles)) assert.ok(r.does && r.deliverable && r.awards.length, r.key);
  for (const a of catalog.AREAS) assert.ok(catalog.team(a.team), a.key);
  assert.deepEqual(catalog.areasOf("media").map((a) => a.label), ["Responsabil TikTok", "Responsabil Instagram", "Responsabil Facebook/YouTube"]);
  assert.deepEqual(catalog.areasOf("documentare").map((a) => a.key), ["caiete_tehnice", "portofoliu"]);
  assert.ok(catalog.validateChoice({ team: "media", primary_role: "social_media" }).team_key);
  assert.ok(catalog.validateChoice({ team: "media", primary_role: "social_media", secondary_role: "prospectare" }).secondary_role, "secondary from any team");
  assert.ok(catalog.validateChoice({ team: "media", primary_role: "prospectare" }).error, "primary from another team");
  assert.ok(catalog.validateChoice({ team: "media", primary_role: "social_media", secondary_role: "social_media" }).error);
  assert.ok(catalog.validateChoice({ team: "x", primary_role: "social_media" }).error);
});

test("members pick their own role; only eligible Non-Tehnic members; validation", async () => {
  assert.equal((await pick("a", "social_media", "pregatire_interviu")).status, 200);
  assert.equal((await pick("c", "foto_video")).status, 200, "„ambele” is eligible");
  assert.equal((await pick("t1", "social_media")).status, 403, "tehnic member");
  assert.equal((await pick("hn", "social_media")).status, 403, "the head coordinates, does not pick");
  assert.equal((await pick("a", "social_media", "social_media")).status, 400);
  assert.equal((await call("a", "PUT", "/api/nontech-roles/me", { team: "media", primary_role: "prospectare" })).status, 400);
  const o = (await call("a", "GET", "/api/nontech-roles")).body;
  assert.equal(o.me.can_choose, true);
  assert.equal(o.me.choice.team_label, "Media & Brand");
  assert.equal(o.me.choice.primary.label, "Social media");
  assert.equal(o.me.choice.secondary.team_key, "documentare");
  assert.equal(o.teams.length, 4);
  const t1 = (await call("t1", "GET", "/api/nontech-roles")).body;
  assert.equal(t1.me.eligible, false);
  assert.equal(t1.roster.find((t) => t.key === "media").members.length, 2, "everyone sees who is where");
});

test("head matrix: who chose, who did not, empty roles; only head_nontech / TL / co-leader", async () => {
  for (const [who, status] of [["hn", 200], ["tl", 200], ["ht", 403], ["mentor", 403], ["a", 403]]) {
    assert.equal((await call(who, "GET", "/api/nontech-roles/board")).status, status, who);
  }
  const b = (await call("hn", "GET", "/api/nontech-roles/board")).body;
  assert.deepEqual(b.counts, { eligible: 4, chosen: 2, without_choice: 2 }, "paused and tehnic members are not counted");
  assert.deepEqual(b.without_choice.map((m) => m.id).sort(), [M.b.id, M.d.id].sort());
  assert.ok(b.empty_roles.some((r) => r.key === "prospectare"));
  assert.ok(!b.empty_roles.some((r) => r.key === "social_media"));
  const media = b.teams.find((t) => t.key === "media");
  assert.deepEqual(media.roles.find((r) => r.key === "social_media").primary.map((m) => m.id), [M.a.id]);
});

test("lock: members cannot change, the head still assigns; only managers lock", async () => {
  assert.equal((await call("a", "POST", "/api/nontech-roles/lock", { locked: true })).status, 403);
  assert.equal((await call("hn", "POST", "/api/nontech-roles/lock", { locked: "da" })).status, 400);
  assert.equal((await call("hn", "POST", "/api/nontech-roles/lock", { locked: true })).status, 200);
  const r = await pick("a", "design_grafic");
  assert.equal(r.status, 403);
  assert.match(r.body.error, /închisă/);
  assert.equal((await call("a", "GET", "/api/nontech-roles")).body.me.can_choose, false);
  assert.equal((await set("hn", "b", "editor_portofoliu")).status, 200);
  assert.equal((await set("hn", "t1", "editor_portofoliu")).status, 400, "not a Non-Tehnic member");
  assert.equal((await set("ht", "d", "editor_portofoliu")).status, 403);
  const b = (await call("b", "GET", "/api/nontech-roles")).body.me.choice;
  assert.equal(b.chosen_by_self, false);
  assert.equal(b.chosen_by_name, M.hn.full_name);
  assert.equal((await call("tl", "POST", "/api/nontech-roles/lock", { locked: false })).status, 200);
  assert.equal((await pick("a", "social_media", "pregatire_interviu")).status, 200);
});

test("coordinator and area leads: must be in the team, dropped when they move", async () => {
  assert.equal((await call("hn", "PUT", "/api/nontech-roles/coordinator", { team: "documentare", member_id: M.a.id })).status, 400);
  assert.equal((await call("hn", "PUT", "/api/nontech-roles/coordinator", { team: "media", member_id: M.a.id })).status, 200);
  assert.equal((await call("hn", "PUT", "/api/nontech-roles/area-lead", { area: "portofoliu", member_id: M.c.id })).status, 400);
  assert.equal((await call("hn", "PUT", "/api/nontech-roles/area-lead", { area: "tiktok", member_id: M.c.id })).status, 200);
  assert.equal((await call("a", "PUT", "/api/nontech-roles/area-lead", { area: "tiktok", member_id: M.a.id })).status, 403);
  assert.equal((await call("hn", "PUT", "/api/nontech-roles/area-lead", { area: "nu-exista", member_id: M.c.id })).status, 400);

  const c = db.prepare("SELECT * FROM members WHERE id = ?").get(M.c.id);
  assert.equal(isAreaLead(c, "tiktok"), false, "a raw member row has no area_leads");
  const lead = roles.withAreaLeads(c);
  assert.deepEqual(lead.area_leads, ["tiktok"]);
  assert.equal(isAreaLead(lead, "tiktok"), true);
  assert.equal(isAreaLead(lead), true);
  assert.equal(isAreaLead(lead, "instagram"), false);
  assert.equal(can(lead, "nontech_roles.lead_area", { area: "tiktok" }), true);
  assert.equal(isAreaLead({ ...lead, status: "pauza" }, "tiktok"), false);

  const roster = (await call("t1", "GET", "/api/nontech-roles/roster?team=media")).body.teams[0];
  assert.equal(roster.coordinator.id, M.a.id);
  assert.equal(roster.areas.find((x) => x.key === "tiktok").lead.id, M.c.id);
  const board = (await call("hn", "GET", "/api/nontech-roles/board")).body.teams.find((t) => t.key === "media");
  assert.equal(board.coordinator_id, M.a.id);
  assert.equal(board.areas.find((x) => x.key === "tiktok").lead_id, M.c.id);

  // c moves to Outreach: no longer TikTok lead; back to Media: still not (a new appointment is needed).
  assert.equal((await pick("c", "coord_outreach")).status, 200);
  assert.deepEqual(roles.withAreaLeads(c).area_leads, []);
  assert.equal((await pick("c", "foto_video")).status, 200);
  assert.deepEqual(roles.withAreaLeads(c).area_leads, []);
  assert.equal((await call("hn", "PUT", "/api/nontech-roles/area-lead", { area: "tiktok", member_id: M.c.id })).status, 200);
});

test("coordinators and area leads give tasks to their team's members (existing tasks service), not to others", async () => {
  await pick("d", "design_grafic");
  const task = (who, to) => call(who, "POST", "/api/tasks", { title: "Postare TikTok", assigned_member_id: M[to].id });
  assert.equal((await task("c", "d")).status, 200, "TikTok lead -> Media member");
  assert.equal((await task("a", "d")).status, 200, "Media coordinator -> Media member");
  assert.equal((await task("c", "b")).status, 403, "b is in Documentare");
  assert.equal((await task("d", "c")).status, 403, "a plain member");
  assert.equal((await task("hn", "d")).status, 200, "managers as before");
  const lead = (await call("c", "GET", "/api/nontech-roles")).body.me.leads;
  assert.equal(lead.team_key, "media");
  assert.deepEqual(lead.areas, ["Responsabil TikTok"]);
  assert.deepEqual(lead.members.map((m) => m.id).sort(), [M.a.id, M.d.id].sort());
  assert.equal((await call("d", "GET", "/api/nontech-roles")).body.me.leads, null);
});

test("„Aplică în grupuri”: one Non-Tehnic group per team, coordinator + area leads ★, idempotent", async () => {
  const groupsCount = () => db.prepare("SELECT COUNT(*) n FROM teams").get().n;
  const before = groupsCount();
  assert.equal((await call("a", "POST", "/api/nontech-roles/apply-groups")).status, 403);
  const r1 = (await call("hn", "POST", "/api/nontech-roles/apply-groups")).body;
  assert.equal(r1.length, 4);
  assert.ok(r1.every((g) => g.created));
  assert.equal(groupsCount(), before + 4);
  const media = r1.find((g) => g.team_key === "media");
  const members = db.prepare("SELECT member_id, role FROM team_members WHERE team_id = ? ORDER BY member_id").all(media.group_id);
  assert.deepEqual(members, [{ member_id: M.a.id, role: "leader" }, { member_id: M.c.id, role: "leader" }, { member_id: M.d.id, role: "member" }]);
  assert.equal(db.prepare("SELECT department FROM teams WHERE id = ?").get(media.group_id).department, "non-tehnic");

  // The TikTok lead can now give teme to the team's group (existing assignments rule: group leader).
  const targets = (await call("c", "GET", "/api/assignments/targets")).body;
  assert.ok(targets.groups.some((g) => g.id === media.group_id));

  // Again, after d moves to Documentare: same groups, no duplicates, d moved.
  await pick("d", "redactor_tehnic");
  const r2 = (await call("tl", "POST", "/api/nontech-roles/apply-groups")).body;
  assert.equal(groupsCount(), before + 4);
  assert.ok(r2.every((g) => !g.created));
  assert.deepEqual(r2.map((g) => g.group_id), r1.map((g) => g.group_id));
  const doc = r2.find((g) => g.team_key === "documentare");
  assert.ok(db.prepare("SELECT 1 FROM team_members WHERE team_id = ? AND member_id = ?").get(doc.group_id, M.d.id));
  assert.equal(db.prepare("SELECT 1 FROM team_members WHERE team_id = ? AND member_id = ?").get(media.group_id, M.d.id), undefined);

  // A deleted group is recreated.
  db.prepare("DELETE FROM teams WHERE id = ?").run(media.group_id);
  const r3 = (await call("hn", "POST", "/api/nontech-roles/apply-groups")).body;
  assert.equal(r3.find((g) => g.team_key === "media").created, true);
  assert.equal(groupsCount(), before + 4);
});

test("reminder: platform notification + optional announcement, never WhatsApp; refused while locked", async () => {
  db.prepare("DELETE FROM nontech_choices WHERE member_id = ?").run(M.b.id);
  const sentBefore = env.waSent.length;
  const queued = () => db.prepare("SELECT COUNT(*) n FROM wa_queue").get().n;
  const queueBefore = queued();
  assert.equal((await call("a", "POST", "/api/nontech-roles/notify", {})).status, 403);
  const r = (await call("hn", "POST", "/api/nontech-roles/notify", { announce: true })).body;
  assert.equal(r.notified, 1);
  assert.ok(r.announcement_id);
  const n = db.prepare("SELECT * FROM notifications WHERE member_id = ? AND type = 'nontech_role'").all(M.b.id);
  assert.equal(n.length, 1);
  assert.equal(n[0].title, "Alege-ți rolul în Non-Tehnic");
  assert.equal(n[0].link, "/echipa?tab=rolul-meu");
  assert.equal(db.prepare("SELECT 1 FROM notifications WHERE member_id = ? AND type = 'nontech_role'").get(M.a.id), undefined, "a already chose");
  assert.equal(db.prepare("SELECT audience FROM announcements WHERE id = ?").get(r.announcement_id).audience, "non-tehnic");
  await new Promise((res) => setTimeout(res, 50));
  assert.equal(env.waSent.length, sentBefore, "no WhatsApp message at all");
  assert.equal(queued(), queueBefore, "nothing queued for WhatsApp");
  assert.ok((await call("hn", "GET", "/api/nontech-roles/board")).body.notified_at);

  await call("hn", "POST", "/api/nontech-roles/lock", { locked: true });
  assert.equal((await call("hn", "POST", "/api/nontech-roles/notify", {})).status, 400);
  await call("hn", "POST", "/api/nontech-roles/lock", { locked: false });
});

test("Acasă card while not chosen and open; role on the profile; clearing a choice", async () => {
  assert.deepEqual((await call("b", "GET", "/api/home")).body.nontech_role, { title: "Alege-ți rolul în Non-Tehnic", link: "/echipa?tab=rolul-meu" });
  assert.equal((await call("a", "GET", "/api/home")).body.nontech_role, null, "already chose");
  assert.equal((await call("t1", "GET", "/api/home")).body.nontech_role, null, "not Non-Tehnic");
  await call("hn", "POST", "/api/nontech-roles/lock", { locked: true });
  assert.equal((await call("b", "GET", "/api/home")).body.nontech_role, null, "locked round");
  await call("hn", "POST", "/api/nontech-roles/lock", { locked: false });

  const p = (await call("t1", "GET", `/api/members/${M.a.id}`)).body.nontech_role;
  assert.equal(p.team_label, "Media & Brand");
  assert.equal(p.is_coordinator, true);
  assert.equal((await call("t1", "GET", `/api/members/${M.t1.id}`)).body.nontech_role, null);

  assert.equal((await call("hn", "DELETE", `/api/nontech-roles/member/${M.a.id}`)).status, 200);
  assert.equal((await call("a", "GET", "/api/nontech-roles")).body.me.choice, null);
  assert.equal((await call("hn", "GET", "/api/nontech-roles/board")).body.teams.find((t) => t.key === "media").coordinator_id, null);
});

test("roster query: by team name or role name; unknown -> 404 with the team list", async () => {
  assert.equal((await call("t1", "GET", "/api/nontech-roles/roster?team=documentare")).body.teams[0].key, "documentare");
  assert.equal((await call("t1", "GET", "/api/nontech-roles/roster?team=social%20media")).body.teams[0].key, "media");
  const r = await call("t1", "GET", "/api/nontech-roles/roster?team=robotica");
  assert.equal(r.status, 404);
  assert.match(r.body.error, /Media & Brand/);
  assert.equal((await call("t1", "GET", "/api/nontech-roles/roster")).body.teams.length, 4);
});
