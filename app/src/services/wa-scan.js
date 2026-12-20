// Nightly reading of the team's WhatsApp groups (docs/design-citire-grupuri.md): once a night (03:30 Europe/Bucharest, from the
// reminder scheduler) one AI call per tracked group that has new, non-trivial human messages; what it finds is added to the
// platform when clear and complete, otherwise kept as a proposal for a leader. Nothing is ever edited or deleted because of a
// message; nothing is sent to WhatsApp; the only notification is the 08:00 digest to the active Team Leader / Co-Leader.
// Items are created without an actor (created_by NULL) and carry their source in their own text ("din grupul X, 12.12").
const db = require("../db");
const rules = require("../domain/rules");
const { DomainError } = require("../domain/errors");
const { assertCan } = require("../domain/policy");
const { utcToBucharest, addDays, bucharestToUtcMs } = require("../domain/time");
const aiPolicy = require("../domain/ai-policy");
const aiUsage = require("./ai-usage");
const audience = require("./audience");
const { deliver } = require("./delivery");
const x = require("./wa-scan-extract");

const L = rules.WA_SCAN;
const DIGEST_LINK = "/admin?vedere=noapte";
const nowIso = () => new Date().toISOString();

const enabled = () => !/^(0|false|off|no)$/i.test(String(process.env.WA_SCAN_ENABLED == null ? "1" : process.env.WA_SCAN_ENABLED).trim());
const scanModel = () => process.env.WA_SCAN_MODEL || L.defaultModel;

// ─── the model call ─────────────────────────────────────────────────────────────────────────────

// Exposed as `module.exports.callModel` so tests replace it - the real SDK never runs in tests.
// -> { text, usage, cost, model }; text null = every provider failed.
async function callModel(prompt) {
  const { complete } = require("../ai/complete");
  return complete({ system: x.SYSTEM_PROMPT, prompt, maxTokens: L.maxOutputTokens, agentDir: "crocoai-agent-wa-scan", model: scanModel() });
}

// ─── what already exists (shown to the model, and the base of the code-side deduplication) ─────────

// Titles/dates of what is already in the platform + earlier scan items (cancelled and dismissed ones too: not to be re-added).
function loadKnown(now) {
  const today = utcToBucharest(now).date;
  const events = db.prepare("SELECT title, start_time FROM events WHERE start_time >= ? ORDER BY start_time").all(new Date(bucharestToUtcMs(addDays(today, -1), "00:00")).toISOString())
    .map((e) => ({ text: x.stripSource(e.title), date: utcToBucharest(Date.parse(e.start_time)).date }));
  const tasks = db.prepare("SELECT title FROM tasks WHERE status = 'pending' OR created_at >= ?").all(new Date(now - 14 * 86400000).toISOString())
    .map((t) => ({ text: x.stripSource(t.title) }));
  const links = db.prepare("SELECT title, url FROM resources WHERE kind = 'link'").all();
  const contacts = db.prepare("SELECT person_name, organization FROM stem_contacts").all().map((c) => [c.person_name, c.organization].filter(Boolean).join(", "));
  const sponsors = db.prepare("SELECT company FROM sponsors").all().map((s) => s.company);
  const known = { event: events, task: tasks, link: links.map((r) => x.normalizeUrl(r.url)), contact: contacts, sponsor: sponsors };
  for (const r of db.prepare("SELECT kind, dedup_text, data FROM wa_scan_items").all()) {
    if (r.kind === "event") known.event.push({ text: r.dedup_text.replace(/^\S+ /, ""), date: r.dedup_text.split(" ")[0] });
    else if (r.kind === "task") known.task.push({ text: r.dedup_text });
    else known[r.kind].push(r.dedup_text);
  }
  const cap = (a) => a.slice(-L.contextItems);
  const existing = {
    event: cap(events).map((e) => `${x.dm(e.date)} ${e.text}`.slice(0, 100)),
    task: cap(tasks).map((t) => t.text.slice(0, 100)),
    link: cap(links).map((r) => r.title.slice(0, 100)),
    contact: cap(contacts).map((c) => c.slice(0, 100)),
    sponsor: cap(sponsors).map((c) => c.slice(0, 100)),
  };
  return { known, existing, today };
}

