// Positive / negative behaviours (catalog: domain/behaviors.js; who gives them to whom: policy behaviors.*).
// Counts are for the current season (rules.seasonFor); the list keeps everything until retention removes it.
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const { seasonFor } = require("../domain/rules");
const { bucharestToUtcMs, utcToBucharest, addDays } = require("../domain/time");
const { addWorkdays } = require("../domain/workdays");
const catalogDef = require("../domain/behaviors");
const { deliver } = require("./delivery");
const audience = require("./audience");

const MAX_MEMBERS = 60;
const today = () => utcToBucharest(Date.now()).date;
const dayOf = (iso) => utcToBucharest(Date.parse(iso)).date;
const usable = (b) => !b.retired && (!b.from_rules || catalogDef.rulesActive(today()));
// Art. 29.7: from RULES_FROM every negative one has a written reason.
const noteNeeded = (b) => !!b.needs_note || (b.type === "negativ" && catalogDef.rulesActive(today()));

function seasonStart(now = new Date()) {
  const season = seasonFor(now);
  return { id: season.id, from: new Date(bucharestToUtcMs(season.from, "00:00")).toISOString() };
}

function requireMember(id) {
  const m = db.prepare("SELECT * FROM members WHERE id = ?").get(id);
  if (!m) throw new DomainError("NOT_FOUND", "Membru negăsit.");
  return m;
}

// Catalog for the form. Whoever cannot record anything does not need it.
function catalog(actor) {
  assertCan(actor, "behaviors.record");
  return { types: catalogDef.TYPES, groups: catalogDef.GROUPS, note_max: catalogDef.NOTE_MAX, items: catalogDef.CATALOG.filter(usable).map((b) => ({ ...b, needs_note: noteNeeded(b) })) };
}

function decorate(actor, row) {
  const b = catalogDef.get(row.behavior_key) || { label: row.behavior_key, icon: "", group: "general" };
  return {
    id: row.id, member_id: row.member_id, key: row.behavior_key, type: row.type, label: b.label, icon: b.icon, group: b.group,
    article: b.article || null, note: row.note, recorded_by_name: row.recorded_by_name || null, created_at: row.created_at,
    can_delete: can(actor, "behaviors.delete", row),
    contest: row.contest_status ? { status: row.contest_status, text: row.contest_text, note: row.contest_note, decided_by_name: row.decided_by_name || null } : null,
    can_contest: can(actor, "behaviors.contest", row) && contestOpenUntil(row) >= today(),
    contest_until: row.type === "negativ" && !row.contest_status ? contestOpenUntil(row) || null : null,
    can_escalate: can(actor, "behaviors.escalate", row),
    can_decide: can(actor, "behaviors.decide_contest", row),
  };
}

// Last day to contest (Art. 29.9); "" for a row recorded before the rules applied.
function contestOpenUntil(row) {
  const day = dayOf(row.created_at);
  return catalogDef.rulesActive(day) ? addWorkdays(day, catalogDef.CONTEST_WORKDAYS) : "";
}

const SELECT = `SELECT b.*, a.full_name AS recorded_by_name, d.full_name AS decided_by_name FROM behaviors b
  LEFT JOIN members a ON a.id = b.recorded_by LEFT JOIN members d ON d.id = b.contest_decided_by`;
const COUNTED = `(contest_status IS NULL OR contest_status NOT IN (${catalogDef.NOT_COUNTED.map((s) => `'${s}'`).join(", ")}))`;

function counts(memberId, from) {
  const c = { pozitiv: 0, negativ: 0 };
  for (const r of db.prepare(`SELECT type, COUNT(*) n FROM behaviors WHERE member_id = ? AND created_at >= ? AND ${COUNTED} GROUP BY type`).all(memberId, from)) c[r.type] = r.n;
  return c;
}

// ─── TikTok (Art. 29.4): a task for every TIKTOK_EVERY negative behaviours in the season ───
const TIKTOK_TITLE = "Fă un TikTok pentru echipă (Art. 29.4)";

function tiktokTasks(memberId, from) {
  return db.prepare("SELECT * FROM tasks WHERE kind = 'tiktok' AND assigned_member_id = ? AND created_at >= ? ORDER BY id DESC").all(memberId, from);
}

function tiktokInfo(memberId, from, negative) {
  const tasks = tiktokTasks(memberId, from);
  const every = catalogDef.TIKTOK_EVERY;
  return { every, left: every - (negative % every), pending: tasks.filter((t) => t.status === "pending").length, done: tasks.filter((t) => t.status === "done").length };
}

