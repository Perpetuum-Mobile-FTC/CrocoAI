// delivery.deliver (design-aplicatii-mobile.md "Push sau WhatsApp"): push to reachable devices, WhatsApp otherwise.
// Push transports are fakes (deliver deps) or a faked ntfy endpoint on global.fetch; APNs/ntfy are never reached.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers } = require("./_assign-env");
const env = initEnv("delivery");
const db = require("../src/db");
const { deliver } = require("../src/services/delivery");
const notifications = require("../src/services/notifications");
const assignmentNotify = require("../src/services/assignment-notify");
const registration = require("../src/services/registration");
const tasksSvc = require("../src/services/tasks");
const scheduler = require("../src/services/reminder-scheduler");
const announcements = require("../src/services/announcements");
const { PUSH_ANDROID_STALE_MS } = require("../src/domain/rules");

const PUSH_ENV = {
  APNS_KEY_PATH: "/nonexistent/key.p8", APNS_KEY_ID: "KEYID", APNS_TEAM_ID: "TEAMID", APNS_TOPIC: "tech.perpetuummobile.crocoai",
  NTFY_URL: "http://ntfy.test", NTFY_TOKEN: "tk_test",
};
const NOW = Date.now();
const ago = (ms) => new Date(NOW - ms).toISOString();
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
let M, seq = 0;

// ntfy faked at the fetch level (the real ntfy transport goes through global.fetch).
const ntfyCalls = [];
const fetchBefore = global.fetch;
global.fetch = async (url, opts) => {
  if (String(url).startsWith(PUSH_ENV.NTFY_URL)) { ntfyCalls.push(JSON.parse(opts.body)); return new Response("{}", { status: 200 }); }
  return fetchBefore(url, opts);
};

before(() => {
  Object.assign(process.env, PUSH_ENV);
  M = makeMembers(db, [
    { key: "a", role: "member" }, { key: "b", role: "member" }, { key: "c", role: "member" },
    { key: "unv", role: "member", unverified: true }, { key: "tl", role: "team_leader" }, { key: "mentor", role: "mentor" },
  ]);
});
after(() => { global.fetch = fetchBefore; for (const k of Object.keys(PUSH_ENV)) delete process.env[k]; db.close(); env.cleanup(); });
beforeEach(() => { db.prepare("DELETE FROM devices").run(); ntfyCalls.length = 0; });

function addDevice(memberId, platform, { seenAgo = 0, pushEnabled = 1, at = NOW } = {}) {
  seq++;
  const token = platform === "ios" ? seq.toString(16).padStart(64, "0") : `cro_test${seq}`;
  return db.prepare("INSERT INTO devices (member_id, platform, token, push_enabled, last_seen_at) VALUES (?, ?, ?, ?, ?)")
    .run(memberId, platform, token, pushEnabled, new Date(at - seenAgo).toISOString()).lastInsertRowid;
}

function fakes({ apns = 200, ntfy = 200 } = {}) {
  const calls = { apns: [], ntfy: [], queued: [], direct: [] };
  return {
    calls,
    deps: {
      now: () => NOW,
      transports: {
        apns: async (req) => { calls.apns.push(req); return { status: apns, reason: apns === 410 ? "Unregistered" : "" }; },
        ntfy: async (req) => { calls.ntfy.push(req); return { status: ntfy }; },
      },
      enqueue: (to, text) => calls.queued.push({ to, text }),
      sendWhatsApp: async (to, text) => { calls.direct.push({ to, text }); return true; },
    },
  };
}
const msg = (over = {}) => ({ type: "reminder", title: "Reminder", body: "Corp", link: "/teme", whatsappText: "Reminder: Corp", ...over });
const inAppCount = (memberId, type = "reminder") => db.prepare("SELECT COUNT(*) c FROM notifications WHERE member_id = ? AND type = ?").get(memberId, type).c;

test("stale android device falls back to WhatsApp", async () => {
  addDevice(M.a.id, "android", { seenAgo: PUSH_ANDROID_STALE_MS + 60 * 1000 }); // 3h01m
  const f = fakes();
  const r = await deliver(M.a.id, msg(), f.deps);
  assert.deepStrictEqual(r, { push: 0, whatsapp: true });
  assert.equal(f.calls.ntfy.length, 0);
  assert.deepStrictEqual(f.calls.queued, [{ to: M.a.phone, text: "Reminder: Corp" }]);
});