// ─── one group ──────────────────────────────────────────────────────────────────────────────────

function cursorOf(groupId) {
  return db.prepare("SELECT * FROM wa_scan_groups WHERE group_id = ?").get(groupId) || null;
}

function saveGroupState(groupId, { lastMessageId, status, error = null }, now) {
  db.prepare(`INSERT INTO wa_scan_groups (group_id, last_message_id, last_scanned_at, last_status, last_error) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(group_id) DO UPDATE SET last_message_id = COALESCE(excluded.last_message_id, last_message_id),
      last_scanned_at = excluded.last_scanned_at, last_status = excluded.last_status, last_error = excluded.last_error`)
    .run(groupId, lastMessageId == null ? null : lastMessageId, new Date(now).toISOString(), status, error);
}

// Human messages of the group after the cursor (first time: the last 24 h; never older than 72 h).
function newMessages(groupId, cursor, now) {
  const since = new Date(now - (cursor && cursor.last_message_id != null ? L.maxLookbackHours : L.firstLookbackHours) * 3600 * 1000).toISOString();
  return db.prepare(`SELECT id, sender_phone, sender_name, body, created_at FROM messages
    WHERE chat_id = ? AND is_group = 1 AND from_me = 0 AND id > ? AND created_at >= ? ORDER BY id`)
    .all(groupId, cursor && cursor.last_message_id != null ? cursor.last_message_id : 0, since);
}

function membersByPhone() {
  return new Map(db.prepare("SELECT * FROM members WHERE phone IS NOT NULL").all().map((m) => [m.phone, m]));
}

// -> { outcome: "nimic_nou"|"banal"|"ok"|"buget", added, proposed, called }. Throws when the group fails (cursor untouched).
async function scanGroup(group, { runId, manual, now, state }) {
  const cursor = cursorOf(group.group_id);
  const rows = newMessages(group.group_id, cursor, now);
  if (!rows.length) return { outcome: "nimic_nou", added: 0, proposed: 0, called: false };
  // A group never read before that fails (or waits for the budget) keeps a baseline just before its first unread message, so the
  // next attempt still reads it instead of looking back 24 h from a later night. It skips nothing: it sits BEFORE the first message.
  const baseline = cursor && cursor.last_message_id != null ? null : rows[0].id - 1;

  const tr = x.buildTranscript(rows, state.membersByPhone);
  if (!tr.lines.length || tr.trivial) { // nothing worth a call: the messages count as read
    saveGroupState(group.group_id, { lastMessageId: tr.lastId, status: "banal" }, now);
    return { outcome: "banal", added: 0, proposed: 0, called: false };
  }

  const ctx = loadKnown(now);
  const activeMembers = state.activeMembers;
  const prompt = x.buildPrompt({
    today: ctx.today, groupName: group.name, memberNames: activeMembers.map((m) => m.full_name),
    senderLabels: [...tr.senders.values()].map((s) => s.label), existing: ctx.existing, lines: tr.lines,
    nonce: require("crypto").randomBytes(6).toString("hex"),
  });

  // The global daily token budget is shared with the chat: past it, the reading waits for tomorrow.
  const used = aiUsage.todayUsage(0, new Date(now)).globalTokensToday;
  if (used + Math.ceil((x.SYSTEM_PROMPT.length + prompt.length) / 3) > aiPolicy.dailyTokenBudget()) {
    saveGroupState(group.group_id, { lastMessageId: baseline, status: "buget" }, now);
    return { outcome: "buget", added: 0, proposed: 0, called: false };
  }

  let rawItems;
  try {
    const reply = await module.exports.callModel(prompt);
    if (reply && (reply.usage || reply.cost)) {
      aiUsage.record({ member: null, channel: "wa_scan", model: reply.model, usage: reply.usage, cost_usd: reply.cost, tool_calls: 0 });
    }
    if (!reply || !reply.text) throw new Error("niciun furnizor AI nu a răspuns");
    rawItems = x.parseReply(reply.text);
  } catch (err) {
    err.baseline = baseline;
    throw err;
  }

  const decideCtx = {
    today: ctx.today, nowMs: now, senders: tr.senders, urls: x.urlIndex(tr.bodies), activeMembers, known: ctx.known,
  };
  const sourceDay = tr.lastDate || ctx.today;
  let added = 0, proposed = 0;

  // Items + cursor in ONE transaction: a crash can neither duplicate items nor lose the cursor.
  db.transaction(() => {
    for (const raw of rawItems.slice(0, L.maxItemsPerGroup * 2)) {
      if (added + proposed >= L.maxItemsPerGroup) break;
      const d = x.decide(raw, decideCtx);
      if (d.decision === "reject") continue;
      const sourceDate = d.fields.source_date || sourceDay;
      const item = { runId, group, d, sourceDate, manual, now };
      if (d.decision === "add") { insertAdded(item); added += 1; }
      else { insertProposal(item); proposed += 1; }
      remember(decideCtx.known, d, sourceDate); // the same thing twice in one answer is added once
    }
    saveGroupState(group.group_id, { lastMessageId: tr.lastId, status: "ok" }, now);
  })();
  return { outcome: "ok", added, proposed, called: true };
}

