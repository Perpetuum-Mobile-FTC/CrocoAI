// Calendar de postări (docs/design-program-lucru.md §2): seed, who edits (Media = Non-Tehnic, responsible members,
// platform owner, managers), status → published_at, metrics, platform owners, overview, reminders, examples.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("postari");
const { server } = require("../server");
const db = require("../src/db");
const posts = require("../src/services/social-posts");
const { can } = require("../src/domain/policy");

let BASE, M;
const cookies = {};
async function call(who, method, path, body) {
  cookies[who] = cookies[who] || await login(BASE, M[who].phone);
  const res = await fetch(`${BASE}${path}`, { method, headers: { "Content-Type": "application/json", Cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}
const notifs = (k, like) => db.prepare("SELECT * FROM notifications WHERE member_id = ? AND type = 'posts' AND title LIKE ?").all(M[k].id, `%${like}%`);
const local = (ms) => { const l = require("../src/domain/time").utcToBucharest(ms); return `${l.date}T${l.time}`; }; // form value

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "ht", role: "head_tech", department: "tehnic" }, { key: "hn", role: "head_nontech", department: "non-tehnic" },
    { key: "media", role: "member", department: "non-tehnic" }, { key: "vol", role: "volunteer", department: "non-tehnic" },
    { key: "both", role: "member", department: "ambele" }, { key: "tech", role: "member", department: "tehnic" },
    { key: "mentor", role: "mentor", department: "non-tehnic" }, { key: "paused", role: "member", department: "non-tehnic", status: "pauza" },
  ]);
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

test("migration seeds example ideas tagged „exemplu”", async () => {
  const list = (await call("tech", "GET", "/api/posts")).body;
  const ex = list.filter((p) => p.is_example);
  assert.equal(ex.length, 4);
  assert.ok(ex.every((p) => p.status === "idee" && p.planned_at === null && p.tags.includes("exemplu")));
});

test("„Media” = active members/volunteers of Non-Tehnic (not „ambele”, everyone's default) + managers; others only view", async () => {
  const a = (k) => db.prepare("SELECT * FROM members WHERE id = ?").get(M[k].id);
  for (const [k, ok] of [["tl", true], ["ht", true], ["hn", true], ["media", true], ["vol", true], ["both", false], ["tech", false], ["mentor", false], ["paused", false]]) {
    assert.equal(can(a(k), "posts.edit"), ok, k);
  }
  assert.equal((await call("tech", "POST", "/api/posts", { title: "X", platform: "tiktok" })).status, 403);
  assert.equal((await call("paused", "GET", "/api/posts")).status, 403);
  const meta = (await call("tech", "GET", "/api/posts/meta")).body;
  assert.equal(meta.can_edit, false);
  assert.equal(Object.keys(meta.platforms).length, 6);
});

test("create / edit: validation, responsible members can edit their post, status publicat stamps published_at", async () => {
  assert.equal((await call("media", "POST", "/api/posts", { platform: "tiktok" })).status, 400);
  assert.equal((await call("media", "POST", "/api/posts", { title: "X", platform: "myspace" })).status, 400);
  assert.equal((await call("media", "POST", "/api/posts", { title: "X", platform: "tiktok", planned_at: "mâine" })).status, 400);
  assert.equal((await call("media", "POST", "/api/posts", { title: "X", platform: "tiktok", owner_ids: [M.paused.id] })).status, 400);
  const c = await call("media", "POST", "/api/posts", { title: "Robotul dansează", platform: "tiktok", format: "Trend", planned_at: "2030-03-10T18:00",
    hook: "Hook", script: "Text", owner_ids: [M.tech.id, M.media.id], tags: "Robot, robot" });
  assert.equal(c.status, 200);
  const p = c.body;
  assert.equal(p.planned_at, "2030-03-10T16:00:00.000Z", "Europe/Bucharest wall clock -> UTC");
  assert.deepEqual(p.tags, ["robot"]);
  assert.deepEqual(p.owner_ids.sort(), [M.tech.id, M.media.id].sort());
  assert.equal(notifs("tech", "responsabil de o postare").length, 1, "new responsible member notified");
  assert.equal(notifs("media", "responsabil de o postare").length, 0, "not the author");

  // a tehnic member edits a post they are responsible for, not others
  const upd = await call("tech", "PATCH", `/api/posts/${p.id}`, { status: "filmat" });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.status, "filmat");
  const other = (await call("media", "POST", "/api/posts", { title: "Alta", platform: "facebook" })).body;
  assert.equal((await call("tech", "PATCH", `/api/posts/${other.id}`, { status: "script" })).status, 403);
  assert.equal(other.can_edit, true);
  assert.equal((await call("tech", "GET", `/api/posts/${other.id}`)).body.can_edit, false);

  // publish: published_at set; link must be http(s); back to editat clears it
  assert.equal((await call("media", "PATCH", `/api/posts/${p.id}`, { status: "publicat", link: "javascript:alert(1)" })).status, 400);
  const pub = await call("media", "PATCH", `/api/posts/${p.id}`, { status: "publicat", link: "https://tiktok.com/@echipa/1" });
  assert.ok(pub.body.published_at);
  const back = await call("media", "PATCH", `/api/posts/${p.id}`, { status: "editat" });
  assert.equal(back.body.published_at, null);
});

