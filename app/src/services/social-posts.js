// Calendar de postări (docs/design-program-lucru.md §2): the Media team's planned social media posts, their
// responsible members, a „responsabil de platformă” per platform, manual metrics at 48h / 7d and reminders
// (in-app + push only, never WhatsApp). Platforms, statuses and limits live in rules.POSTS.
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const { POSTS, normalizeSubmissionLink } = require("../domain/rules");
const time = require("../domain/time");
const { deliver } = require("./delivery");

const LINK = "/outreach?tab=postari";
const EDIT_MSG = "Doar echipa Media (Departamentul Non-Tehnic), responsabilii postării și conducerea pot modifica postările.";
const DAY_MS = 86400000;

function fmtLocal(iso) {
  const { date, time: t } = time.utcToBucharest(Date.parse(iso));
  const [, m, d] = date.split("-");
  return `${d}.${m} ${t}`;
}

function platformOwners() {
  const rows = db.prepare(`SELECT o.platform, o.member_id, m.full_name AS name FROM social_platform_owners o
    LEFT JOIN members m ON m.id = o.member_id`).all();
  return Object.fromEntries(rows.filter((r) => r.member_id).map((r) => [r.platform, { id: r.member_id, name: r.name }]));
}

function ownersOf(postIds) {
  const out = new Map(postIds.map((id) => [id, []]));
  if (!postIds.length) return out;
  const rows = db.prepare(`SELECT o.post_id, m.id, m.full_name AS name FROM social_post_owners o JOIN members m ON m.id = o.member_id
    WHERE o.post_id IN (${postIds.map(() => "?").join(",")}) ORDER BY m.full_name COLLATE NOCASE`).all(...postIds);
  for (const r of rows) out.get(r.post_id).push({ id: r.id, name: r.name });
  return out;
}

function metricsOf(postIds) {
  const out = new Map(postIds.map((id) => [id, { "48h": null, "7d": null }]));
  if (!postIds.length) return out;
  const rows = db.prepare(`SELECT * FROM social_post_metrics WHERE post_id IN (${postIds.map(() => "?").join(",")})`).all(...postIds);
  for (const r of rows) out.get(r.post_id)[r.checkpoint] = Object.fromEntries(POSTS.metrics.map((k) => [k, r[k]]));
  return out;
}

const splitTags = (s) => String(s || "").split(",").map((t) => t.trim()).filter(Boolean);

// Checkpoints whose time has come for a published post and that have no numbers yet.
function metricsDue(row, metrics, nowMs) {
  if (row.status !== "publicat" || !row.published_at) return [];
  const pub = Date.parse(row.published_at);
  return Object.entries(POSTS.checkpoints).filter(([cp, h]) => nowMs >= pub + h * 3600000 && !metrics[cp]).map(([cp]) => cp);
}

function decorateAll(actor, rows, nowMs = Date.now()) {
  const ids = rows.map((r) => r.id);
  const owners = ownersOf(ids);
  const metrics = metricsOf(ids);
  const pOwners = platformOwners();
  return rows.map((r) => {
    const o = owners.get(r.id);
    const target = { owner_ids: o.map((x) => x.id), platform_owner_id: pOwners[r.platform] ? pOwners[r.platform].id : null };
    const tags = splitTags(r.tags);
    return {
      id: r.id, title: r.title, platform: r.platform, platform_label: POSTS.platforms[r.platform] || r.platform,
      format: r.format, planned_at: r.planned_at, hook: r.hook, script: r.script,
      status: r.status, status_label: POSTS.statuses[r.status] || r.status, link: r.link, published_at: r.published_at,
      tags, is_example: tags.includes(POSTS.exampleTag),
      owners: o, owner_ids: target.owner_ids, platform_owner: pOwners[r.platform] || null,
      metrics: metrics.get(r.id), metrics_due: metricsDue(r, metrics.get(r.id), nowMs),
      created_by: r.created_by, created_at: r.created_at, updated_at: r.updated_at,
      can_edit: can(actor, "posts.edit", target),
    };
  });
}