// After a negative one was recorded. Only on the threshold itself, so a task a leader deleted does not come back.
function addTiktok(actor, member, from) {
  const negative = counts(member.id, from).negativ;
  if (negative % catalogDef.TIKTOK_EVERY !== 0 || tiktokTasks(member.id, from).length >= negative / catalogDef.TIKTOK_EVERY) return false;
  db.prepare("INSERT INTO tasks (title, assigned_member_id, assigned_name, created_by, kind) VALUES (?, ?, ?, ?, 'tiktok')")
    .run(TIKTOK_TITLE, member.id, member.full_name, actor.id);
  return true;
}

// After a mistake was deleted: the TikTok it triggered goes too, unless already made.
function dropTiktok(memberId, from) {
  const tasks = tiktokTasks(memberId, from);
  const expected = Math.floor(counts(memberId, from).negativ / catalogDef.TIKTOK_EVERY);
  const last = tasks.find((t) => t.status === "pending");
  if (tasks.length > expected && last) db.prepare("DELETE FROM tasks WHERE id = ?").run(last.id);
}

// ─── Thresholds (Art. 29.6) ───
function talkTasks(memberId, from) {
  return db.prepare("SELECT * FROM tasks WHERE kind = 'discutie' AND about_member_id = ? AND created_at >= ? ORDER BY id DESC").all(memberId, from);
}

// Who has the talk: the head who recorded it, else a head of the member's department; for a head (or with no head), a Team Leader.
function talkOwner(actor, member) {
  const heads = audience.headsFor(member.department).filter((h) => h.id !== member.id && can(h, "behaviors.record", member));
  return heads.find((h) => h.id === actor.id) || heads[0] || audience.activeTeamLeaders()[0] || null;
}

// A negative one started to count (recorded, or its contest was rejected). Inside a transaction; returns the messages
// to deliver after it: [{ to, title, body, link }].
function negativeAdded(actor, member, from) {
  const out = [];
  const card = `/membri/${member.id}?tab=comportamente`;
  if (addTiktok(actor, member, from)) {
    out.push({ to: member.id, title: "Ai de făcut un TikTok pentru echipă", body: `Ai ajuns la ${catalogDef.TIKTOK_EVERY} comportamente negative (Art. 29.4). Îl găsești în De făcut.`, link: "/taskuri" });
  }
  if (!catalogDef.rulesActive(today())) return out;
  const n = counts(member.id, from).negativ;
  if (n === catalogDef.TALK_AT && !talkTasks(member.id, from).length) {
    const owner = talkOwner(actor, member);
    if (owner) {
      db.prepare("INSERT INTO tasks (title, assigned_member_id, assigned_name, due_date, created_by, kind, about_member_id) VALUES (?, ?, ?, ?, ?, 'discutie', ?)")
        .run(`Discuție cu ${member.full_name}: ${n} comportamente negative (Art. 29.6)`, owner.id, owner.full_name, addDays(today(), catalogDef.TALK_DAYS), actor.id, member.id);
      out.push({ to: owner.id, title: "Ai de purtat o discuție cu un membru", body: `${member.full_name} a ajuns la ${n} comportamente negative. Vorbiți în cel mult ${catalogDef.TALK_DAYS} zile (Art. 29.6).`, link: "/taskuri" });
    }
  }
  const leaders = (title, body) => { for (const id of audience.leaderIds()) out.push({ to: id, title, body, link: card }); };
  if (n === catalogDef.VERBAL_AT) {
    leaders("Un membru a ajuns la avertisment verbal", `${member.full_name} are ${n} comportamente negative: avertisment verbal și ${catalogDef.REMEDY_DAYS} de zile de remediere (Art. 29.6).`);
    out.push({ to: member.id, title: "Ai un mesaj despre comportamente", body: `Ai ajuns la ${n} comportamente negative: avertisment verbal. Ai ${catalogDef.REMEDY_DAYS} de zile de remediere (Art. 29.6).`, link: card });
  }
  if (n === catalogDef.WRITTEN_AT) {
    leaders("De analizat: avertisment scris", `${member.full_name} are ${n} comportamente negative. Voi hotărâți dacă primește avertisment scris (Art. 29.6, Art. 30).`);
  }
  return out;
}

// A negative one stopped counting (deleted, contested, cancelled): what it triggered goes too, unless already done.
function negativeRemoved(memberId, from) {
  dropTiktok(memberId, from);
  if (counts(memberId, from).negativ < catalogDef.TALK_AT) {
    for (const t of talkTasks(memberId, from)) if (t.status === "pending") db.prepare("DELETE FROM tasks WHERE id = ?").run(t.id);
  }
}