function remember(known, d, date) {
  if (d.kind === "event") known.event.push({ text: d.title, date: d.fields.date || date });
  else if (d.kind === "task") known.task.push({ text: d.title });
  else if (d.kind === "link") known.link.push(d.key);
  else known[d.kind].push(d.key);
}

// ─── creating what was found ────────────────────────────────────────────────────────────────────

const TABLE = { event: "events", task: "tasks", link: "resources", contact: "stem_contacts", sponsor: "sponsors" };
const rowOf = (kind, id) => db.prepare(`SELECT * FROM ${TABLE[kind]} WHERE id = ?`).get(id);

// What the automatic reading creates: no actor (created_by NULL), the source in the item's own text, events without reminders.
function createAuto(kind, f, group, sourceDate) {
  const g = group.name;
  const srcLong = `Din grupul ${x.groupLabel(g)}, ${x.dmy(sourceDate)}`;
  if (kind === "event") {
    return require("./events").insertEvent(null, { title: x.withSource(f.title, g, sourceDate, 200), location: f.location,
      start_time: f.start_time, type: "eveniment" }, { noReminders: true }).id;
  }
  if (kind === "task") {
    return require("./tasks").insertTask({ createdBy: null, assigneeId: f.assignee_id, title: x.withSource(f.title, g, sourceDate, rules.TASK_TITLE_MAX),
      due_date: f.due_date }).id;
  }
  if (kind === "link") {
    return require("./resources").insertLink(null, { category: f.category, title: f.title,
      description: `${f.description ? f.description + " - " : ""}${srcLong}`, url: f.url }).id;
  }
  if (kind === "contact") {
    return require("./outreach").insertContact(null, { person_name: f.person, organization: f.organization, field: f.field,
      learned: `${f.learned ? f.learned + " " : ""}(${srcLong.charAt(0).toLowerCase()}${srcLong.slice(1)})`, interaction_dates: [sourceDate] }).id;
  }
  return require("./sponsors").insertSponsor(null, null, { company: f.company, contact_person: f.contact_person,
    notes: `${srcLong}.${f.note ? " " + f.note : ""}`, status: "de_contactat" });
}