function requireRow(id) {
  const r = db.prepare("SELECT * FROM social_posts WHERE id = ?").get(id);
  if (!r) throw new DomainError("NOT_FOUND", "Postare negăsită.");
  return r;
}

function meta(actor) {
  assertCan(actor, "posts.view", null, "Calendarul de postări îl văd membrii activi.");
  return {
    platforms: POSTS.platforms, statuses: POSTS.statuses, formats: POSTS.formats, metrics: POSTS.metrics,
    checkpoints: Object.keys(POSTS.checkpoints), example_tag: POSTS.exampleTag,
    can_edit: can(actor, "posts.edit"), can_manage_owners: can(actor, "posts.manage_owners"),
  };
}

// filters: from / to (YYYY-MM-DD, Bucharest days, on planned_at; ideas without a date are left out when a range is
// given), status, platform, mine (the actor is responsible).
function list(actor, { from, to, status, platform, mine } = {}) {
  assertCan(actor, "posts.view", null, "Calendarul de postări îl văd membrii activi.");
  const where = [], params = [];
  if (from || to) where.push("planned_at IS NOT NULL");
  if (from) { where.push("planned_at >= ?"); params.push(new Date(time.bucharestToUtcMs(String(from), "00:00")).toISOString()); }
  if (to) { where.push("planned_at < ?"); params.push(new Date(time.bucharestToUtcMs(time.addDays(String(to), 1), "00:00")).toISOString()); }
  if (status) { where.push("status = ?"); params.push(status); }
  if (platform) { where.push("platform = ?"); params.push(platform); }
  if (mine && mine !== "0") { where.push("id IN (SELECT post_id FROM social_post_owners WHERE member_id = ?)"); params.push(actor.id); }
  const rows = db.prepare(`SELECT * FROM social_posts ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY planned_at IS NULL, planned_at, id`).all(...params);
  return decorateAll(actor, rows);
}

function get(actor, id) {
  assertCan(actor, "posts.view", null, "Calendarul de postări îl văd membrii activi.");
  return decorateAll(actor, [requireRow(id)])[0];
}

function text(v, max, label) {
  if (v == null) return null;
  const s = String(v).trim();
  if (s.length > max) throw new DomainError("INVALID", `${label} are maximum ${max} de caractere.`);
  return s || null;
}

function validate(data, cur) {
  const pick = (k) => (data[k] !== undefined ? data[k] : cur ? cur[k] : undefined);
  const title = text(pick("title"), POSTS.titleMax, "Ideea / titlul");
  if (!title) throw new DomainError("INVALID", "Scrie ideea postării.");
  const platform = pick("platform");
  if (!POSTS.platforms[platform]) throw new DomainError("INVALID", "Alege platforma.");
  const status = pick("status") || "idee";
  if (!POSTS.statuses[status]) throw new DomainError("INVALID", "Status invalid.");
  let plannedAt = pick("planned_at");
  if (plannedAt === "" || plannedAt == null) plannedAt = null;
  else if (data.planned_at !== undefined) {
    plannedAt = time.toUtcIso(plannedAt);
    if (!plannedAt) throw new DomainError("INVALID", "Data și ora planificate sunt invalide.");
  }
  const rawLink = pick("link");
  const link = rawLink == null || String(rawLink).trim() === "" ? null : normalizeSubmissionLink(rawLink);
  const tags = splitTags(text(pick("tags") == null ? "" : (Array.isArray(pick("tags")) ? pick("tags").join(",") : pick("tags")), POSTS.tagsMax, "Etichetele"))
    .map((t) => t.toLowerCase());
  return {
    title, platform, status, planned_at: plannedAt, link,
    format: text(pick("format"), POSTS.formatMax, "Formatul"),
    hook: text(pick("hook"), POSTS.textMax, "Hook-ul"),
    script: text(pick("script"), POSTS.textMax, "Scriptul / descrierea"),
    tags: tags.length ? [...new Set(tags)].join(", ") : null,
  };
}

