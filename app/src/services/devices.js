// Installed mobile apps (design-aplicatii-mobile.md): one row per device. iOS rows hold the APNs token; Android rows
// hold a server-generated ntfy topic plus the sha256 of a heartbeat secret (the secret itself is returned once).
const crypto = require("crypto");
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan } = require("../domain/policy");

const PLATFORMS = ["ios", "android"];
const APP_VERSION_MAX = 40;
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const nowIso = () => new Date().toISOString();

function appVersion(v) {
  if (v === undefined || v === null || v === "") return null;
  const s = String(v).trim();
  if (s.length > APP_VERSION_MAX) throw new DomainError("INVALID", "Versiune de aplicație invalidă.");
  return s;
}

const enabled = (v) => (v === undefined ? 1 : v ? 1 : 0);

function register(actor, data) {
  const { platform, token, app_version, push_enabled } = data || {};
  if (!PLATFORMS.includes(platform)) throw new DomainError("INVALID", "Platformă invalidă (ios sau android).");
  assertCan(actor, "devices.manage", { member_id: actor.id });
  const version = appVersion(app_version);
  const pushOn = enabled(push_enabled);

  if (platform === "ios") {
    const t = typeof token === "string" ? token.trim().toLowerCase() : "";
    if (!t || t.length > 200 || !/^[0-9a-f]+$/.test(t)) throw new DomainError("INVALID", "Token de dispozitiv invalid.");
    // A token belongs to one phone: re-registering moves it to whoever is logged in there now.
    const row = db.prepare(`
      INSERT INTO devices (member_id, platform, token, app_version, push_enabled, last_seen_at) VALUES (?, 'ios', ?, ?, ?, ?)
      ON CONFLICT(token) DO UPDATE SET member_id = excluded.member_id, app_version = excluded.app_version,
        push_enabled = excluded.push_enabled, last_seen_at = excluded.last_seen_at
      RETURNING id`).get(actor.id, t, version, pushOn, nowIso());
    return { id: row.id, platform };
  }

  const topic = "cro_" + crypto.randomBytes(24).toString("base64url");
  const secret = crypto.randomBytes(32).toString("base64url");
  // No public ntfy URL: the app can't listen, so the row must never count as reachable (the app re-registers later).
  const ntfyUrl = process.env.NTFY_PUBLIC_URL || null;
  const id = db.prepare("INSERT INTO devices (member_id, platform, token, secret_hash, app_version, push_enabled, last_seen_at) VALUES (?, 'android', ?, ?, ?, ?, ?)")
    .run(actor.id, topic, sha256(secret), version, ntfyUrl ? pushOn : 0, nowIso()).lastInsertRowid;
  return { id, platform, topic, ntfy_url: ntfyUrl, secret };
}

function ownDevice(actor, id) {
  const device = db.prepare("SELECT * FROM devices WHERE id = ?").get(id);
  if (!device) throw new DomainError("NOT_FOUND", "Dispozitiv negăsit.");
  assertCan(actor, "devices.manage", { member_id: device.member_id }, "Poți gestiona doar dispozitivele tale.");
  return device;
}

function update(actor, id, data) {
  const device = ownDevice(actor, id);
  const { push_enabled, app_version } = data || {};
  const pushOn = push_enabled === undefined ? device.push_enabled : enabled(push_enabled);
  const version = app_version === undefined ? device.app_version : appVersion(app_version);
  db.prepare("UPDATE devices SET push_enabled = ?, app_version = ? WHERE id = ?").run(pushOn, version, device.id);
}

function remove(actor, id) {
  const device = ownDevice(actor, id);
  db.prepare("DELETE FROM devices WHERE id = ?").run(device.id);
}

// The app calls this on resume: an iOS device unseen for PUSH_DEVICE_IDLE_MS stops being pushed to. Android rows are
// left alone: their freshness comes only from the heartbeat (an open app says nothing about the ntfy listener).
function touch(actor, id) {
  const device = ownDevice(actor, id);
  db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ? AND platform = 'ios'").run(nowIso(), device.id);
}

// Android "still connected" signal, authenticated only by the device secret (no session).
function heartbeat(secret) {
  if (!secret || typeof secret !== "string") return false;
  return db.prepare("UPDATE devices SET last_seen_at = ? WHERE platform = 'android' AND secret_hash = ?")
    .run(nowIso(), sha256(secret)).changes > 0;
}

function removeAllForMember(memberId) {
  db.prepare("DELETE FROM devices WHERE member_id = ?").run(memberId);
}

function forMember(memberId) {
  return db.prepare("SELECT * FROM devices WHERE member_id = ? ORDER BY id").all(memberId);
}

// A token APNs rejected for good (uninstalled app, expired token).
function markDead(id) {
  db.prepare("DELETE FROM devices WHERE id = ?").run(id);
}

// App icon badge: unread notifications + assignments still to do / redo (the home "Temele mele" card).
function badgeCount(memberId) {
  const actor = db.prepare("SELECT * FROM members WHERE id = ?").get(memberId);
  if (!actor) return 0;
  // Lazy: notifications/home pull in most services, and the push senders will require this module.
  const { unreadCount } = require("./notifications");
  const { myOpenAssignments } = require("./home");
  return unreadCount(memberId) + myOpenAssignments(actor).length;
}

module.exports = { register, update, remove, touch, heartbeat, removeAllForMember, forMember, markDead, badgeCount };
