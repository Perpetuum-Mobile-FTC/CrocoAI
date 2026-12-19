// SPA native bridge (public/js/native.js, design-aplicatii-mobile.md): pure logic with fake plugins / fetch / storage.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { safeNext } = require("../public/js/safe-next.js");

const ORIGIN = "https://crocoai.perpetuummobile.tech";

async function loadNative() {
  const tmp = path.join(__dirname, "._native_bridge.mjs");
  fs.copyFileSync(path.join(__dirname, "..", "public", "js", "native.js"), tmp);
  try { return await import(pathToFileURL(tmp).href); } finally { fs.unlinkSync(tmp); }
}

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), dump: () => Object.fromEntries(m) };
}

// fetch fake: routes "METHOD /path" -> { status, body } (or a function of the request); records every call.
function fakeFetch(routes, log = []) {
  const fn = async (url, opts = {}) => {
    const method = opts.method || "GET";
    log.push({ method, url, opts });
    let r = routes[`${method} ${url}`];
    if (typeof r === "function") r = r(opts);
    if (!r) r = { status: 404, body: { error: "not found" } };
    if (r.throws) throw new TypeError("network down");
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body || {} };
  };
  fn.log = log;
  return fn;
}

// Capacitor-style plugin fake: methods + addListener/emit.
function plugin(methods = {}, log = []) {
  const listeners = {};
  const p = {
    addListener: async (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); return { remove: () => {} }; },
    emit: async (ev, data) => { for (const fn of listeners[ev] || []) await fn(data); },
    listeners,
  };
  for (const [k, v] of Object.entries(methods)) p[k] = async (...a) => { log.push(k); return v(...a); };
  return p;
}
const cap = (platform, Plugins) => ({ isNativePlatform: () => true, getPlatform: () => platform, Plugins });

test("native link sanitizer", async () => {
  const { safeLink } = await loadNative();
  assert.equal(safeLink("/teme/3"), "/teme/3");
  assert.equal(safeLink("/sedinte/7?tab=x#y"), "/sedinte/7?tab=x#y");
  for (const bad of ["https://evil.com", "//evil.com", "javascript:alert(1)", "/\\evil", "", null, undefined, 42, "teme/3",
    "http://crocoai.perpetuummobile.tech/teme", "https://crocoai.perpetuummobile.tech.evil.com/x", "https://evil.com/https://crocoai.perpetuummobile.tech",
    "/.//evil.com", "/%2e//evil.com", " //evil.com", "data:text/html,x"]) {
    assert.equal(safeLink(bad), "/", `rejects ${JSON.stringify(bad)}`);
  }
  // ntfy `click` is an absolute URL on the app's own origin
  assert.equal(safeLink(`${ORIGIN}/teme/3?x=1#a`), "/teme/3?x=1#a");
  assert.equal(safeLink(`${ORIGIN}//evil.com`), "/");
  // same rules as the login redirect (safe-next.js) for paths
  for (const p of ["/a", "/a/../b", "//x", "/\\x", "/%2e//x", "/teme?tab=taskuri", "x", "/p/abc"]) assert.equal(safeLink(p), safeNext(p, ORIGIN), p);
});

test("isNative() is false in a plain browser (no window.Capacitor) and initNative is a no-op", async () => {
  const { isNative, initNative } = await loadNative();
  assert.equal(globalThis.window, undefined);
  assert.equal(isNative(), false);
  assert.equal(isNative({ isNativePlatform: () => false }), false);
  const fetch = fakeFetch({});
  const storage = memStorage();
  assert.equal(await initNative({ id: 1 }, { fetch, storage }), false);
  assert.equal(fetch.log.length, 0);
  assert.deepEqual(storage.dump(), {});
  assert.equal(await initNative({ id: 1 }, { capacitor: { isNativePlatform: () => false, Plugins: {} }, fetch, storage }), false);
  assert.equal(fetch.log.length, 0);
});

test("recorder: pending segments uploaded in seq order with seq in the URL, removed only after 200", async () => {
  const { createNativeRecorder } = await loadNative();
  const order = [];
  const files = { p1: "AQI=", p0: "AwQ=" }; // [1,2], [3,4]
  const rec = plugin({
    pending: () => ({ segments: [{ sessionId: "s1", seq: 1, path: "p1" }, { sessionId: "s1", seq: 0, path: "p0" }] }),
    read: ({ path: p }) => ({ base64: files[p] }),
    remove: ({ path: p }) => { order.push(`remove ${p}`); },
  });
  const fetch = fakeFetch({
    "POST /api/meetings/7/recording/3/segment/0": { status: 200, body: { received: 1 } },
    "POST /api/meetings/7/recording/3/segment/1": { status: 200, body: { received: 2, duplicate: true } },
  });
  const realFetch = fetch;
  const spy = async (url, opts) => { order.push(`upload ${url.split("/").pop()}`); return realFetch(url, opts); };
  const storage = memStorage({ "crocoai.recSessions": JSON.stringify({ s1: { meetingId: 7, rid: 3 } }) });
  const r = createNativeRecorder({ plugin: () => rec, fetch: spy, storage });
  const out = await r.flushPending();
  assert.deepEqual(order, ["upload 0", "remove p0", "upload 1", "remove p1"]);
  assert.deepEqual(out, { uploaded: 2, left: 0 });
  const [c0] = fetch.log;
  assert.equal(c0.url, "/api/meetings/7/recording/3/segment/0");
  assert.equal(c0.opts.headers["Content-Type"], "audio/mp4");
  assert.deepEqual([...c0.opts.body], [3, 4]);
});

