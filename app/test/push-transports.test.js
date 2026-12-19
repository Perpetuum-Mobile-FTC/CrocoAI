// Push transports (APNs, ntfy) and sendToDevice. Transports are injected: no network.
const { test } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const apns = require("../src/services/push/apns");
const ntfy = require("../src/services/push/ntfy");
const push = require("../src/services/push");

const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });
const payload = { title: "Titlu", body: "Text", link: "/tasks", badge: 3 };

function withEnv(vars, fn) {
  const keys = ["APNS_KEY_PATH", "APNS_KEY_ID", "APNS_TEAM_ID", "APNS_TOPIC", "NTFY_URL", "NTFY_TOKEN"];
  const old = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, vars);
  return Promise.resolve(fn()).finally(() => {
    for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }
  });
}

const IOS_ENV = { APNS_KEY_PATH: "x.p8", APNS_KEY_ID: "KID", APNS_TEAM_ID: "TEAM", APNS_TOPIC: "tech.perpetuummobile.crocoai" };
const ANDROID_ENV = { NTFY_URL: "http://ntfy", NTFY_TOKEN: "tk_secret" };

test("apns JWT verifies with the matching public key and is cached under 50 min", () => {
  const now = 1_700_000_000_000;
  const jwt = apns.buildJwt({ key: pem, keyId: "KID", teamId: "TEAM" }, now);
  const [h, c, s] = jwt.split(".");
  assert.deepStrictEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "ES256", kid: "KID" });
  assert.deepStrictEqual(JSON.parse(Buffer.from(c, "base64url")), { iss: "TEAM", iat: 1_700_000_000 });
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
  assert.strictEqual(apns.buildJwt({ key: pem, keyId: "KID", teamId: "TEAM" }, now + 49 * 60_000), jwt);
  assert.notStrictEqual(apns.buildJwt({ key: pem, keyId: "KID", teamId: "TEAM" }, now + 51 * 60_000), jwt);
});

test("apns buildRequest shape", () => {
  const r = apns.buildRequest("tech.x", "abc123", payload);
  assert.strictEqual(r.path, "/3/device/abc123");
  assert.strictEqual(r.headers["apns-topic"], "tech.x");
  assert.strictEqual(r.headers["apns-push-type"], "alert");
  const b = JSON.parse(r.body);
  assert.deepStrictEqual(b.aps, { alert: { title: "Titlu", body: "Text" }, sound: "default", badge: 3 });
  assert.strictEqual(b.link, "/tasks");
});

test("apns isDeadToken", () => {
  assert.strictEqual(apns.isDeadToken(410, ""), true);
  assert.strictEqual(apns.isDeadToken(400, "BadDeviceToken"), true);
  assert.strictEqual(apns.isDeadToken(400, "Unregistered"), true);
  assert.strictEqual(apns.isDeadToken(400, "DeviceTokenNotForTopic"), true);
  assert.strictEqual(apns.isDeadToken(400, "PayloadEmpty"), false);
  assert.strictEqual(apns.isDeadToken(500, ""), false);
});

test("ntfy buildRequest: auth, tags, click only for same-origin paths", () => {
  const env = { NTFY_URL: "http://ntfy", NTFY_TOKEN: "tk_secret" };
  const r = ntfy.buildRequest("cro_abc", payload, env);
  assert.strictEqual(r.url, "http://ntfy");
  assert.strictEqual(r.headers.Authorization, "Bearer tk_secret");
  assert.deepStrictEqual(r.body, {
    topic: "cro_abc", title: "Titlu", message: "Text", priority: 4,
    tags: ["badge:3"], click: "https://crocoai.perpetuummobile.tech/tasks",
  });
  for (const bad of ["https://evil.example/x", "//evil.example", "/\\evil.example", "tasks", "", undefined]) {
    assert.ok(!("click" in ntfy.buildRequest("t", { ...payload, link: bad }, env).body), `no click for ${bad}`);
  }
});

test("sendToDevice ios: 410 is dead, 200 ok, 500 retryable, throw never escapes", () =>
  withEnv(IOS_ENV, async () => {
    const dev = { platform: "ios", token: "tok" };
    const seen = [];
    const t = (status, reason) => ({ apns: async (req) => { seen.push(req); return { status, reason }; } });
    assert.deepStrictEqual(await push.sendToDevice(dev, payload, t(410, "")), { ok: false, dead: true });
    assert.strictEqual(seen[0].path, "/3/device/tok");
    assert.strictEqual(seen[0].headers["apns-topic"], IOS_ENV.APNS_TOPIC);
    assert.deepStrictEqual(await push.sendToDevice(dev, payload, t(200)), { ok: true, dead: false });
    assert.deepStrictEqual(await push.sendToDevice(dev, payload, t(500, "")), { ok: false, dead: false });
    const boom = { apns: async () => { throw new Error("net"); } };
    assert.deepStrictEqual(await push.sendToDevice(dev, payload, boom), { ok: false, dead: false });
  }));

test("sendToDevice android: topic = token; non-2xx and errors are not dead", () =>
  withEnv(ANDROID_ENV, async () => {
    const dev = { platform: "android", token: "cro_topic" };
    let req;
    const ok = { ntfy: async (r) => { req = r; return { status: 200 }; } };
    assert.deepStrictEqual(await push.sendToDevice(dev, payload, ok), { ok: true, dead: false });
    assert.strictEqual(req.body.topic, "cro_topic");
    assert.deepStrictEqual(await push.sendToDevice(dev, payload, { ntfy: async () => ({ status: 403 }) }), { ok: false, dead: false });
    assert.deepStrictEqual(await push.sendToDevice(dev, payload, { ntfy: async () => { throw new Error("net"); } }), { ok: false, dead: false });
  }));

test("sendToDevice with unconfigured env does not call the transport", () =>
  withEnv({}, async () => {
    let calls = 0;
    const t = { apns: async () => { calls++; return { status: 200 }; }, ntfy: async () => { calls++; return { status: 200 }; } };
    assert.deepStrictEqual(await push.sendToDevice({ platform: "ios", token: "a" }, payload, t), { ok: false, dead: false });
    assert.deepStrictEqual(await push.sendToDevice({ platform: "android", token: "a" }, payload, t), { ok: false, dead: false });
    assert.strictEqual(calls, 0);
    assert.deepStrictEqual(push.configured({}), { ios: false, android: false });
    assert.deepStrictEqual(push.configured({ ...IOS_ENV, ...ANDROID_ENV }), { ios: true, android: true });
  }));