test("one dead device, one live", async () => {
  const ios = addDevice(M.b.id, "ios");
  const android = addDevice(M.b.id, "android", { seenAgo: 60 * 1000 });
  const f = fakes({ apns: 410, ntfy: 200 });
  const before = inAppCount(M.b.id);
  const r = await deliver(M.b.id, msg(), f.deps);
  assert.deepStrictEqual(r, { push: 1, whatsapp: false });
  assert.equal(db.prepare("SELECT 1 FROM devices WHERE id = ?").get(ios), undefined, "iOS row deleted");
  assert.ok(db.prepare("SELECT 1 FROM devices WHERE id = ?").get(android));
  assert.equal(f.calls.queued.length + f.calls.direct.length, 0);
  assert.equal(inAppCount(M.b.id), before + 1);
  // Lock screen: short title + link only, badge = unread (incl. this one).
  const sent = f.calls.ntfy[0].body;
  assert.equal(sent.title, "CrocoAI");
  assert.equal(sent.message, "Reminder");
  assert.ok(sent.tags.includes(`badge:${before + 1}`));
});

test("push disabled -> WhatsApp (direct when asked)", async () => {
  addDevice(M.c.id, "ios", { pushEnabled: 0 });
  const f = fakes();
  const r = await deliver(M.c.id, msg({ waVia: "direct" }), f.deps);
  assert.deepStrictEqual(r, { push: 0, whatsapp: true });
  assert.equal(f.calls.apns.length, 0);
  assert.deepStrictEqual(f.calls.direct, [{ to: M.c.phone, text: "Reminder: Corp" }]);
});

test("all pushes fail (not dead) -> WhatsApp, device kept", async () => {
  const id = addDevice(M.c.id, "android");
  const f = fakes({ ntfy: 503 });
  const r = await deliver(M.c.id, msg(), f.deps);
  assert.deepStrictEqual(r, { push: 0, whatsapp: true });
  assert.ok(db.prepare("SELECT 1 FROM devices WHERE id = ?").get(id));
});

test("inApp: false creates no notification; no whatsappText -> never WhatsApp", async () => {
  const f = fakes();
  const before = inAppCount(M.a.id);
  assert.deepStrictEqual(await deliver(M.a.id, msg({ inApp: false }), f.deps), { push: 0, whatsapp: true });
  assert.deepStrictEqual(await deliver(M.a.id, msg({ inApp: false, whatsappText: undefined }), f.deps), { push: 0, whatsapp: false });
  assert.equal(inAppCount(M.a.id), before);
  assert.equal(f.calls.queued.length, 1);
});

test("a member without verified phone and without devices -> in-app only, no throw", async () => {
  const f = fakes();
  const before = inAppCount(M.unv.id);
  const r = await deliver(M.unv.id, msg(), f.deps);
  assert.deepStrictEqual(r, { push: 0, whatsapp: false });
  assert.equal(inAppCount(M.unv.id), before + 1);
  assert.equal(f.calls.queued.length + f.calls.direct.length, 0);
  assert.deepStrictEqual(await deliver(999999, msg(), f.deps), { push: 0, whatsapp: false }); // unknown member
});

test("a transport that throws never reaches the caller", async () => {
  addDevice(M.a.id, "android");
  const f = fakes();
  f.deps.transports.ntfy = async () => { throw new Error("boom"); };
  const r = await deliver(M.a.id, msg(), f.deps);
  assert.deepStrictEqual(r, { push: 0, whatsapp: true });
});

test("crisis signal -> push AND WhatsApp for each recipient", async () => {
  addDevice(M.tl.id, "android");
  addDevice(M.mentor.id, "android");
  env.waSent.length = 0;
  notifications.notifyCrisisSignal(M.a);
  await wait();
  assert.equal(ntfyCalls.filter((c) => c.title === "CrocoAI" && c.message === "Semnal de siguranță AI").length, 2);
  for (const r of [M.tl, M.mentor]) {
    assert.ok(env.waSent.some((m) => m.to === r.phone && m.text.startsWith("⚠️ Semnal de siguranță AI:")), `WhatsApp to ${r.full_name}`);
    assert.equal(inAppCount(r.id, "ai_crisis"), 1);
  }
});