const send = (messages) => { for (const { to, ...m } of messages) deliver(to, { type: "behavior", ...m }); };

// data: { member_ids: [..], key, note }. One behaviour for one or more members, all or nothing.
function record(actor, data) {
  assertCan(actor, "behaviors.record");
  const d = data || {};
  const ids = [...new Set((Array.isArray(d.member_ids) ? d.member_ids : []).map(Number))];
  if (!ids.length || ids.some((id) => !Number.isInteger(id))) throw new DomainError("INVALID", "Alege cel puțin un membru.");
  if (ids.length > MAX_MEMBERS) throw new DomainError("INVALID", `Poți alege cel mult ${MAX_MEMBERS} de membri odată.`);
  const b = catalogDef.get(d.key);
  if (!b || !usable(b)) throw new DomainError("INVALID", "Alege un comportament din listă.");
  const note = typeof d.note === "string" ? d.note.trim() : "";
  if (noteNeeded(b) && !note) throw new DomainError("INVALID", b.needs_note ? "Scrie în notă despre ce e vorba." : "Scrie motivul: ce s-a întâmplat și când (Art. 29.7).");
  if (note.length > catalogDef.NOTE_MAX) throw new DomainError("INVALID", `Nota are maximum ${catalogDef.NOTE_MAX} de caractere.`);
  const members = ids.map(requireMember);
  for (const m of members) {
    assertCan(actor, "behaviors.record", m, `Nu îi poți înregistra comportamente lui ${m.full_name}.`);
  }

  const insert = db.prepare("INSERT INTO behaviors (member_id, behavior_key, type, note, recorded_by) VALUES (?, ?, ?, ?, ?)");
  const { from } = seasonStart();
  const extra = [];
  const rowIds = db.transaction(() => members.map((m) => {
    const id = insert.run(m.id, b.key, b.type, note || null, actor.id).lastInsertRowid;
    if (b.type === "negativ") extra.push(...negativeAdded(actor, m, from));
    return id;
  }))();

  // In-app + push, no WhatsApp. The title reaches the lock screen, so a negative one does not say what it is about.
  const title = b.type === "pozitiv" ? `Comportament pozitiv: ${b.label}` : "Ai un comportament nou de îmbunătățit";
  const body = [b.type === "pozitiv" ? null : b.label, note || null].filter(Boolean).join(" — ");
  for (const m of members) {
    deliver(m.id, { type: "behavior", title, body, link: `/membri/${m.id}?tab=comportamente` });
  }
  send(extra);
  return rowIds.map((id) => decorate(actor, db.prepare(`${SELECT} WHERE b.id = ?`).get(id)));
}

function listFor(actor, memberId) {
  const member = requireMember(memberId);
  assertCan(actor, "behaviors.view", member);
  const season = seasonStart();
  const c = counts(member.id, season.from);
  return {
    season: season.id,
    counts: c,
    tiktok: tiktokInfo(member.id, season.from, c.negativ),
    can_record: can(actor, "behaviors.record", member),
    items: db.prepare(`${SELECT} WHERE b.member_id = ? ORDER BY b.created_at DESC, b.id DESC`).all(member.id).map((r) => decorate(actor, r)),
  };
}

// Team page: every member who can receive behaviours and whom the actor may see, with the season's counts.
function summary(actor) {
  assertCan(actor, "behaviors.view_team");
  const season = seasonStart();
  const members = db.prepare("SELECT * FROM members WHERE status IN ('activ', 'pauza') ORDER BY full_name").all()
    .filter((m) => can(actor, "behaviors.receive", m) && Number(m.id) !== Number(actor.id) && can(actor, "behaviors.view", m));
  return {
    season: season.id,
    members: members.map((m) => ({ id: m.id, name: m.full_name, role: m.role, department: m.department,
      counts: counts(m.id, season.from), tiktok_pending: tiktokTasks(m.id, season.from).filter((t) => t.status === "pending").length, can_record: can(actor, "behaviors.record", m) })),
  };
}

// A mistake: the author or a Team Leader / Co-Leader takes it back.
function remove(actor, id) {
  const row = db.prepare("SELECT * FROM behaviors WHERE id = ?").get(id);
  if (!row) throw new DomainError("NOT_FOUND", "Comportament negăsit.");
  assertCan(actor, "behaviors.delete", row, "Doar autorul sau Team Leader-ul / Co-Leader-ul pot șterge comportamentul.");
  const { from } = seasonStart();
  db.transaction(() => {
    db.prepare("DELETE FROM behaviors WHERE id = ?").run(row.id);
    if (row.type === "negativ" && row.created_at >= from) negativeRemoved(row.member_id, from);
  })();
  return { ok: true };
}