test("metrics: only after publishing, whole numbers, 48h / 7d", async () => {
  const p = (await call("vol", "POST", "/api/posts", { title: "Carusel", platform: "ig_post" })).body;
  assert.equal((await call("vol", "PUT", `/api/posts/${p.id}/metrics/48h`, { views: 10 })).status, 400);
  await call("vol", "PATCH", `/api/posts/${p.id}`, { status: "publicat" });
  assert.equal((await call("vol", "PUT", `/api/posts/${p.id}/metrics/24h`, { views: 10 })).status, 400);
  assert.equal((await call("vol", "PUT", `/api/posts/${p.id}/metrics/48h`, { views: -1 })).status, 400);
  assert.equal((await call("tech", "PUT", `/api/posts/${p.id}/metrics/48h`, { views: 1 })).status, 403);
  const r = await call("vol", "PUT", `/api/posts/${p.id}/metrics/48h`, { views: "1200", likes: 80, shares: "", follows: 3 });
  assert.deepEqual(r.body.metrics["48h"], { views: 1200, likes: 80, shares: null, saves: null, comments: null, follows: 3 });
  assert.equal(r.body.metrics["7d"], null);
  // metrics_due once the time has come and nothing is entered
  db.prepare("UPDATE social_posts SET published_at = ? WHERE id = ?").run(new Date(Date.now() - 8 * 86400000).toISOString(), p.id);
  assert.deepEqual((await call("vol", "GET", `/api/posts/${p.id}`)).body.metrics_due, ["7d"]);
});

test("platform owners: TL / co-leader / head of Non-Tehnic name them; the owner edits their platform's posts and sees what is due", async () => {
  assert.equal((await call("ht", "PUT", "/api/posts/owners/tiktok", { member_id: M.tech.id })).status, 403);
  assert.equal((await call("media", "PUT", "/api/posts/owners/tiktok", { member_id: M.tech.id })).status, 403);
  assert.equal((await call("hn", "PUT", "/api/posts/owners/nope", { member_id: M.tech.id })).status, 400);
  assert.equal((await call("hn", "PUT", "/api/posts/owners/tiktok", { member_id: M.paused.id })).status, 400);
  const r = await call("hn", "PUT", "/api/posts/owners/ig_reels", { member_id: M.tech.id });
  assert.equal(r.status, 200);
  assert.equal(r.body.platforms.find((x) => x.platform === "ig_reels").owner.id, M.tech.id);
  assert.equal(notifs("tech", "platforma Instagram Reels").length, 1);

  const soon = (await call("media", "POST", "/api/posts", { title: "Reel curând", platform: "ig_reels", planned_at: local(Date.now() + 2 * 86400000) })).body;
  await call("media", "POST", "/api/posts", { title: "Reel departe", platform: "ig_reels", planned_at: local(Date.now() + 30 * 86400000) });
  assert.equal((await call("tech", "PATCH", `/api/posts/${soon.id}`, { status: "script" })).status, 200, "platform owner edits");
  const ov = (await call("tech", "GET", "/api/posts/overview")).body;
  assert.deepEqual(ov.platforms.map((x) => x.platform), ["ig_reels"]);
  assert.ok(ov.due.some((x) => x.id === soon.id));
  assert.ok(!ov.due.some((x) => x.title === "Reel departe"));
  // unassign
  assert.equal((await call("tl", "PUT", "/api/posts/owners/ig_reels", { member_id: null })).body.platforms.find((x) => x.platform === "ig_reels").owner, null);
});