function parseOwners(ids) {
  if (ids == null) return null;
  if (!Array.isArray(ids)) throw new DomainError("INVALID", "Responsabilii trebuie trimiși ca listă.");
  const uniq = [...new Set(ids.map(Number))];
  if (uniq.some((x) => !Number.isInteger(x))) throw new DomainError("INVALID", "Responsabil invalid.");
  if (uniq.length > POSTS.maxOwners) throw new DomainError("INVALID", `Cel mult ${POSTS.maxOwners} responsabili pe postare.`);
  for (const id of uniq) {
    const m = db.prepare("SELECT status FROM members WHERE id = ?").get(id);
    if (!m) throw new DomainError("NOT_FOUND", "Membru negăsit.");
    if (m.status !== "activ") throw new DomainError("INVALID", "Responsabilii trebuie să fie membri activi.");
  }
  return uniq;
}

function setOwnersRows(postId, ownerIds) {
  db.prepare("DELETE FROM social_post_owners WHERE post_id = ?").run(postId);
  const ins = db.prepare("INSERT INTO social_post_owners (post_id, member_id) VALUES (?, ?)");
  for (const id of ownerIds) ins.run(postId, id);
}

// The people to remind about a post: its responsible members + its platform's owner.
function recipients(postId, platform) {
  const ids = db.prepare("SELECT member_id FROM social_post_owners WHERE post_id = ?").all(postId).map((r) => r.member_id);
  const po = platformOwners()[platform];
  if (po) ids.push(po.id);
  return [...new Set(ids)];
}

function notifyNewOwners(actor, row, ids) {
  for (const id of ids) {
    if (id === actor.id) continue;
    deliver(id, { type: "posts", title: `Ești responsabil de o postare: ${row.title}`,
      body: `${POSTS.platforms[row.platform]}${row.planned_at ? ` · ${fmtLocal(row.planned_at)}` : ""}`, link: `${LINK}&post=${row.id}` });
  }
}