test("recorder: a failed upload keeps the file on disk for the next flush", async () => {
  const { createNativeRecorder } = await loadNative();
  const removed = [];
  const rec = plugin({
    pending: () => ({ segments: [{ sessionId: "s1", seq: 0, path: "p0" }, { sessionId: "s1", seq: 1, path: "p1" }] }),
    read: () => ({ base64: "AA==" }),
    remove: ({ path: p }) => { removed.push(p); },
  });
  const fetch = fakeFetch({
    "POST /api/meetings/7/recording/3/segment/0": { status: 500, body: { error: "x" } },
    "POST /api/meetings/7/recording/3/segment/1": { throws: true },
  });
  const storage = memStorage({ "crocoai.recSessions": JSON.stringify({ s1: { meetingId: 7, rid: 3 } }) });
  const out = await createNativeRecorder({ plugin: () => rec, fetch, storage }).flushPending();
  assert.deepEqual(removed, []);
  assert.deepEqual(out, { uploaded: 0, left: 2 });
});

test("recorder: start (segments mode) -> segment events upload -> stop flushes and finalizes", async () => {
  const { createNativeRecorder } = await loadNative();
  const calls = [];
  const disk = {};
  const rec = plugin({
    start: (o) => { calls.push(["start", o]); return { sessionId: "sx" }; },
    stop: () => { disk.last = { sessionId: "sx", seq: 1, path: "l1" }; calls.push(["stop"]); },
    pending: () => ({ segments: Object.values(disk) }),
    read: () => ({ base64: "AA==" }),
    remove: ({ path: p }) => { for (const k of Object.keys(disk)) if (disk[k].path === p) delete disk[k]; calls.push(["remove", p]); },
  });
  const fetch = fakeFetch({
    "POST /api/meetings/9/recording/start": { status: 200, body: { recording_id: 4 } },
    "POST /api/meetings/9/recording/4/segment/0": { status: 200, body: {} },
    "POST /api/meetings/9/recording/4/segment/1": { status: 200, body: {} },
    "POST /api/meetings/9/recording/4/stop": { status: 200, body: { id: 9 } },
  });
  const storage = memStorage();
  const r = createNativeRecorder({ plugin: () => rec, fetch, storage });
  await r.start(9, { replace: true });
  assert.deepEqual(JSON.parse(fetch.log[0].opts.body), { mode: "segments", mime: "audio/mp4", replace: true });
  assert.deepEqual(calls[0], ["start", { segmentSeconds: 60 }]);
  assert.deepEqual(JSON.parse(storage.getItem("crocoai.recSessions")), { sx: { meetingId: 9, rid: 4 } });
  assert.equal(r.active.meetingId, 9);
  disk.s0 = { sessionId: "sx", seq: 0, path: "l0" };
  await rec.emit("segment", disk.s0);
  await r.idle();
  assert.deepEqual(calls.at(-1), ["remove", "l0"]);
  await r.stop();
  assert.deepEqual(fetch.log.map((c) => c.url), [
    "/api/meetings/9/recording/start", "/api/meetings/9/recording/4/segment/0", "/api/meetings/9/recording/4/segment/1", "/api/meetings/9/recording/4/stop"]);
  assert.equal(r.active, null);
  assert.deepEqual(JSON.parse(storage.getItem("crocoai.recSessions")), {});
});

test("recorder reconcile: a recording still running natively after a page reload is restored with a working stop", async () => {
  const { createNativeRecorder } = await loadNative();
  const calls = [];
  const disk = { a: { sessionId: "s1", seq: 0, path: "a0" } }; // closed while no page was listening
  const rec = plugin({
    status: () => ({ recording: true, sessionId: "s1" }),
    stop: () => { calls.push("stop"); disk.b = { sessionId: "s1", seq: 2, path: "a2" }; },
    pending: () => ({ segments: Object.values(disk) }),
    read: () => ({ base64: "AA==" }),
    remove: ({ path: p }) => { for (const k of Object.keys(disk)) if (disk[k].path === p) delete disk[k]; },
  });
  const fetch = fakeFetch({
    "POST /api/meetings/7/recording/3/segment/0": { status: 200, body: {} },
    "POST /api/meetings/7/recording/3/segment/1": { status: 200, body: {} },
    "POST /api/meetings/7/recording/3/segment/2": { status: 200, body: {} },
    "POST /api/meetings/7/recording/3/stop": { status: 200, body: { id: 7 } },
  });
  const storage = memStorage({ "crocoai.recSessions": JSON.stringify({ s1: { meetingId: 7, rid: 3 } }) });
  const r = createNativeRecorder({ plugin: () => rec, fetch, storage });
  const p1 = r.reconcile();
  assert.strictEqual(r.reconcile(), p1, "one reconcile per page (the meeting page and initNative share it)");
  await p1;
  assert.equal(r.active.meetingId, 7);
  assert.equal(r.active.rid, 3);
  assert.equal(r.active.sessionId, "s1");
  assert.equal(r.active.stopped, false);
  assert.ok(!fetch.log.some((c) => c.url.endsWith("/stop")), "a running recording is not finalized");
  await rec.emit("segment", { sessionId: "s1", seq: 1, path: "a1" }); // the listener is attached again
  await r.idle();
  await r.stop();
  assert.deepEqual(calls, ["stop"]);
  assert.deepEqual(fetch.log.map((c) => c.url.split("/").slice(-2).join("/")), ["segment/0", "segment/1", "segment/2", "3/stop"]);
  assert.equal(r.active, null);
  assert.deepEqual(JSON.parse(storage.getItem("crocoai.recSessions")), {});
});

