const { test, before, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("devices");
const { server } = require("../server");
const db = require("../src/db");
const assignments = require("../src/services/assignments");
const devices = require("../src/services/devices");

let M, BASE, C;
before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "ht", role: "head_tech", department: "tehnic" },
    { key: "a", role: "member", department: "tehnic" },
    { key: "b", role: "member", department: "tehnic" },
    { key: "c", role: "member", department: "tehnic" },
    { key: "out", role: "member", department: "tehnic" },
  ]);
  C = { a: await login(BASE, M.a.phone), b: await login(BASE, M.b.phone), out: await login(BASE, M.out.phone) };
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

const req = (cookie, method, url, body, headers = {}) => fetch(`${BASE}${url}`, {
  method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...headers },
  body: body ? JSON.stringify(body) : undefined,
});
const IOS_TOKEN = "ab".repeat(32);
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

test("iOS: same token registered by two members -> one row, owned by the second", async () => {
  const r1 = await req(C.a, "POST", "/api/devices", { platform: "ios", token: IOS_TOKEN, app_version: "1.0.0", push_enabled: true });
  assert.equal(r1.status, 200, await r1.clone().text());
  const r2 = await req(C.b, "POST", "/api/devices", { platform: "ios", token: IOS_TOKEN, app_version: "1.0.1", push_enabled: true });
  assert.equal(r2.status, 200);
  const rows = db.prepare("SELECT * FROM devices WHERE token = ?").all(IOS_TOKEN);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].member_id, M.b.id);
  assert.equal(rows[0].app_version, "1.0.1");
  assert.equal((await r2.json()).platform, "ios");
});

test("iOS: missing or non-hex token -> 400", async () => {
  assert.equal((await req(C.a, "POST", "/api/devices", { platform: "ios" })).status, 400);
  assert.equal((await req(C.a, "POST", "/api/devices", { platform: "ios", token: "not-hex!" })).status, 400);
  assert.equal((await req(C.a, "POST", "/api/devices", { platform: "ios", token: "a".repeat(201) })).status, 400);
  assert.equal((await req(C.a, "POST", "/api/devices", { platform: "web" })).status, 400);
});

test("Android: register returns topic + secret, DB stores only the secret's hash; heartbeat 204 / 404", async () => {
  const res = await req(C.a, "POST", "/api/devices", { platform: "android", token: "ignored", app_version: "1.0.0", push_enabled: true });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.match(body.topic, /^cro_[A-Za-z0-9_-]{32,}$/);
  assert.equal(body.topic.length, 36);
  assert.ok(body.secret && body.secret.length >= 32);
  const row = db.prepare("SELECT * FROM devices WHERE id = ?").get(body.id);
  assert.equal(row.token, body.topic);
  assert.equal(row.secret_hash, sha256(body.secret));
  assert.ok(!JSON.stringify(row).includes(body.secret));

  const old = "2020-01-01T00:00:00.000Z";
  db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(old, body.id);
  const hb = await req(null, "POST", "/api/devices/heartbeat", null, { "X-Device-Secret": body.secret });
  assert.equal(hb.status, 204);
  assert.notEqual(db.prepare("SELECT last_seen_at FROM devices WHERE id = ?").get(body.id).last_seen_at, old);
  assert.equal((await req(null, "POST", "/api/devices/heartbeat", null, { "X-Device-Secret": "wrong" })).status, 404);
  assert.equal((await req(null, "POST", "/api/devices/heartbeat")).status, 404);
});

test("touch refreshes last_seen_at only for iOS; Android freshness comes only from the heartbeat", async () => {
  const old = "2020-01-01T00:00:00.000Z";
  const reg = await (await req(C.a, "POST", "/api/devices", { platform: "android", push_enabled: true })).json();
  db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(old, reg.id);
  assert.equal((await req(C.a, "POST", `/api/devices/${reg.id}/touch`)).status, 200);
  assert.equal(db.prepare("SELECT last_seen_at FROM devices WHERE id = ?").get(reg.id).last_seen_at, old);
  const ios = await (await req(C.a, "POST", "/api/devices", { platform: "ios", token: "12".repeat(32) })).json();
  db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(old, ios.id);
  assert.equal((await req(C.a, "POST", `/api/devices/${ios.id}/touch`)).status, 200);
  assert.notEqual(db.prepare("SELECT last_seen_at FROM devices WHERE id = ?").get(ios.id).last_seen_at, old);
  for (const id of [reg.id, ios.id]) await req(C.a, "DELETE", `/api/devices/${id}`);
});