function create(actor, data) {
  assertCan(actor, "posts.edit", null, EDIT_MSG);
  const d = data || {};
  const v = validate(d, null);
  const owners = parseOwners(d.owner_ids) || [];
  const id = db.transaction(() => {
    const newId = db.prepare(`INSERT INTO social_posts (title, platform, format, planned_at, hook, script, status, link, published_at, tags, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(v.title, v.platform, v.format, v.planned_at, v.hook, v.script, v.status, v.link,
      v.status === "publicat" ? new Date().toISOString() : null, v.tags, actor.id).lastInsertRowid;
    setOwnersRows(newId, owners);
    return newId;
  })();
  const row = requireRow(id);
  notifyNewOwners(actor, row, owners);
  return decorateAll(actor, [row])[0];
}

function editTarget(row) {
  const po = platformOwners()[row.platform];
  return { owner_ids: db.prepare("SELECT member_id FROM social_post_owners WHERE post_id = ?").all(row.id).map((r) => r.member_id), platform_owner_id: po ? po.id : null };
}

function update(actor, id, data) {
  const cur = requireRow(id);
  assertCan(actor, "posts.edit", editTarget(cur), EDIT_MSG);
  const d = data || {};
  const v = validate(d, cur);
  const owners = parseOwners(d.owner_ids);
  const before = editTarget(cur).owner_ids;
  const publishedAt = v.status === "publicat" ? (cur.published_at || new Date().toISOString()) : null;
  const moved = v.planned_at !== cur.planned_at;
  const republished = publishedAt !== cur.published_at;
  db.transaction(() => {
    db.prepare(`UPDATE social_posts SET title = ?, platform = ?, format = ?, planned_at = ?, hook = ?, script = ?, status = ?, link = ?,
      published_at = ?, tags = ?, reminded = CASE WHEN ? THEN 0 ELSE reminded END,
      metrics_reminded_48h = CASE WHEN ? THEN 0 ELSE metrics_reminded_48h END, metrics_reminded_7d = CASE WHEN ? THEN 0 ELSE metrics_reminded_7d END,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
      .run(v.title, v.platform, v.format, v.planned_at, v.hook, v.script, v.status, v.link, publishedAt, v.tags,
        moved ? 1 : 0, republished ? 1 : 0, republished ? 1 : 0, cur.id);
    if (owners) setOwnersRows(cur.id, owners);
  })();
  const row = requireRow(cur.id);
  if (owners) notifyNewOwners(actor, row, owners.filter((x) => !before.includes(x)));
  return decorateAll(actor, [row])[0];
}

function remove(actor, id) {
  const cur = requireRow(id);
  assertCan(actor, "posts.edit", editTarget(cur), EDIT_MSG);
  db.prepare("DELETE FROM social_posts WHERE id = ?").run(cur.id);
  return { ok: true };
}

// The seeded example ideas (tag „exemplu”), in one go.
function removeExamples(actor) {
  assertCan(actor, "posts.edit", null, EDIT_MSG);
  const ids = db.prepare("SELECT id, tags FROM social_posts").all().filter((r) => splitTags(r.tags).map((t) => t.toLowerCase()).includes(POSTS.exampleTag)).map((r) => r.id);
  const del = db.prepare("DELETE FROM social_posts WHERE id = ?");
  db.transaction(() => ids.forEach((x) => del.run(x)))();
  return { deleted: ids.length };
}

// values: { views, likes, shares, saves, comments, follows } - whole numbers ≥ 0, empty = unknown.
function saveMetrics(actor, id, checkpoint, values) {
  const cur = requireRow(id);
  assertCan(actor, "posts.edit", editTarget(cur), EDIT_MSG);
  if (!POSTS.checkpoints[checkpoint]) throw new DomainError("INVALID", "Momentul măsurării e 48h sau 7d.");
  if (cur.status !== "publicat") throw new DomainError("INVALID", "Metricile se trec după ce postarea e publicată.");
  const v = values || {};
  const nums = POSTS.metrics.map((k) => {
    if (v[k] === undefined || v[k] === null || v[k] === "") return null;
    const n = Number(v[k]);
    if (!Number.isInteger(n) || n < 0 || n > 1e10) throw new DomainError("INVALID", "Metricile sunt numere întregi, pozitive.");
    return n;
  });
  if (nums.every((n) => n == null)) {
    db.prepare("DELETE FROM social_post_metrics WHERE post_id = ? AND checkpoint = ?").run(cur.id, checkpoint);
  } else {
    db.prepare(`INSERT INTO social_post_metrics (post_id, checkpoint, ${POSTS.metrics.join(", ")}, recorded_by) VALUES (?, ?, ${POSTS.metrics.map(() => "?").join(", ")}, ?)
      ON CONFLICT(post_id, checkpoint) DO UPDATE SET ${POSTS.metrics.map((k) => `${k} = excluded.${k}`).join(", ")},
      recorded_by = excluded.recorded_by, recorded_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(cur.id, checkpoint, ...nums, actor.id);
  }
  return decorateAll(actor, [requireRow(cur.id)])[0];
}

function owners(actor) {
  assertCan(actor, "posts.view", null, "Calendarul de postări îl văd membrii activi.");
  const po = platformOwners();
  return {
    can_manage: can(actor, "posts.manage_owners"),
    platforms: Object.entries(POSTS.platforms).map(([key, label]) => ({ platform: key, label, owner: po[key] || null })),
  };
}

function setOwner(actor, platform, memberId) {
  assertCan(actor, "posts.manage_owners", null, "Responsabilii de platformă îi numesc Team Leader-ul, Co-Leader-ul și Șeful Departamentului Non-Tehnic.");
  if (!POSTS.platforms[platform]) throw new DomainError("INVALID", "Platformă necunoscută.");
  const id = memberId == null || memberId === "" ? null : Number(memberId);
  if (id != null) {
    const m = db.prepare("SELECT status FROM members WHERE id = ?").get(id);
    if (!m) throw new DomainError("NOT_FOUND", "Membru negăsit.");
    if (m.status !== "activ") throw new DomainError("INVALID", "Responsabilul trebuie să fie membru activ.");
  }
  db.prepare(`INSERT INTO social_platform_owners (platform, member_id, updated_by) VALUES (?, ?, ?)
    ON CONFLICT(platform) DO UPDATE SET member_id = excluded.member_id, updated_by = excluded.updated_by,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(platform, id, actor.id);
  if (id && id !== actor.id) {
    deliver(id, { type: "posts", title: `Ești responsabil de platforma ${POSTS.platforms[platform]}`, body: "Vezi în Calendar → Postări ce urmează.", link: LINK });
  }
  return owners(actor);
}

// „De urmărit”: for the platforms the actor owns + the posts they are responsible for — what is coming in the next
// 7 days and is not yet scheduled/published (late ones included), and published posts whose metrics are due.
function overview(actor, nowMs = Date.now()) {
  assertCan(actor, "posts.view", null, "Calendarul de postări îl văd membrii activi.");
  const po = platformOwners();
  const myPlatforms = Object.keys(po).filter((p) => po[p].id === actor.id);
  const rows = db.prepare(`SELECT * FROM social_posts WHERE platform IN (${myPlatforms.map(() => "?").join(",") || "''"})
    OR id IN (SELECT post_id FROM social_post_owners WHERE member_id = ?) ORDER BY planned_at IS NULL, planned_at, id`).all(...myPlatforms, actor.id);
  const posts = decorateAll(actor, rows, nowMs);
  const horizon = nowMs + 7 * DAY_MS;
  return {
    platforms: myPlatforms.map((p) => ({ platform: p, label: POSTS.platforms[p] })),
    due: posts.filter((p) => p.planned_at && Date.parse(p.planned_at) <= horizon && !["programat", "publicat"].includes(p.status)),
    metrics_due: posts.filter((p) => p.metrics_due.length),
  };
}

// Scheduler tick (reminder-scheduler.js): reminders before a planned post and for metrics after publishing.
function runReminders(now = new Date()) {
  const nowMs = now.getTime();
  const upcoming = db.prepare("SELECT * FROM social_posts WHERE reminded = 0 AND status != 'publicat' AND planned_at IS NOT NULL").all()
    .filter((p) => { const t = Date.parse(p.planned_at); return t > nowMs && t - nowMs <= POSTS.reminderHours * 3600000; });
  for (const p of upcoming) {
    for (const id of recipients(p.id, p.platform)) {
      deliver(id, { type: "posts", title: `Postare planificată: ${p.title}`,
        body: `${POSTS.platforms[p.platform]} · ${fmtLocal(p.planned_at)} · status: ${POSTS.statuses[p.status]}`, link: `${LINK}&post=${p.id}` });
    }
    db.prepare("UPDATE social_posts SET reminded = 1 WHERE id = ?").run(p.id);
  }
  const published = db.prepare("SELECT * FROM social_posts WHERE status = 'publicat' AND published_at IS NOT NULL AND (metrics_reminded_48h = 0 OR metrics_reminded_7d = 0)").all();
  for (const p of published) {
    const pub = Date.parse(p.published_at);
    const metrics = metricsOf([p.id]).get(p.id);
    for (const [cp, hours] of Object.entries(POSTS.checkpoints)) {
      const flag = `metrics_reminded_${cp}`;
      if (p[flag] || nowMs < pub + hours * 3600000) continue;
      // A checkpoint already overtaken by the next one (e.g. published long ago) is only marked, not sent.
      const later = Object.values(POSTS.checkpoints).some((h) => h > hours && nowMs >= pub + h * 3600000);
      if (!metrics[cp] && !later) {
        for (const id of recipients(p.id, p.platform)) {
          deliver(id, { type: "posts", title: `Trece metricile la ${cp}: ${p.title}`, body: `${POSTS.platforms[p.platform]} — vizualizări, like-uri, distribuiri, salvări, comentarii, urmăritori.`, link: `${LINK}&post=${p.id}` });
        }
      }
      db.prepare(`UPDATE social_posts SET ${flag} = 1 WHERE id = ?`).run(p.id);
    }
  }
  return { upcoming: upcoming.length };
}

module.exports = { meta, list, get, create, update, remove, removeExamples, saveMetrics, owners, setOwner, overview, runReminders };