test("recorder reconcile: finished sessions are finalized once their segments are on the server; 400/404 forgotten", async () => {
  const { createNativeRecorder } = await loadNative();
  const rec = plugin({
    status: () => ({ recording: false }),
    pending: () => ({ segments: [{ sessionId: "s2", seq: 0, path: "b0" }, { sessionId: "s4", seq: 3, path: "d3" }] }),
    read: () => ({ base64: "AA==" }),
    remove: () => {},
  });
  const fetch = fakeFetch({
    "POST /api/meetings/1/recording/1/stop": { status: 200, body: {} },       // s1: nothing left -> finalized
    "POST /api/meetings/2/recording/2/segment/0": { status: 500, body: {} },  // s2: upload fails -> not finalized yet
    "POST /api/meetings/3/recording/3/stop": { status: 400, body: { error: "Înregistrarea a fost abandonată." } }, // s3
    "POST /api/meetings/4/recording/4/segment/3": { status: 200, body: {} },  // s4: last segment, then finalized
    "POST /api/meetings/4/recording/4/stop": { status: 200, body: {} },
    "POST /api/meetings/5/recording/5/stop": { throws: true },                // s5: offline -> retried next launch
    // s6: 404 (route default) -> already gone
  });
  const sessions = { s1: { meetingId: 1, rid: 1 }, s2: { meetingId: 2, rid: 2 }, s3: { meetingId: 3, rid: 3 },
    s4: { meetingId: 4, rid: 4 }, s5: { meetingId: 5, rid: 5 }, s6: { meetingId: 6, rid: 6 } };
  const storage = memStorage({ "crocoai.recSessions": JSON.stringify(sessions) });
  const r = createNativeRecorder({ plugin: () => rec, fetch, storage });
  await r.reconcile();
  assert.equal(r.active, null);
  const stops = fetch.log.filter((c) => c.url.endsWith("/stop")).map((c) => c.url);
  assert.deepEqual(stops.sort(), ["/api/meetings/1/recording/1/stop", "/api/meetings/3/recording/3/stop",
    "/api/meetings/4/recording/4/stop", "/api/meetings/5/recording/5/stop", "/api/meetings/6/recording/6/stop"]);
  assert.ok(fetch.log.findIndex((c) => c.url.endsWith("4/segment/3")) < fetch.log.findIndex((c) => c.url === "/api/meetings/4/recording/4/stop"));
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem("crocoai.recSessions"))).sort(), ["s2", "s5"]);
});

test("recorder reconcile: an unknown running session is stopped; other sessions are finalized but not the running one", async () => {
  const { createNativeRecorder } = await loadNative();
  const calls = [];
  const mk = (st) => plugin({ status: () => st, stop: () => calls.push("stop"), pending: () => ({ segments: [] }), read: () => ({}), remove: () => {} });
  const fetch = fakeFetch({ "POST /api/meetings/2/recording/2/stop": { status: 200, body: {} } });
  const storage = memStorage({ "crocoai.recSessions": JSON.stringify({ s1: { meetingId: 1, rid: 1 }, s2: { meetingId: 2, rid: 2 } }) });
  const r = createNativeRecorder({ plugin: () => mk({ recording: true, sessionId: "s1" }), fetch, storage });
  await r.reconcile();
  assert.equal(r.active.sessionId, "s1");
  assert.deepEqual(fetch.log.map((c) => c.url), ["/api/meetings/2/recording/2/stop"]);
  assert.deepEqual(calls, []);

  // the mic is recording for a session this page knows nothing about (storage cleared): nothing can upload it -> stop
  const r2 = createNativeRecorder({ plugin: () => mk({ recording: true, sessionId: "zz" }), fetch: fakeFetch({}), storage: memStorage() });
  await r2.reconcile();
  assert.deepEqual(calls, ["stop"]);
  assert.equal(r2.active, null);

  // an older native build without status(): never finalize blindly
  const old = plugin({ pending: () => ({ segments: [] }) });
  const f3 = fakeFetch({});
  await createNativeRecorder({ plugin: () => old, fetch: f3, storage: memStorage({ "crocoai.recSessions": JSON.stringify({ s9: { meetingId: 9, rid: 9 } }) }) }).reconcile();
  assert.deepEqual(f3.log, []);
});

test("recorder: stopped from the Android notification -> uploads the rest and finalizes without calling stop() again", async () => {
  const { createNativeRecorder } = await loadNative();
  const calls = [];
  const disk = {};
  const rec = plugin({
    start: () => ({ sessionId: "sx" }),
    stop: () => calls.push("stop"),
    status: () => ({ recording: false }),
    pending: () => ({ segments: Object.values(disk) }),
    read: () => ({ base64: "AA==" }),
    remove: ({ path: p }) => { for (const k of Object.keys(disk)) if (disk[k].path === p) delete disk[k]; },
  });
  const fetch = fakeFetch({
    "POST /api/meetings/9/recording/start": { status: 200, body: { recording_id: 4 } },
    "POST /api/meetings/9/recording/4/segment/0": { status: 200, body: {} },
    "POST /api/meetings/9/recording/4/stop": { status: 200, body: {} },
  });
  const storage = memStorage();
  const r = createNativeRecorder({ plugin: () => rec, fetch, storage });
  let changes = 0;
  r.onChange = () => { changes++; };
  await r.start(9);
  disk.s0 = { sessionId: "sx", seq: 0, path: "l0" }; // the service closed the last segment...
  await rec.emit("stopped", { sessionId: "sx" });    // ...and announced the stop
  await r.idle();
  assert.deepEqual(calls, []);
  assert.deepEqual(fetch.log.map((c) => c.url).slice(1), ["/api/meetings/9/recording/4/segment/0", "/api/meetings/9/recording/4/stop"]);
  assert.equal(r.active, null);
  assert.ok(changes > 0);
  assert.deepEqual(JSON.parse(storage.getItem("crocoai.recSessions")), {});
});