// ─── Contesting (Art. 29.9): the member → TL / Co-Leader (not the one who recorded it) → a mentor, whose decision is final ───
function requireRow(id) {
  const row = db.prepare("SELECT * FROM behaviors WHERE id = ?").get(id);
  if (!row) throw new DomainError("NOT_FOUND", "Comportament negăsit.");
  return row;
}

function requiredText(value, what) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new DomainError("INVALID", what);
  if (text.length > catalogDef.NOTE_MAX) throw new DomainError("INVALID", `Textul are maximum ${catalogDef.NOTE_MAX} de caractere.`);
  return text;
}

const one = (actor, id) => decorate(actor, db.prepare(`${SELECT} WHERE b.id = ?`).get(id));

// Everyone who may decide the row as it is now.
function notifyDeciders(row) {
  const member = requireMember(row.member_id);
  send(audience.membersWhoCan("behaviors.decide_contest", row).map((m) => ({
    to: m.id, title: "Contestație de analizat", body: `${member.full_name} contestă un comportament (Art. 29.9).`, link: `/membri/${member.id}?tab=comportamente` })));
}

function contest(actor, id, data) {
  const row = requireRow(id);
  assertCan(actor, "behaviors.contest", row, "Poți contesta doar un comportament negativ al tău, o singură dată.");
  if (contestOpenUntil(row) < today()) throw new DomainError("INVALID", `Un comportament se poate contesta în ${catalogDef.CONTEST_WORKDAYS} zile lucrătoare (Art. 29.9).`);
  const text = requiredText((data || {}).text, "Scrie de ce contești.");
  const { from } = seasonStart();
  db.transaction(() => {
    db.prepare("UPDATE behaviors SET contest_status = 'deschisa', contest_text = ?, contested_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(text, row.id);
    if (row.created_at >= from) negativeRemoved(row.member_id, from);
  })();
  notifyDeciders(requireRow(id));
  return one(actor, id);
}

function escalate(actor, id) {
  const row = requireRow(id);
  assertCan(actor, "behaviors.escalate", row, "Poți cere părerea unui mentor doar după ce contestația ta a fost respinsă.");
  const { from } = seasonStart();
  db.transaction(() => {
    db.prepare("UPDATE behaviors SET contest_status = 'la_mentor' WHERE id = ?").run(row.id);
    if (row.created_at >= from) negativeRemoved(row.member_id, from);
  })();
  notifyDeciders(requireRow(id));
  return one(actor, id);
}

// data: { accept: boolean, note }
function decideContest(actor, id, data) {
  const row = requireRow(id);
  assertCan(actor, "behaviors.decide_contest", row, "Contestația o analizează Team Leader-ul sau Co-Leader-ul care nu a înregistrat comportamentul, apoi un mentor (Art. 29.9).");
  const d = data || {};
  if (typeof d.accept !== "boolean") throw new DomainError("INVALID", "Alege dacă admiți sau respingi contestația.");
  const note = requiredText(d.note, "Scrie motivul deciziei.");
  const status = d.accept ? "admisa" : row.contest_status === "la_mentor" ? "respinsa_mentor" : "respinsa";
  const { from } = seasonStart();
  const extra = db.transaction(() => {
    db.prepare("UPDATE behaviors SET contest_status = ?, contest_note = ?, contest_decided_by = ?, contest_decided_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .run(status, note, actor.id, row.id);
    return !d.accept && row.created_at >= from ? negativeAdded(actor, requireMember(row.member_id), from) : [];
  })();
  send([{ to: row.member_id, title: "Răspuns la contestația ta", body: d.accept ? "Comportamentul a fost anulat." : `Contestația a fost respinsă. ${note}`, link: `/membri/${row.member_id}?tab=comportamente` }, ...extra]);
  return one(actor, id);
}

// Contests that wait for THIS actor (Acasă „De verificat”, Admin „De aprobat”).
function contestsToDecide(actor) {
  return db.prepare("SELECT * FROM behaviors WHERE contest_status IN ('deschisa', 'la_mentor') ORDER BY contested_at").all()
    .filter((r) => can(actor, "behaviors.decide_contest", r));
}

module.exports = { catalog, record, listFor, summary, remove, contest, escalate, decideContest, contestsToDecide };