test("a converted caller (assignment-notify \"Temă nouă\") with a reachable device enqueues no WhatsApp", async () => {
  addDevice(M.a.id, "android");
  env.waSent.length = 0;
  assignmentNotify.newAssignment({ id: 4242, title: "Senzori", due_at: null }, [M.a.id, M.c.id]);
  await wait(80);
  assert.equal(ntfyCalls.filter((c) => c.message === "Temă nouă").length, 1);
  assert.ok(!env.waSent.some((m) => m.to === M.a.phone), "no WhatsApp for the member with the app");
  assert.ok(env.waSent.some((m) => m.to === M.c.phone && m.text.startsWith("📚 Temă nouă: Senzori")), "WhatsApp for the member without it");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM wa_queue WHERE to_addr = ?").get(M.a.phone).c, 0);
  assert.equal(inAppCount(M.a.id, "assignment"), 1);
});

test("task reminder with a reachable device: push, no WhatsApp, marked reminded once; without the app: WhatsApp", async () => {
  addDevice(M.b.id, "android");
  env.waSent.length = 0;
  const withApp = tasksSvc.create(M.tl, { title: "Push reminder", assigned_member_id: M.b.id, remind_at: "2030-01-10T10:00" });
  const noApp = tasksSvc.create(M.tl, { title: "WA reminder", assigned_member_id: M.c.id, remind_at: "2030-01-10T10:00" });
  await scheduler.tick(new Date("2030-01-10T09:00:00Z"));
  await scheduler.tick(new Date("2030-01-10T09:01:00Z"));
  await wait();
  assert.equal(tasksSvc.requireTask(withApp.id).reminded, 1);
  assert.equal(tasksSvc.requireTask(noApp.id).reminded, 1);
  assert.equal(ntfyCalls.filter((c) => c.message === "Reminder").length, 1);
  assert.ok(!env.waSent.some((m) => m.text === "Reminder: Push reminder"));
  assert.equal(env.waSent.filter((m) => m.to === M.c.phone && m.text === "Reminder: WA reminder").length, 1);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM notifications WHERE member_id = ? AND body = 'Push reminder'").get(M.b.id).c, 1);
});

test("announcement: in-app for every recipient, push to those with the app, never a WhatsApp DM", async () => {
  addDevice(M.a.id, "android");
  env.waSent.length = 0;
  await announcements.publish(M.tl, { title: "Anunț de test push", body: "Text", audience: "echipa" });
  await wait();
  assert.equal(ntfyCalls.filter((c) => c.message === "Anunț: Anunț de test push").length, 1);
  assert.equal(env.waSent.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM notifications WHERE member_id = ? AND title = 'Anunț: Anunț de test push'").get(M.a.id).c, 1);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM notifications WHERE member_id = ? AND title = 'Anunț: Anunț de test push'").get(M.tl.id).c, 0, "author excluded");
});

test("OTP send in registration still goes straight to the gateway", async () => {
  env.waSent.length = 0;
  const d = new Date(); d.setFullYear(d.getFullYear() - 18);
  const phone = "40741234567";
  await registration.start({
    role_choice: "membru", full_name: "Ana Popescu", phone, username: "deliv.otp", password: "parola1234", password_confirm: "parola1234",
    email: "deliv.otp@eminescusm.ro", school: "CN Mihai Eminescu", class: "a XI-a B", birthdate: d.toISOString().slice(0, 10),
    department: "tehnic", gdpr_ack: true, regulament_ack: true,
  }, "10.99.0.1");
  const sent = env.waSent.find((m) => m.to === phone);
  assert.match(sent.text, /^Codul tău CrocoAI: \d{6} /);
  assert.equal(ntfyCalls.length, 0);
});

test("a badge count that throws never skips the push or the WhatsApp fallback", async () => {
  const devices = require("../src/services/devices");
  const real = devices.badgeCount;
  devices.badgeCount = () => { throw new Error("badge query failed"); };
  try {
    addDevice(M.c.id, "android", { seenAgo: 60 * 1000 });
    const failing = fakes({ ntfy: 500 });
    assert.deepStrictEqual(await deliver(M.c.id, msg(), failing.deps), { push: 0, whatsapp: true });
    assert.equal(failing.calls.ntfy.length, 1);
    assert.deepStrictEqual(failing.calls.queued, [{ to: M.c.phone, text: "Reminder: Corp" }]);
    const ok = fakes();
    assert.deepStrictEqual(await deliver(M.c.id, msg(), ok.deps), { push: 1, whatsapp: false });
    assert.ok(!JSON.stringify(ok.calls.ntfy[0]).includes("badge:"), "no badge tag when the count failed");
  } finally { devices.badgeCount = real; }
});