test("initNative on Android: registers once, hands the secret only to CrocoPush, follows the launch link, badge, update prompt", async () => {
  const { initNative } = await loadNative();
  const log = [];
  const CrocoPush = plugin({
    start: (o) => { log.push(["start", o]); },
    getLaunchLink: () => ({ link: `${ORIGIN}/teme/5` }),
    requestBatteryExemption: () => {},
    checkPermissions: () => ({ receive: "granted" }),
  });
  const Badge = plugin({ set: (o) => log.push(["badge", o]) });
  const Browser = plugin({ open: (o) => log.push(["browser", o]) });
  const App = plugin({ getInfo: () => ({ version: "1.0.0", build: "3" }) });
  const CrocoRecorder = plugin({ pending: () => ({ segments: [] }) });
  const fetch = fakeFetch({
    "POST /api/devices": { status: 200, body: { id: 11, platform: "android", topic: "cro_abc", ntfy_url: "https://push.example", secret: "s3cret" } },
    "POST /api/devices/11/touch": { status: 200, body: { ok: true } },
    "GET /api/devices/badge": { status: 200, body: { count: 4 } },
    "GET /api/app/android": { status: 200, body: { version_code: 4, version_name: "1.1.0", notes: "", url: "/api/app/android/download" } },
  });
  const storage = memStorage();
  const navigated = [];
  const confirms = [];
  const deps = { capacitor: cap("android", { CrocoPush, Badge, Browser, App, CrocoRecorder }), fetch, storage,
    navigate: (p) => navigated.push(p), confirm: async (m) => { confirms.push(m); return true; } };
  assert.equal(await initNative({ id: 1 }, deps), true);
  const reg = fetch.log.find((c) => c.method === "POST" && c.url === "/api/devices");
  assert.deepEqual(JSON.parse(reg.opts.body), { platform: "android", app_version: "1.0.0", push_enabled: true });
  assert.deepEqual(log.find((l) => l[0] === "start")[1], { url: "https://push.example", topic: "cro_abc", heartbeatUrl: `${ORIGIN}/api/devices/heartbeat`, secret: "s3cret" });
  assert.equal(storage.getItem("crocoai.deviceId"), "11");
  assert.ok(!JSON.stringify(storage.dump()).includes("s3cret"), "the secret never lands in localStorage");
  assert.deepEqual(navigated, ["/teme/5"]);
  assert.deepEqual(log.find((l) => l[0] === "badge")[1], { count: 4 });
  assert.match(confirms[0], /^Versiune nouă CrocoAI disponibilă/);
  assert.deepEqual(log.find((l) => l[0] === "browser")[1], { url: `${ORIGIN}/api/app/android/download` });

  // second launch: the stored device is touched, not registered again; same version -> no prompt
  fetch.log.length = 0;
  const fetch2 = fakeFetch({
    "POST /api/devices/11/touch": { status: 200, body: { ok: true } },
    "GET /api/devices/badge": { status: 200, body: { count: 0 } },
    "GET /api/app/android": { status: 200, body: { version_code: 3, version_name: "1.0.0", notes: "", url: "/api/app/android/download" } },
  });
  confirms.length = 0;
  const CrocoPush2 = plugin({ start: () => {}, getLaunchLink: () => ({}), checkPermissions: () => ({ receive: "granted" }) });
  await initNative({ id: 1 }, { ...deps, capacitor: cap("android", { CrocoPush: CrocoPush2, Badge, Browser, App, CrocoRecorder }), fetch: fetch2 });
  assert.ok(!fetch2.log.some((c) => c.url === "/api/devices" && c.method === "POST"));
  assert.ok(fetch2.log.some((c) => c.url === "/api/devices/11/touch"));
  assert.equal(confirms.length, 0);

  // a link tapped while the app runs goes through the sanitizer
  navigated.length = 0;
  await CrocoPush2.emit("linkOpened", { link: "javascript:alert(1)" });
  assert.deepEqual(navigated, ["/"]);
});

test("initNative on iOS: permission state is reported as push_enabled with the APNs token; taps and shortcut navigate", async () => {
  const { initNative } = await loadNative();
  const PushNotifications = plugin({
    checkPermissions: () => ({ receive: "prompt" }),
    requestPermissions: () => ({ receive: "denied" }),
    register: () => {},
  });
  const AppShortcuts = plugin({});
  const App = plugin({ getInfo: () => ({ version: "1.0.0", build: "7" }) });
  const fetch = fakeFetch({
    "POST /api/devices": { status: 200, body: { id: 21, platform: "ios" } },
    "POST /api/devices/21/touch": { status: 200, body: { ok: true } },
    "GET /api/devices/badge": { status: 200, body: { count: 0 } },
  });
  const storage = memStorage();
  const navigated = [];
  await initNative({ id: 1 }, { capacitor: cap("ios", { PushNotifications, AppShortcuts, App }), fetch, storage, navigate: (p) => navigated.push(p) });
  await PushNotifications.emit("registration", { value: "abcdef01" });
  const reg = fetch.log.find((c) => c.method === "POST" && c.url === "/api/devices");
  assert.deepEqual(JSON.parse(reg.opts.body), { platform: "ios", token: "abcdef01", app_version: "1.0.0", push_enabled: false });
  assert.equal(storage.getItem("crocoai.deviceId"), "21");
  assert.ok(!fetch.log.some((c) => c.url === "/api/app/android"), "no APK update check on iOS");
  await PushNotifications.emit("pushNotificationActionPerformed", { notification: { data: { link: "/sedinte/4" } } });
  await PushNotifications.emit("pushNotificationActionPerformed", { notification: { data: { link: "//evil.com" } } });
  await AppShortcuts.emit("click", { shortcutId: "scan" });
  assert.deepEqual(navigated, ["/sedinte/4", "/", "/scaneaza"]);
});

