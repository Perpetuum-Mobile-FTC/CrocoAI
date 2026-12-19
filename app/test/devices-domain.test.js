const { test, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers } = require("./_assign-env");
const env = initEnv("devices_domain");
const db = require("../src/db");
const { reachableDevices, channels } = require("../src/domain/delivery");
const rules = require("../src/domain/rules");

after(() => { try { db.close(); } catch {} env.cleanup(); });

const NOW = Date.parse("2027-01-15T12:00:00Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const H = 3600 * 1000, D = 24 * H;
const dev = (platform, seenAgo, extra = {}) => ({ id: 1, platform, push_enabled: 1, last_seen_at: ago(seenAgo), ...extra });

test("rules: push thresholds", () => {
  assert.equal(rules.PUSH_ANDROID_STALE_MS, 3 * H);
  assert.equal(rules.PUSH_DEVICE_IDLE_MS, 30 * D);
});

test("reachableDevices excludes disabled, idle iOS and stale Android; keeps fresh ones", () => {
  assert.deepEqual(reachableDevices([dev("ios", 1 * H, { push_enabled: 0 })], NOW), []);
  assert.deepEqual(reachableDevices([dev("ios", 31 * D)], NOW), []);
  assert.deepEqual(reachableDevices([dev("android", 3 * H + 60000)], NOW), []);
  const ok = [dev("android", 2 * H + 59 * 60000), dev("ios", 29 * D)];
  assert.deepEqual(reachableDevices(ok, NOW), ok);
});

test("channels: push replaces WhatsApp only when reachable; alwaysWhatsapp forces both", () => {
  const d = dev("ios", H);
  assert.deepEqual(channels({ devices: [d], now: NOW, alwaysWhatsapp: true }), { push: [d], whatsapp: true });
  assert.deepEqual(channels({ devices: [d], now: NOW, alwaysWhatsapp: false }), { push: [d], whatsapp: false });
  assert.deepEqual(channels({ devices: [dev("ios", 31 * D)], now: NOW }), { push: [], whatsapp: true });
});

test("channels: a stale Android device (no heartbeat for > 3 h) is not reachable -> WhatsApp; fresh one replaces it", () => {
  const stale = dev("android", rules.PUSH_ANDROID_STALE_MS + 60000);
  assert.deepEqual(channels({ devices: [stale], now: NOW, alwaysWhatsapp: false }), { push: [], whatsapp: true });
  const fresh = dev("android", rules.PUSH_ANDROID_STALE_MS - 60000, { id: 2 });
  assert.deepEqual(channels({ devices: [stale, fresh], now: NOW, alwaysWhatsapp: false }), { push: [fresh], whatsapp: false });
});

test("retention deletes devices of 'iesit' members only", () => {
  const M = makeMembers(db, [{ key: "gone", role: "member", status: "iesit" }, { key: "stay", role: "member" }]);
  const ins = db.prepare("INSERT INTO devices (member_id, platform, token, last_seen_at) VALUES (?, 'ios', ?, ?)");
  ins.run(M.gone.id, "t-gone", ago(H)); ins.run(M.stay.id, "t-stay", ago(H));
  const counts = require("../src/services/retention").run(new Date(NOW));
  assert.equal(counts.devices, 1);
  assert.deepEqual(db.prepare("SELECT token FROM devices").all().map((r) => r.token), ["t-stay"]);
});