test("reminders: once, before the planned time, to responsible members + platform owner; in-app only; moving re-arms", async () => {
  await call("hn", "PUT", "/api/posts/owners/yt_shorts", { member_id: M.vol.id });
  const p = (await call("media", "POST", "/api/posts", { title: "Short de test", platform: "yt_shorts", planned_at: local(Date.now() + 5 * 3600000), owner_ids: [M.both.id] })).body;
  const wa = env.waSent.length;
  posts.runReminders(new Date());
  posts.runReminders(new Date());
  assert.equal(notifs("both", "Postare planificată: Short de test").length, 1);
  assert.equal(notifs("vol", "Postare planificată: Short de test").length, 1);
  assert.equal(notifs("media", "Postare planificată: Short de test").length, 0);
  assert.equal(env.waSent.length, wa, "no WhatsApp");
  await call("media", "PATCH", `/api/posts/${p.id}`, { planned_at: local(Date.now() + 6 * 3600000) });
  posts.runReminders(new Date());
  assert.equal(notifs("both", "Postare planificată: Short de test").length, 2);
  // a post far away / already published is not reminded
  const far = (await call("media", "POST", "/api/posts", { title: "Departe", platform: "yt_shorts", planned_at: local(Date.now() + 3 * 86400000), owner_ids: [M.both.id] })).body;
  posts.runReminders(new Date());
  assert.equal(notifs("both", "Postare planificată: Departe").length, 0);
  assert.equal(db.prepare("SELECT reminded FROM social_posts WHERE id = ?").get(far.id).reminded, 0);

  // metrics: 48h after publishing -> one reminder; 7d later -> one more (if still empty)
  await call("media", "PATCH", `/api/posts/${p.id}`, { status: "publicat" });
  const pubMs = Date.now();
  posts.runReminders(new Date(pubMs + 49 * 3600000));
  posts.runReminders(new Date(pubMs + 50 * 3600000));
  assert.equal(notifs("both", "metricile la 48h").length, 1);
  await call("both", "PUT", `/api/posts/${p.id}/metrics/7d`, { views: 5 });
  posts.runReminders(new Date(pubMs + 8 * 86400000));
  assert.equal(notifs("both", "metricile la 7d").length, 0, "already entered");
});

test("filters and examples cleanup", async () => {
  const inRange = (await call("tech", "GET", "/api/posts?from=2030-03-10&to=2030-03-10")).body;
  assert.deepEqual(inRange.map((p) => p.title), ["Robotul dansează"]);
  assert.ok((await call("tech", "GET", "/api/posts?platform=facebook")).body.every((p) => p.platform === "facebook"));
  assert.ok((await call("both", "GET", "/api/posts?mine=1")).body.every((p) => p.owner_ids.includes(M.both.id)));
  assert.equal((await call("tech", "DELETE", "/api/posts/examples")).status, 403);
  assert.equal((await call("media", "DELETE", "/api/posts/examples")).body.deleted, 4);
  assert.equal((await call("media", "GET", "/api/posts")).body.filter((p) => p.is_example).length, 0);
  const p = (await call("media", "POST", "/api/posts", { title: "De șters", platform: "ig_story" })).body;
  assert.equal((await call("tech", "DELETE", `/api/posts/${p.id}`)).status, 403);
  assert.equal((await call("media", "DELETE", `/api/posts/${p.id}`)).status, 200);
  assert.equal((await call("media", "GET", `/api/posts/${p.id}`)).status, 404);
});