test("biometric lock: on launch when enabled; hidden in background; prompt after >= 5 min; cancel -> locked overlay, no logout", async () => {
  const { initNative } = await loadNative();
  let now = 1_000_000;
  let authOk = true;
  const auths = [];
  // The native plugin as the remote page sees it (no npm wrapper): BiometricAuthNative.internalAuthenticate
  const BiometricAuthNative = plugin({ internalAuthenticate: (o) => { auths.push(o); if (!authOk) throw Object.assign(new Error("cancel"), { code: "userCancel" }); } });
  const App = plugin({ getInfo: () => ({ version: "1.0.0", build: "1" }) });
  const fetch = fakeFetch({
    "POST /api/devices/5/touch": { status: 200, body: {} },
    "GET /api/devices/badge": { status: 200, body: { count: 0 } },
    "POST /api/auth/logout": { status: 200, body: { ok: true } },
  });
  const storage = memStorage({ "crocoai.biometric": "1", "crocoai.deviceId": "5", "crocoai.pushOff": "1" });
  const locked = [];
  let loggedOut = 0;
  const choices = [];
  const asked = [];
  const askUnlock = async () => { asked.push(now); const c = choices.shift(); if (c === "retry") authOk = true; return c; };
  await initNative({ id: 1 }, { capacitor: cap("ios", { BiometricAuthNative, App }), fetch, storage, now: () => now,
    setLocked: (v) => locked.push(v), goLogin: () => { loggedOut++; }, askUnlock });
  assert.equal(auths.length, 1);
  assert.equal(auths[0].allowDeviceCredential, true);
  assert.deepEqual(locked, [true, false]);

  // going to background hides the screen at once; a short absence shows it again without a prompt
  await App.emit("appStateChange", { isActive: false });
  assert.deepEqual(locked.slice(2), [true]);
  now += 4 * 60 * 1000;
  await App.emit("appStateChange", { isActive: true });
  assert.equal(auths.length, 1, "short background: no prompt");
  assert.deepEqual(locked.slice(2), [true, false]);

  // >= 5 min: prompt; cancel -> overlay ("Încearcă din nou" / "Ieși din cont"); retry succeeds -> unlocked, still logged in
  await App.emit("appStateChange", { isActive: false });
  now += 5 * 60 * 1000;
  authOk = false;
  choices.push("retry");
  await App.emit("appStateChange", { isActive: true });
  assert.equal(auths.length, 3, "failed prompt + retry");
  assert.equal(asked.length, 1);
  assert.equal(locked.at(-1), false);
  assert.ok(!fetch.log.some((c) => c.url === "/api/auth/logout"), "a cancel never logs out");
  assert.equal(loggedOut, 0);
  assert.equal(storage.getItem("crocoai.biometric"), "1", "a cancel keeps the biometric setting");
  assert.equal(storage.getItem("crocoai.deviceId"), "5");
});

test("settings: push off -> PATCH push_enabled:false + CrocoPush.stop; on -> fresh Android registration", async () => {
  const { initNative, nativeSettingsHtml, bindNativeSettings } = await loadNative();
  const log = [];
  const CrocoPush = plugin({ start: (o) => log.push(["start", o.topic]), stop: () => log.push(["stop"]), getLaunchLink: () => ({}) });
  const App = plugin({ getInfo: () => ({ version: "1.0.0", build: "1" }) });
  let n = 30;
  const fetch = fakeFetch({
    "POST /api/devices": () => ({ status: 200, body: { id: ++n, platform: "android", topic: `cro_${n}`, ntfy_url: "https://push.example", secret: "x" } }),
    "POST /api/devices/30/touch": { status: 200, body: {} },
    "PATCH /api/devices/30": { status: 200, body: { ok: true } },
    "DELETE /api/devices/30": { status: 200, body: { ok: true } },
  });
  const storage = memStorage({ "crocoai.deviceId": "30", "crocoai.batteryAsked": "1" });
  await initNative({ id: 1 }, { capacitor: cap("android", { CrocoPush, App }), fetch, storage });
  const html = nativeSettingsHtml();
  assert.match(html, /Notificări push/);
  assert.doesNotMatch(html, /Face ID/, "no biometric toggle without the plugin");
  const input = { checked: false, disabled: false, handlers: {}, addEventListener(ev, fn) { this.handlers[ev] = fn; } };
  bindNativeSettings({ querySelector: (sel) => (sel.includes("push") ? input : null) });

  await input.handlers.change();
  const patch = fetch.log.find((c) => c.method === "PATCH");
  assert.deepEqual(JSON.parse(patch.opts.body), { push_enabled: false });
  assert.deepEqual(log.at(-1), ["stop"]);
  assert.equal(storage.getItem("crocoai.pushOff"), "1");

  input.checked = true;
  await input.handlers.change();
  assert.ok(fetch.log.some((c) => c.method === "DELETE" && c.url === "/api/devices/30"));
  assert.equal(storage.getItem("crocoai.deviceId"), "31");
  assert.deepEqual(log.at(-1), ["start", "cro_31"]);
  assert.equal(storage.getItem("crocoai.pushOff"), null);
});

