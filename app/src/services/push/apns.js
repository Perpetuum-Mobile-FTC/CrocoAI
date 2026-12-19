// Direct APNs client (no dependencies): ES256 JWT via node:crypto, HTTP/2 via node:http2.
// Ported from the raft project. Production host only (TestFlight builds use production APNs).
const crypto = require("node:crypto");
const fs = require("node:fs");
const http2 = require("node:http2");

const DEFAULT_HOST = "https://api.push.apple.com";
const JWT_MAX_AGE_MS = 50 * 60 * 1000; // Apple wants a refresh between 20 and 60 min
const DEAD_REASONS = new Set(["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"]);

const b64url = (buf) => Buffer.from(buf).toString("base64url");

let jwtCache = null; // { id, jwt, at }

function buildJwt({ key, keyId, teamId }, nowMs = Date.now()) {
  const id = `${keyId}|${teamId}|${key}`;
  if (jwtCache && jwtCache.id === id && nowMs - jwtCache.at <= JWT_MAX_AGE_MS && nowMs >= jwtCache.at) {
    return jwtCache.jwt;
  }
  const header = b64url(JSON.stringify({ alg: "ES256", kid: keyId }));
  const claims = b64url(JSON.stringify({ iss: teamId, iat: Math.floor(nowMs / 1000) }));
  const sig = crypto.sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  const jwt = `${header}.${claims}.${b64url(sig)}`;
  jwtCache = { id, jwt, at: nowMs };
  return jwt;
}

function buildRequest(topic, token, { title, body, link, badge }) {
  const aps = { alert: { title, body }, sound: "default" };
  if (badge !== undefined && badge !== null) aps.badge = badge;
  return {
    path: `/3/device/${token}`,
    headers: { "apns-topic": topic, "apns-push-type": "alert", "apns-priority": "10" },
    body: JSON.stringify({ aps, ...(link ? { link } : {}) }),
  };
}

function isDeadToken(status, reason) {
  return status === 410 || (status === 400 && DEAD_REASONS.has(reason));
}

function readKey(value) {
  if (value.includes("BEGIN PRIVATE KEY")) return value.replace(/\\n/g, "\n");
  return fs.readFileSync(value, "utf8");
}

function configured(env = process.env) {
  return Boolean(env.APNS_KEY_PATH && env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_TOPIC);
}

// One HTTP/2 session per host, reused and reopened when Apple closes it.
const sessions = new Map();
function session(host) {
  const cur = sessions.get(host);
  if (cur && !cur.closed && !cur.destroyed) return cur;
  const s = http2.connect(host);
  const drop = () => { if (sessions.get(host) === s) sessions.delete(host); };
  s.on("error", drop);
  s.on("close", drop);
  s.unref();
  sessions.set(host, s);
  return s;
}

// Real transport: ({ path, headers, body }) -> { status, reason }. Rejects on network errors.
function send(req, env = process.env) {
  const host = env.APNS_HOST || DEFAULT_HOST;
  const jwt = buildJwt({ key: readKey(env.APNS_KEY_PATH), keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID });
  return new Promise((resolve, reject) => {
    let r;
    try {
      r = session(host).request({
        ":method": "POST",
        ":path": req.path,
        authorization: `bearer ${jwt}`,
        "content-type": "application/json",
        ...req.headers,
      });
    } catch (err) {
      reject(err);
      return;
    }
    let status = 0;
    const chunks = [];
    r.setTimeout(10_000, () => r.close(http2.constants.NGHTTP2_CANCEL));
    r.on("response", (h) => { status = Number(h[":status"]); });
    r.on("data", (c) => chunks.push(c));
    r.on("error", reject);
    r.on("close", () => {
      if (status === 0) return reject(new Error("APNs: connection closed without response"));
      let reason = null;
      try { reason = JSON.parse(Buffer.concat(chunks).toString() || "{}").reason ?? null; } catch { /* empty body */ }
      resolve({ status, reason });
    });
    r.end(req.body);
  });
}

module.exports = { buildJwt, buildRequest, isDeadToken, configured, send };