function insertItem({ runId, group, d, sourceDate, now }, status, extra = {}) {
  return db.prepare(`INSERT INTO wa_scan_items (run_id, group_id, group_name, kind, status, title, data, reason, source_date, dedup_text,
      ref_type, ref_id, ref_snapshot, digested_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(runId, group.group_id, group.name, d.kind, status, d.title, JSON.stringify(d.fields), d.reason, sourceDate, d.key,
      extra.refType || null, extra.refId || null, extra.snapshot || null, extra.digested || null, new Date(now).toISOString());
}

function insertAdded(item) {
  const id = createAuto(item.d.kind, item.d.fields, item.group, item.sourceDate);
  insertItem(item, "added", { refType: TABLE[item.d.kind], refId: id, snapshot: JSON.stringify(rowOf(item.d.kind, id)),
    digested: item.manual ? nowIso() : null }); // a manual run is watched by the leader who started it: no morning digest
}

function insertProposal(item) {
  insertItem(item, "proposed", { digested: item.manual ? nowIso() : null });
}

// ─── a run ──────────────────────────────────────────────────────────────────────────────────────

let running = false;

function trackedGroups() {
  return db.prepare("SELECT group_id, name FROM wa_groups WHERE tracked = 1 ORDER BY name COLLATE NOCASE").all();
}

function activeMembersList() {
  return db.prepare("SELECT * FROM members WHERE status = 'activ' ORDER BY full_name").all();
}

// Reads every tracked group with news. A failing group never blocks the others; its cursor stays, so the next run retries it.
async function runScan({ mode = "auto", triggeredBy = null, now = Date.now() } = {}) {
  if (!enabled()) return { status: "off" };
  if (running) return { status: "running" };
  running = true;
  const day = utcToBucharest(now).date;
  const t0 = Date.now();
  const clock = () => new Date(now + (Date.now() - t0)).toISOString(); // the run's time (tests pass a fixed `now`)
  const runId = db.prepare("INSERT INTO wa_scan_runs (day, mode, triggered_by, started_at) VALUES (?, ?, ?, ?)")
    .run(day, mode, triggeredBy, new Date(now).toISOString()).lastInsertRowid;
  const sum = { groups_total: 0, groups_new: 0, groups_scanned: 0, groups_failed: 0, items_added: 0, items_proposed: 0 };
  let note = null;
  let status = "done";
  try {
    if (!require("../ai/providers").isConfigured()) {
      status = "no_ai";
      note = "Niciun furnizor AI configurat.";
    } else {
      const groups = trackedGroups();
      sum.groups_total = groups.length;
      const state = { membersByPhone: membersByPhone(), activeMembers: activeMembersList() };
      for (const g of groups) {
        try {
          const r = await scanGroup(g, { runId, manual: mode === "manual", now, state });
          if (r.outcome !== "nimic_nou") sum.groups_new += 1;
          if (r.called) sum.groups_scanned += 1;
          if (r.outcome === "buget") { status = "partial"; note = "Bugetul zilnic de tokeni a fost atins; grupurile rămase se citesc a doua zi."; }
          sum.items_added += r.added;
          sum.items_proposed += r.proposed;
        } catch (err) {
          sum.groups_failed += 1;
          sum.groups_new += 1;
          console.error(`[WA-SCAN] grup ${g.group_id}: ${err.message}`);
          saveGroupState(g.group_id, { lastMessageId: err.baseline == null ? null : err.baseline, status: "eșuat", error: String(err.message).slice(0, 200) }, now);
        }
      }
      if (sum.groups_failed) status = sum.groups_failed === sum.groups_new ? "failed" : "partial";
    }
  } catch (err) {
    status = "failed";
    note = String(err.message).slice(0, 200);
    console.error("[WA-SCAN]", err.message);
  } finally {
    db.prepare(`UPDATE wa_scan_runs SET status = ?, finished_at = ?, groups_total = ?, groups_new = ?, groups_scanned = ?, groups_failed = ?,
        items_added = ?, items_proposed = ?, note = ? WHERE id = ?`)
      .run(status, clock(), sum.groups_total, sum.groups_new, sum.groups_scanned, sum.groups_failed, sum.items_added, sum.items_proposed, note, runId);
    running = false;
  }
  console.log(`[WA-SCAN] ${mode} ${status}: ${Object.entries(sum).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  return { status, run_id: runId, ...sum };
}

// Scheduler (every tick, not awaited by it): the nightly run from RUN_AT, once per Bucharest day; groups that failed are retried
// after retryAfterMin, at most maxRunsPerDay runs a day. Everything it needs to survive a restart is in the database.
async function runNightlyIfDue(now = new Date()) {
  if (!enabled() || running) return null;
  const local = utcToBucharest(now.getTime());
  if (local.time < L.runAt) return null;
  const cutoff = new Date(now.getTime() - L.staleRunMin * 60000).toISOString();
  db.prepare("UPDATE wa_scan_runs SET status = 'failed', finished_at = ?, note = 'Întreruptă (repornire)' WHERE status = 'running' AND started_at < ?")
    .run(now.toISOString(), cutoff);
  const today = db.prepare("SELECT * FROM wa_scan_runs WHERE day = ? AND mode = 'auto' ORDER BY id").all(local.date);
  const last = today[today.length - 1];
  if (last) {
    if (last.status === "running") return null;
    const retry = last.groups_failed > 0 || last.status === "failed";
    if (!retry || last.status === "no_ai" || today.length >= L.maxRunsPerDay) return null;
    if (Date.parse(last.finished_at) > now.getTime() - L.retryAfterMin * 60000) return null;
  }
  return runScan({ mode: "auto", now: now.getTime() });
}

// ─── the 08:00 digest ───────────────────────────────────────────────────────────────────────────

// One in-app + push notification to each active Team Leader / Co-Leader (never WhatsApp), only if the nights left something to see.
async function sendDigestIfDue(now = new Date()) {
  if (!enabled() || utcToBucharest(now.getTime()).time < L.digestAt) return 0;
  const rows = db.prepare("SELECT id, status FROM wa_scan_items WHERE digested_at IS NULL AND status IN ('added','proposed')").all();
  if (!rows.length) return 0;
  const leaders = audience.activeLeaders();
  if (!leaders.length) return 0;
  const added = rows.filter((r) => r.status === "added").length;
  const proposed = rows.length - added;
  const parts = [];
  if (added) parts.push(`${added} ${added === 1 ? "adăugat automat" : "adăugate automat"}`);
  if (proposed) parts.push(`${proposed} ${proposed === 1 ? "propunere de verificat" : "propuneri de verificat"}`);
  const ids = rows.map((r) => r.id);
  db.prepare(`UPDATE wa_scan_items SET digested_at = ? WHERE id IN (${ids.map(() => "?").join(",")})`).run(now.toISOString(), ...ids);
  for (const l of leaders) {
    await deliver(l.id, { type: "wa_scan", title: "Din grupuri, peste noapte", body: parts.join(", "), link: DIGEST_LINK }); // no whatsappText: never WhatsApp
  }
  return leaders.length;
}

// ─── Admin: list, undo, approve, dismiss, run now ───────────────────────────────────────────────

const KIND_LABEL = { event: "Eveniment", task: "Task", link: "Link (Resurse)", contact: "Contact STEM", sponsor: "Sponsor potențial" };
const KIND_LINK = { event: "/calendar", task: "/teme?tab=taskuri", link: "/documente?tab=resurse", contact: "/outreach?tab=contacte", sponsor: "/outreach?tab=sponsori" };

function summaryOf(kind, f) {
  const ro = (d) => d.split("-").reverse().join(".");
  if (kind === "event") return [f.date ? ro(f.date) : "dată neclară", f.time || "oră neclară", f.location].filter(Boolean).join(" · ");
  if (kind === "task") return [f.assignee_name ? `pentru ${f.assignee_name}` : "fără persoană", f.due_date && `până la ${ro(f.due_date)}`].filter(Boolean).join(" · ");
  if (kind === "link") return f.url;
  if (kind === "contact") return [f.field, f.learned].filter(Boolean).join(" · ");
  return [f.contact_person && `contact: ${f.contact_person}`, f.note].filter(Boolean).join(" · ");
}

function present(r) {
  const f = JSON.parse(r.data);
  const needs = r.status === "proposed" && r.kind === "event" ? { date: !f.date, time: !f.time } : null;
  return {
    id: r.id, run_id: r.run_id, kind: r.kind, kind_label: KIND_LABEL[r.kind], status: r.status, title: r.title, summary: summaryOf(r.kind, f),
    group_name: r.group_name, source_date: r.source_date, created_at: r.created_at, reason: r.reason, note: r.note,
    link: r.ref_id && ["added", "approved", "kept"].includes(r.status) ? KIND_LINK[r.kind] : null,
    can_undo: r.status === "added", can_decide: r.status === "proposed", needs,
  };
}

function lastRun() {
  const r = db.prepare("SELECT * FROM wa_scan_runs ORDER BY id DESC LIMIT 1").get();
  return r ? { ...r, running: r.status === "running" } : null;
}

function overview(actor) {
  assertCan(actor, "wa_scan.manage");
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  return {
    enabled: enabled(), ai_configured: require("../ai/providers").isConfigured(), model: scanModel(),
    run_at: L.runAt, last_run: lastRun(),
    items: db.prepare("SELECT * FROM wa_scan_items WHERE created_at >= ? ORDER BY created_at DESC, id DESC LIMIT 300").all(since).map(present),
  };
}

// "Rulează acum": starts a run in the background (it can take minutes) and returns at once; the page polls overview().
function runNow(actor) {
  assertCan(actor, "wa_scan.manage");
  if (!enabled()) throw new DomainError("INVALID", "Citirea grupurilor e oprită (WA_SCAN_ENABLED).");
  if (!require("../ai/providers").isConfigured()) throw new DomainError("INVALID", "Asistentul AI nu e configurat.");
  if (running) throw new DomainError("INVALID", "O citire e deja în curs.");
  const p = runScan({ mode: "manual", triggeredBy: actor.id }).catch((err) => console.error("[WA-SCAN]", err.message));
  return { started: true, done: p };
}

function itemRow(id) {
  const r = db.prepare("SELECT * FROM wa_scan_items WHERE id = ?").get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Element negăsit.");
  return r;
}

const decide = (id, actor, status, note, extra = {}) => db.prepare(
  "UPDATE wa_scan_items SET status = ?, note = ?, decided_by = ?, decided_at = ?, ref_type = COALESCE(?, ref_type), ref_id = COALESCE(?, ref_id) WHERE id = ?")
  .run(status, note || null, actor.id, nowIso(), extra.refType || null, extra.refId || null, id);

// Was the created row touched since? Same row as when we created it, and (events) no attendance session built on it.
function untouched(r) {
  const row = db.prepare(`SELECT * FROM ${r.ref_type} WHERE id = ?`).get(r.ref_id);
  if (!row) return { gone: true };
  if (JSON.stringify(row) !== r.ref_snapshot) return { changed: true };
  if (r.ref_type === "events" && db.prepare("SELECT 1 FROM attendance_sessions WHERE event_id = ?").get(r.ref_id)) return { changed: true };
  return { ok: true };
}

// "Anulează": removes exactly what the reading created - unless somebody changed or used it since, then it stays and we say so.
function undo(actor, id) {
  assertCan(actor, "wa_scan.manage");
  const r = itemRow(id);
  if (r.status !== "added") throw new DomainError("INVALID", "Doar ce a fost adăugat automat se poate anula.");
  return db.transaction(() => {
    const u = untouched(r);
    if (u.gone) { decide(r.id, actor, "cancelled", "Fusese deja șters."); return { ok: true, message: "Elementul fusese deja șters." }; }
    if (!u.ok) {
      decide(r.id, actor, "kept", "Modificat sau folosit între timp - a rămas în platformă.");
      return { ok: false, message: "Nu l-am șters: cineva l-a modificat sau l-a folosit între timp. Rămâne în platformă; îl ștergi de acolo dacă vrei." };
    }
    const kind = r.kind;
    if (kind === "event") require("./events").remove(actor, r.ref_id);
    else if (kind === "task") require("./tasks").remove(actor, r.ref_id);
    else if (kind === "link") require("./resources").remove(actor, r.ref_id);
    else if (kind === "contact") require("./outreach").removeContact(actor, r.ref_id);
    else require("./sponsors").remove(actor, r.ref_id);
    decide(r.id, actor, "cancelled", null);
    return { ok: true, message: "Anulat: elementul a fost șters." };
  })();
}

// "Adaugă" on a proposal: created as a normal item by the leader who approves (created_by = them, the source stays in the text).
// `over` completes what the reading could not tell: { date, time } of an event.
function approve(actor, id, over = {}) {
  assertCan(actor, "wa_scan.manage");
  const r = itemRow(id);
  if (r.status !== "proposed") throw new DomainError("INVALID", "Propunerea a fost deja rezolvată.");
  const f = JSON.parse(r.data);
  if (r.kind === "event") {
    const date = over.date || f.date, time = over.time || f.time;
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(date || "") && /^([01]\d|2[0-3]):[0-5]\d$/.test(time || "") ? bucharestToUtcMs(date, time) : NaN;
    if (!(ms > Date.now())) throw new DomainError("INVALID", "Alege o dată și o oră în viitor pentru eveniment.");
    f.date = date; f.time = time; f.start_time = new Date(ms).toISOString();
  }
  // Duplicate check against the platform only (the proposal itself is in wa_scan_items).
  const clash = platformDuplicate(r.kind, f);
  if (clash) throw new DomainError("INVALID", "Există deja în platformă: " + clash);
  return db.transaction(() => {
    let refId;
    if (r.kind === "event") {
      refId = require("./events").create(actor, { title: x.withSource(f.title, r.group_name, r.source_date, 200), location: f.location,
        start_time: f.start_time, type: "eveniment" }).id;
    } else if (r.kind === "task") {
      refId = require("./tasks").create(actor, { title: x.withSource(f.title, r.group_name, r.source_date, rules.TASK_TITLE_MAX),
        assigned_member_id: f.assignee_id || actor.id, due_date: f.due_date || undefined }).id;
    } else if (r.kind === "link") {
      refId = require("./resources").createLink(actor, { category: f.category, title: f.title,
        description: `${f.description ? f.description + " - " : ""}Din grupul ${x.groupLabel(r.group_name)}, ${x.dmy(r.source_date)}`, url: f.url }).id;
    } else if (r.kind === "contact") {
      refId = require("./outreach").createContact(actor, { person_name: f.person, organization: f.organization, field: f.field,
        learned: `${f.learned ? f.learned + " " : ""}(din grupul ${x.groupLabel(r.group_name)}, ${x.dmy(r.source_date)})`, interaction_dates: [r.source_date] }).id;
    } else {
      refId = require("./sponsors").create(actor, { company: f.company, contact_person: f.contact_person,
        notes: `Din grupul ${x.groupLabel(r.group_name)}, ${x.dmy(r.source_date)}.${f.note ? " " + f.note : ""}`, status: "de_contactat" }).id;
    }
    decide(r.id, actor, "approved", null, { refType: TABLE[r.kind], refId });
    return present(itemRow(r.id));
  })();
}

// Same checks as the nightly deduplication, against the platform's current rows only.
function platformDuplicate(kind, f) {
  if (kind === "event") {
    const hit = db.prepare("SELECT title, start_time FROM events WHERE start_time >= ?").all(new Date(bucharestToUtcMs(addDays(f.date, -1), "00:00")).toISOString())
      .find((e) => utcToBucharest(Date.parse(e.start_time)).date === f.date && x.similar(e.title, f.title));
    return hit && hit.title;
  }
  if (kind === "task") {
    const hit = db.prepare("SELECT title FROM tasks WHERE status = 'pending'").all().find((t) => x.similar(t.title, f.title));
    return hit && hit.title;
  }
  if (kind === "link") {
    const hit = db.prepare("SELECT title, url FROM resources WHERE kind = 'link'").all().find((r) => x.normalizeUrl(r.url) === x.normalizeUrl(f.url));
    return hit && hit.title;
  }
  if (kind === "contact") {
    const label = [f.person, f.organization].filter(Boolean).join(", ");
    const hit = db.prepare("SELECT person_name, organization FROM stem_contacts").all().map((c) => [c.person_name, c.organization].filter(Boolean).join(", ")).find((c) => x.similar(c, label));
    return hit || null;
  }
  const hit = db.prepare("SELECT company FROM sponsors").all().find((s) => x.similar(s.company, f.company));
  return hit && hit.company;
}

function dismiss(actor, id) {
  assertCan(actor, "wa_scan.manage");
  const r = itemRow(id);
  if (r.status !== "proposed") throw new DomainError("INVALID", "Propunerea a fost deja rezolvată.");
  decide(r.id, actor, "dismissed", null);
  return present(itemRow(r.id));
}

module.exports = {
  enabled, scanModel, callModel, runScan, runNightlyIfDue, sendDigestIfDue, overview, runNow, undo, approve, dismiss,
  isRunning: () => running,
};