test("lockout: the overlay stays until a choice; only \"Ieși din cont\" logs out and clears the flag, the next launch does not prompt", async () => {
  const { initNative } = await loadNative();
  let auths = 0;
  const BiometricAuthNative = plugin({ internalAuthenticate: () => { auths++; throw Object.assign(new Error("lockout"), { code: "biometryLockout" }); } });
  const App = plugin({ getInfo: () => ({ version: "1.0.0", build: "1" }) });
  const fetch = fakeFetch({ "POST /api/auth/logout": { status: 200, body: { ok: true } } });
  const storage = memStorage({ "crocoai.biometric": "1", "crocoai.deviceId": "5" });
  let loggedOut = 0;
  const locked = [];
  const choices = ["retry", "retry", "logout"];
  const deps = { capacitor: cap("ios", { BiometricAuthNative, App }), fetch, storage, setLocked: (v) => locked.push(v),
    goLogin: () => { loggedOut++; }, askUnlock: async () => choices.shift() };
  await initNative({ id: 1 }, deps);
  assert.equal(auths, 3, "first prompt + two retries");
  assert.ok(!locked.includes(false), "never unlocked");
  assert.equal(loggedOut, 1);
  assert.ok(fetch.log.some((c) => c.method === "POST" && c.url === "/api/auth/logout"));
  assert.equal(storage.getItem("crocoai.biometric"), null);
  assert.equal(storage.getItem("crocoai.deviceId"), null);

  await initNative({ id: 1 }, { ...deps, capacitor: cap("ios", { BiometricAuthNative, App: plugin({ getInfo: () => ({ version: "1.0.0", build: "1" }) }) }) });
  assert.equal(auths, 3, "no prompt after the password login");
  assert.equal(loggedOut, 1);
});

test("settings: biometric toggle shown with BiometricAuthNative; on only after one successful check", async () => {
  const { initNative, nativeSettingsHtml, bindNativeSettings } = await loadNative();
  let ok = false;
  const auths = [];
  const BiometricAuthNative = plugin({ internalAuthenticate: (o) => { auths.push(o); if (!ok) throw Object.assign(new Error("cancel"), { code: "userCancel" }); } });
  const App = plugin({ getInfo: () => ({ version: "1.0.0", build: "1" }) });
  const fetch = fakeFetch({ "POST /api/devices/7/touch": { status: 200, body: {} } });
  const storage = memStorage({ "crocoai.deviceId": "7", "crocoai.pushOff": "1" });
  await initNative({ id: 1 }, { capacitor: cap("ios", { BiometricAuthNative, App }), fetch, storage });
  assert.match(nativeSettingsHtml(), /Deblocare cu Face ID \/ amprentă/);
  const input = { checked: true, disabled: false, handlers: {}, addEventListener(ev, fn) { this.handlers[ev] = fn; } };
  bindNativeSettings({ querySelector: (sel) => (sel.includes("biometric") ? input : null) });

  await input.handlers.change();
  assert.equal(auths.length, 1);
  assert.equal(auths[0].allowDeviceCredential, true);
  assert.equal(input.checked, false, "failed check leaves it off");
  assert.equal(storage.getItem("crocoai.biometric"), null);

  ok = true;
  input.checked = true;
  await input.handlers.change();
  assert.equal(storage.getItem("crocoai.biometric"), "1");
  assert.equal(input.checked, true);
});

test("iOS resume: a permission changed in Settings is reported both ways; granted again without a device -> register", async () => {
  const { initNative } = await loadNative();
  let receive = "granted";
  let registers = 0;
  const PushNotifications = plugin({ checkPermissions: () => ({ receive }), requestPermissions: () => ({ receive }), register: () => { registers++; } });
  const App = plugin({ getInfo: () => ({ version: "1.0.0", build: "7" }) });
  const fetch = fakeFetch({
    "POST /api/devices": { status: 200, body: { id: 21, platform: "ios" } },
    "POST /api/devices/21/touch": { status: 200, body: {} },
    "PATCH /api/devices/21": { status: 200, body: { ok: true } },
  });
  const storage = memStorage();
  await initNative({ id: 1 }, { capacitor: cap("ios", { PushNotifications, App }), fetch, storage });
  await PushNotifications.emit("registration", { value: "abcdef01" });
  assert.equal(registers, 1);
  const patches = () => fetch.log.filter((c) => c.method === "PATCH").map((c) => JSON.parse(c.opts.body));
  await App.emit("appStateChange", { isActive: false });
  await App.emit("appStateChange", { isActive: true });
  assert.deepEqual(patches(), [], "unchanged permission -> nothing sent");

  receive = "denied";
  await App.emit("appStateChange", { isActive: false });
  await App.emit("appStateChange", { isActive: true });
  assert.deepEqual(patches(), [{ push_enabled: false }]);
  receive = "granted";
  await App.emit("appStateChange", { isActive: false });
  await App.emit("appStateChange", { isActive: true });
  assert.deepEqual(patches(), [{ push_enabled: false }, { push_enabled: true }]);

  // no device row yet (the first registration failed): granted again -> ask APNs for the token again
  receive = "denied";
  const f2 = fakeFetch({ "POST /api/devices": { status: 500, body: {} } });
  const s2 = memStorage();
  const PN2 = plugin({ checkPermissions: () => ({ receive }), requestPermissions: () => ({ receive }), register: () => { registers++; } });
  const App2 = plugin({ getInfo: () => ({ version: "1.0.0", build: "7" }) });
  await initNative({ id: 1 }, { capacitor: cap("ios", { PushNotifications: PN2, App: App2 }), fetch: f2, storage: s2 });
  await PN2.emit("registration", { value: "abcdef02" });
  assert.equal(registers, 2);
  receive = "granted";
  await App2.emit("appStateChange", { isActive: false });
  await App2.emit("appStateChange", { isActive: true });
  assert.equal(registers, 3);
  assert.ok(!f2.log.some((c) => c.method === "PATCH"));
});