test("Android without a public ntfy URL is registered with push off (nothing could reach it)", async () => {
  const prev = process.env.NTFY_PUBLIC_URL;
  try {
    delete process.env.NTFY_PUBLIC_URL;
    const off = await (await req(C.a, "POST", "/api/devices", { platform: "android", push_enabled: true })).json();
    assert.equal(off.ntfy_url, null);
    assert.equal(db.prepare("SELECT push_enabled FROM devices WHERE id = ?").get(off.id).push_enabled, 0);
    process.env.NTFY_PUBLIC_URL = "https://push.example";
    const on = await (await req(C.a, "POST", "/api/devices", { platform: "android", push_enabled: true })).json();
    assert.equal(on.ntfy_url, "https://push.example");
    assert.equal(db.prepare("SELECT push_enabled FROM devices WHERE id = ?").get(on.id).push_enabled, 1);
    for (const id of [off.id, on.id]) await req(C.a, "DELETE", `/api/devices/${id}`);
  } finally { if (prev === undefined) delete process.env.NTFY_PUBLIC_URL; else process.env.NTFY_PUBLIC_URL = prev; }
});

test("member A cannot PATCH/DELETE/touch member B's device (403); owner can", async () => {
  const id = db.prepare("SELECT id FROM devices WHERE token = ?").get(IOS_TOKEN).id; // owned by b
  assert.equal((await req(C.a, "PATCH", `/api/devices/${id}`, { push_enabled: false })).status, 403);
  assert.equal((await req(C.a, "DELETE", `/api/devices/${id}`)).status, 403);
  assert.equal((await req(C.a, "POST", `/api/devices/${id}/touch`)).status, 403);
  const p = await req(C.b, "PATCH", `/api/devices/${id}`, { push_enabled: false, app_version: "1.1.0" });
  assert.equal(p.status, 200);
  const row = db.prepare("SELECT * FROM devices WHERE id = ?").get(id);
  assert.equal(row.push_enabled, 0);
  assert.equal(row.app_version, "1.1.0");
  assert.equal((await req(C.b, "POST", `/api/devices/${id}/touch`)).status, 200);
  assert.equal((await req(C.b, "DELETE", `/api/devices/${id}`)).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM devices WHERE id = ?").get(id).c, 0);
  assert.equal((await req(C.b, "DELETE", `/api/devices/${id}`)).status, 404);
});

test("logout deletes every device of the member", async () => {
  await req(C.out, "POST", "/api/devices", { platform: "ios", token: "cd".repeat(32) });
  await req(C.out, "POST", "/api/devices", { platform: "android" });
  assert.equal(devices.forMember(M.out.id).length, 2);
  const res = await req(C.out, "POST", "/api/auth/logout");
  assert.equal(res.status, 200);
  assert.equal(devices.forMember(M.out.id).length, 0);
});

test("sliding session: a 25-hour-old token gets a new cookie, a 1-hour-old one doesn't", async () => {
  const now = Math.floor(Date.now() / 1000);
  const cookieFor = (age) => `crocoai_token=${jwt.sign({ id: M.a.id, tv: 1, iat: now - age }, process.env.JWT_SECRET, { expiresIn: "30d" })}`;
  const tv = db.prepare("SELECT token_version FROM members WHERE id = ?").get(M.a.id).token_version;
  assert.equal(tv, 1);
  const old = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: cookieFor(25 * 3600) + "; crocoai_session=1" } });
  assert.equal(old.status, 200);
  assert.match(old.headers.get("set-cookie") || "", /crocoai_token=/);
  const fresh = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: cookieFor(3600) + "; crocoai_session=1" } });
  assert.equal(fresh.status, 200);
  assert.doesNotMatch(fresh.headers.get("set-cookie") || "", /crocoai_token=/);
});

test("badge = unread notifications + assignments to do / redo", async () => {
  assignments.create(M.ht, { title: "Badge", mode: "individual", target_type: "departament", target_dept: "tehnic", todos: ["x"] });
  db.prepare("UPDATE notifications SET read = 1 WHERE member_id = ?").run(M.c.id);
  const ins = db.prepare("INSERT INTO notifications (member_id, type, title) VALUES (?, 'test', 't')");
  ins.run(M.c.id); ins.run(M.c.id);
  assert.equal(devices.badgeCount(M.c.id), 3);
  assert.equal(devices.badgeCount(999999), 0);
  const C_c = await login(BASE, M.c.phone);
  const res = await req(C_c, "GET", "/api/devices/badge");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { count: 3 });
});

test("markDead removes the device", () => {
  const id = db.prepare("INSERT INTO devices (member_id, platform, token, last_seen_at) VALUES (?, 'ios', ?, ?)")
    .run(M.c.id, "ef".repeat(32), new Date().toISOString()).lastInsertRowid;
  devices.markDead(id);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM devices WHERE id = ?").get(id).c, 0);
});