test("Android: no ntfy_url from the server -> CrocoPush not started; the next launch registers again", async () => {
  const { initNative } = await loadNative();
  const started = [];
  const mkPush = () => plugin({ start: (o) => started.push(o.topic), getLaunchLink: () => ({}), checkPermissions: () => ({ receive: "granted" }), requestBatteryExemption: () => {} });
  const App = plugin({ getInfo: () => ({ version: "1.0.0", build: "1" }) });
  let n = 40, ntfy = null;
  const fetch = fakeFetch({
    "POST /api/devices": () => ({ status: 200, body: { id: ++n, platform: "android", topic: `cro_${n}`, ntfy_url: ntfy, secret: "x" } }),
    "POST /api/devices/41/touch": { status: 200, body: {} },
    "DELETE /api/devices/41": { status: 200, body: { ok: true } },
    "POST /api/devices/42/touch": { status: 200, body: {} },
  });
  const storage = memStorage({ "crocoai.batteryAsked": "1" });
  await initNative({ id: 1 }, { capacitor: cap("android", { CrocoPush: mkPush(), App }), fetch, storage });
  assert.deepEqual(started, []);
  assert.equal(storage.getItem("crocoai.deviceId"), "41");

  ntfy = "https://push.example";
  await initNative({ id: 1 }, { capacitor: cap("android", { CrocoPush: mkPush(), App: plugin({ getInfo: () => ({ version: "1.0.0", build: "1" }) }) }), fetch, storage });
  assert.ok(fetch.log.some((c) => c.method === "DELETE" && c.url === "/api/devices/41"), "the push-off row is replaced");
  assert.deepEqual(started, ["cro_42"]);
  assert.equal(storage.getItem("crocoai.deviceId"), "42");

  // available now: the third launch only touches
  const posts = fetch.log.filter((c) => c.method === "POST" && c.url === "/api/devices").length;
  await initNative({ id: 1 }, { capacitor: cap("android", { CrocoPush: mkPush(), App: plugin({ getInfo: () => ({ version: "1.0.0", build: "1" }) }) }), fetch, storage });
  assert.equal(fetch.log.filter((c) => c.method === "POST" && c.url === "/api/devices").length, posts);
});

test("recorder: 400 not_active / 404 keep the audio on the phone, never finalize it; \"Urcă ca înregistrare nouă\" uploads it in seq order", async () => {
  const { createNativeRecorder } = await loadNative();
  const disk = {
    a1: { sessionId: "s1", seq: 1, path: "a1" }, a0: { sessionId: "s1", seq: 0, path: "a0" },
    b0: { sessionId: "s2", seq: 0, path: "b0" },
  };
  const removed = [];
  const rec = plugin({
    status: () => ({ recording: false }),
    pending: () => ({ segments: Object.values(disk) }),
    read: ({ path: p }) => ({ base64: p === "a0" ? "AQ==" : "Ag==" }),
    remove: ({ path: p }) => { removed.push(p); delete disk[p]; },
  });
  let routes = {
    "POST /api/meetings/7/recording/3/segment/0": { status: 400, body: { error: "Înregistrarea nu mai e activă.", reason: "not_active" } },
    "POST /api/meetings/7/recording/3/segment/1": { status: 400, body: { error: "Înregistrarea nu mai e activă.", reason: "not_active" } },
    // s2: recording gone (404, route default)
  };
  const log = [];
  const fetch = (url, opts) => fakeFetch(routes, log)(url, opts);
  const storage = memStorage({ "crocoai.recSessions": JSON.stringify({ s1: { meetingId: 7, rid: 3 }, s2: { meetingId: 8, rid: 5 } }) });
  const r = createNativeRecorder({ plugin: () => rec, fetch, storage });
  await r.reconcile();
  assert.deepEqual(removed, [], "refused audio stays on the phone");
  assert.ok(!log.some((c) => c.url.endsWith("/stop")), "a kept session is never finalized");
  const kept = JSON.parse(storage.getItem("crocoai.recSessions"));
  assert.equal(kept.s1.kept, true);
  assert.equal(kept.s2.kept, true);
  assert.equal(await r.keptCount(7), 2);
  assert.equal(await r.keptCount(8), 1);
  assert.equal(await r.keptCount(9), 0);

  // a later flush does not retry kept segments
  log.length = 0;
  await r.flushPending();
  assert.deepEqual(log, []);

  routes = {
    "POST /api/meetings/7/recording/start": { status: 200, body: { recording_id: 11 } },
    "POST /api/meetings/7/recording/11/segment/0": { status: 200, body: {} },
    "POST /api/meetings/7/recording/11/segment/1": { status: 200, body: {} },
    "POST /api/meetings/7/recording/11/stop": { status: 200, body: { id: 7, audio_status: "processing" } },
  };
  const out = await r.uploadKept(7, { replace: true });
  assert.equal(out.audio_status, "processing");
  assert.deepEqual(log.map((c) => c.url), ["/api/meetings/7/recording/start", "/api/meetings/7/recording/11/segment/0",
    "/api/meetings/7/recording/11/segment/1", "/api/meetings/7/recording/11/stop"]);
  assert.deepEqual(JSON.parse(log[0].opts.body), { mode: "segments", mime: "audio/mp4", replace: true });
  assert.deepEqual([...log[1].opts.body], [1]);
  assert.deepEqual(removed, ["a0", "a1"]);
  assert.equal(await r.keptCount(7), 0);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem("crocoai.recSessions"))), ["s2"]);
});

test("recorder: stopping a recording the server already closed keeps the rest on the phone and says so", async () => {
  const { createNativeRecorder } = await loadNative();
  const disk = {};
  const rec = plugin({
    start: () => ({ sessionId: "sx" }),
    stop: () => { disk.l1 = { sessionId: "sx", seq: 1, path: "l1" }; },
    pending: () => ({ segments: Object.values(disk) }),
    read: () => ({ base64: "AA==" }),
    remove: ({ path: p }) => { delete disk[p]; },
  });
  const fetch = fakeFetch({
    "POST /api/meetings/9/recording/start": { status: 200, body: { recording_id: 4 } },
    "POST /api/meetings/9/recording/4/segment/1": { status: 400, body: { error: "Înregistrarea nu mai e activă.", reason: "not_active" } },
  });
  const storage = memStorage();
  const r = createNativeRecorder({ plugin: () => rec, fetch, storage });
  await r.start(9);
  await assert.rejects(r.stop(), /Urcă ca înregistrare nouă/);
  assert.equal(r.active, null);
  assert.ok(disk.l1, "the segment is still on the phone");
  assert.ok(!fetch.log.some((c) => c.url.endsWith("/stop")));
  assert.equal(await r.keptCount(9), 1);
});

test("http timeout: a request that never answers fails as a network error (the segment is kept for the next flush)", async () => {
  const { createNativeRecorder, within } = await loadNative();
  const rec = plugin({ pending: () => ({ segments: [{ sessionId: "s1", seq: 0, path: "p0" }] }), read: () => ({ base64: "AA==" }), remove: () => { throw new Error("must not remove"); } });
  const hang = () => new Promise(() => {});
  const storage = memStorage({ "crocoai.recSessions": JSON.stringify({ s1: { meetingId: 7, rid: 3 } }) });
  const r = createNativeRecorder({ plugin: () => rec, fetch: hang, storage, timeoutMs: 20 });
  assert.deepEqual(await r.flushPending(), { uploaded: 0, left: 1 });

  // within(): the meeting page waits at most this long for reconcile(), then renders
  assert.equal(await within(new Promise(() => {}), 10), false);
  assert.equal(await within(Promise.resolve(1), 1000), true);
  assert.equal(await within(Promise.reject(new Error("x")), 1000), true);
});

test("kept audio: 404 marks the session gone; keptList groups by meeting; \"Șterge de pe telefon\" removes the files", async () => {
  const { createNativeRecorder, keptListHtml } = await loadNative();
  const disk = {
    a0: { sessionId: "s1", seq: 0, path: "a0" }, a1: { sessionId: "s1", seq: 1, path: "a1" },
    b0: { sessionId: "s2", seq: 0, path: "b0" },
  };
  const removed = [];
  const rec = plugin({
    status: () => ({ recording: false }),
    pending: () => ({ segments: Object.values(disk) }),
    read: () => ({ base64: "AA==" }),
    remove: ({ path: p }) => { removed.push(p); delete disk[p]; },
  });
  const fetch = fakeFetch({
    "POST /api/meetings/7/recording/3/segment/0": { status: 400, body: { error: "x", reason: "not_active" } },
    "POST /api/meetings/7/recording/3/segment/1": { status: 400, body: { error: "x", reason: "not_active" } },
    // meeting 8 deleted: 404 (route default)
  });
  const storage = memStorage({ "crocoai.recSessions": JSON.stringify({ s1: { meetingId: 7, rid: 3 }, s2: { meetingId: 8, rid: 5 } }) });
  const r = createNativeRecorder({ plugin: () => rec, fetch, storage });
  await r.reconcile();
  const sessions = JSON.parse(storage.getItem("crocoai.recSessions"));
  assert.equal(sessions.s2.gone, true);
  assert.equal(sessions.s1.gone, undefined, "400 not_active: the meeting still exists");
  assert.deepEqual(await r.keptList(), [{ meetingId: 7, segments: 2, gone: false }, { meetingId: 8, segments: 1, gone: true }]);

  const html = keptListHtml(await r.keptList());
  assert.match(html, /Înregistrări rămase pe telefon/);
  assert.match(html, /href="\/sedinte\/7"/);
  assert.match(html, /ședința nu mai există/);
  assert.equal((html.match(/Șterge de pe telefon/g) || []).length, 2);
  assert.equal(keptListHtml([]), "");

  assert.equal(await r.discardKept(8), 1);
  assert.deepEqual(removed, ["b0"]);
  assert.deepEqual(await r.keptList(), [{ meetingId: 7, segments: 2, gone: false }]);
  assert.equal(await r.discardKept(7), 2);
  assert.deepEqual(removed.sort(), ["a0", "a1", "b0"]);
  assert.deepEqual(JSON.parse(storage.getItem("crocoai.recSessions")), {});
  assert.deepEqual(await r.keptList(), []);
});

test("biometrics on but the plugin missing: resume after >= 5 min shows the page again (no endless hidden screen)", async () => {
  const { initNative } = await loadNative();
  let now = 1_000_000;
  const App = plugin({ getInfo: () => ({ version: "1.0.0", build: "1" }) });
  const fetch = fakeFetch({ "POST /api/devices/5/touch": { status: 200, body: {} } });
  const storage = memStorage({ "crocoai.biometric": "1", "crocoai.deviceId": "5", "crocoai.pushOff": "1" });
  const locked = [];
  await initNative({ id: 1 }, { capacitor: cap("ios", { App }), fetch, storage, now: () => now, setLocked: (v) => locked.push(v) });
  await App.emit("appStateChange", { isActive: false });
  now += 10 * 60 * 1000;
  await App.emit("appStateChange", { isActive: true });
  assert.equal(locked.at(-1), false);
});
