// Program de lucru (docs/design-program-lucru.md §1): when each member will be at the robotics lab, week by week.
// A member's plan for a date = the explicit week if they set one (lab_weeks), else their usual week
// (lab_default_intervals); always cut to the opening hours (rules.LAB_SCHEDULE) and without lab closures.
// Times of day are minutes from 00:00 Europe/Bucharest; dates are Bucharest calendar days.
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const { LAB_SCHEDULE } = require("../domain/rules");
const time = require("../domain/time");
const { deliver } = require("./delivery");

const LINK = "/calendar?tab=laborator";
const DAY_LABELS = { 1: "Luni", 2: "Marți", 3: "Miercuri", 4: "Joi", 5: "Vineri", 6: "Sâmbătă", 7: "Duminică" };
const DEPTS = ["tehnic", "non-tehnic"];
const MAX_INTERVALS_PER_DAY = 12;

// ─── Pure helpers ───
function toMin(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (mi > 59 || h > 24 || (h === 24 && mi > 0)) return null;
  return h * 60 + mi;
}
function fmtMin(min) {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ""))) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}
function weekdayOf(date) { return ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; }
function mondayOf(date) { return time.addDays(date, 1 - weekdayOf(date)); }
function weekDates(weekStart) { return [0, 1, 2, 3, 4, 5, 6].map((i) => time.addDays(weekStart, i)); }
function todayLocal(nowMs = Date.now()) { return time.utcToBucharest(nowMs).date; }
function fmtDate(date) { const [y, m, d] = date.split("-"); return `${d}.${m}.${y}`; }

// Sorted, merged (overlapping or touching) [[start, end]].
function normalize(list) {
  const sorted = list.filter(([s, e]) => e > s).map(([s, e]) => [s, e]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}
function intersect(list, [ws, we]) {
  return list.map(([s, e]) => [Math.max(s, ws), Math.min(e, we)]).filter(([s, e]) => e > s);
}
function subtract(list, [bs, be]) {
  const out = [];
  for (const [s, e] of list) {
    if (be <= s || bs >= e) { out.push([s, e]); continue; }
    if (s < bs) out.push([s, bs]);
    if (be < e) out.push([be, e]);
  }
  return out;
}
const total = (list) => list.reduce((n, [s, e]) => n + e - s, 0);

function openWindow(weekday) {
  const h = LAB_SCHEDULE.hours[weekday];
  return h ? [toMin(h[0]), toMin(h[1])] : null;
}

// The whole grid: earliest opening to latest closing over the week.
function gridRange() {
  const wins = Object.keys(LAB_SCHEDULE.hours).map((d) => openWindow(Number(d))).filter(Boolean);
  return wins.length ? [Math.min(...wins.map((w) => w[0])), Math.max(...wins.map((w) => w[1]))] : [0, 0];
}

function config() {
  const [gs, ge] = gridRange();
  return {
    slot_min: LAB_SCHEDULE.slotMin,
    weeks_ahead: LAB_SCHEDULE.weeksAhead,
    grid: { start: fmtMin(gs), end: fmtMin(ge) },
    hours: Object.fromEntries(Object.keys(DAY_LABELS).map((d) => {
      const w = openWindow(Number(d));
      return [d, w ? { start: fmtMin(w[0]), end: fmtMin(w[1]) } : null];
    })),
    day_labels: DAY_LABELS,
  };
}

// Input: [{ start, end }] or ["16:00-19:00"] -> normalized [[s, e]]; throws INVALID with a message a member understands.
function parseIntervals(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new DomainError("INVALID", "Intervalele trebuie trimise ca listă (ex. 16:00-19:00).");
  if (list.length > MAX_INTERVALS_PER_DAY) throw new DomainError("INVALID", `Cel mult ${MAX_INTERVALS_PER_DAY} intervale pe zi.`);
  const step = LAB_SCHEDULE.slotMin;
  return normalize(list.map((it) => {
    let a, b;
    if (typeof it === "string") [a, b] = it.split(/\s*[-–]\s*/);
    else if (it && typeof it === "object") ({ start: a, end: b } = it);
    const s = toMin(a), e = toMin(b);
    if (s == null || e == null) throw new DomainError("INVALID", "Interval invalid — scrie-l ca 16:00-19:00.");
    if (e <= s) throw new DomainError("INVALID", `Intervalul ${a}-${b} se termină înainte să înceapă.`);
    if (s % step || e % step) throw new DomainError("INVALID", `Programul merge din ${step} în ${step} de minute (ex. 16:00-19:00).`);
    return [s, e];
  }));
}

const toPublic = (list) => list.map(([s, e]) => ({ start: fmtMin(s), end: fmtMin(e) }));

// ─── Closures ───
function closuresBetween(from, to) {
  return db.prepare("SELECT * FROM lab_closures WHERE date_from <= ? AND date_to >= ? ORDER BY date_from, id").all(to, from);
}
function closuresOn(all, date) { return all.filter((c) => c.date_from <= date && c.date_to >= date); }

// Opening hours of the date minus its closures -> the time a member may be planned there.
function clipDay(list, date, closures) {
  const win = openWindow(weekdayOf(date));
  if (!win) return [];
  let out = intersect(normalize(list), win);
  for (const c of closuresOn(closures, date)) {
    out = c.start_min == null ? [] : subtract(out, [c.start_min, c.end_min]);
  }
  return out;
}

function closureView(actor, c) {
  return {
    id: c.id, date_from: c.date_from, date_to: c.date_to, reason: c.reason,
    start: c.start_min == null ? null : fmtMin(c.start_min), end: c.end_min == null ? null : fmtMin(c.end_min),
    can_delete: can(actor, "lab.manage_closures"),
  };
}

// ─── Raw plans (before clipping) ───
function defaultsOf(memberIds) {
  const out = new Map(memberIds.map((id) => [Number(id), {}]));
  if (!memberIds.length) return out;
  const rows = db.prepare(`SELECT * FROM lab_default_intervals WHERE member_id IN (${memberIds.map(() => "?").join(",")}) ORDER BY start_min`).all(...memberIds);
  for (const r of rows) {
    const m = out.get(r.member_id);
    (m[r.weekday] = m[r.weekday] || []).push([r.start_min, r.end_min]);
  }
  return out;
}

// memberId -> { date: [[s, e]] } for every date of [from, to] (raw: explicit week or usual week).
function rawPlans(memberIds, from, to) {
  const ids = memberIds.map(Number);
  const out = new Map(ids.map((id) => [id, {}]));
  if (!ids.length) return out;
  const q = ids.map(() => "?").join(",");
  const explicit = new Set(db.prepare(`SELECT member_id, week_start FROM lab_weeks WHERE member_id IN (${q}) AND week_start BETWEEN ? AND ?`)
    .all(...ids, mondayOf(from), to).map((r) => `${r.member_id}|${r.week_start}`));
  const planned = db.prepare(`SELECT * FROM lab_plan_intervals WHERE member_id IN (${q}) AND date BETWEEN ? AND ? ORDER BY start_min`).all(...ids, from, to);
  const defaults = defaultsOf(ids);
  for (let date = from; date <= to; date = time.addDays(date, 1)) {
    const wd = weekdayOf(date), ws = mondayOf(date);
    for (const id of ids) {
      out.get(id)[date] = explicit.has(`${id}|${ws}`)
        ? planned.filter((p) => p.member_id === id && p.date === date).map((p) => [p.start_min, p.end_min])
        : (defaults.get(id)[wd] || []).map((x) => [...x]);
    }
  }
  return out;
}

function effectivePlans(memberIds, from, to, closures = closuresBetween(from, to)) {
  const raw = rawPlans(memberIds, from, to);
  for (const days of raw.values()) for (const date of Object.keys(days)) days[date] = clipDay(days[date], date, closures);
  return raw;
}

// ─── Week bounds ───
function weekParam(week, nowMs = Date.now()) {
  if (week == null || week === "") return mondayOf(todayLocal(nowMs));
  if (!validDate(week)) throw new DomainError("INVALID", "Săptămână invalidă (AAAA-LL-ZZ).");
  return mondayOf(week);
}
function lastEditableWeek(nowMs = Date.now()) { return time.addDays(mondayOf(todayLocal(nowMs)), 7 * LAB_SCHEDULE.weeksAhead); }
function assertEditableDate(date, nowMs = Date.now()) {
  if (!validDate(date)) throw new DomainError("INVALID", "Dată invalidă (AAAA-LL-ZZ).");
  if (date < todayLocal(nowMs)) throw new DomainError("INVALID", "Nu poți schimba programul pentru zile trecute.");
  if (mondayOf(date) > lastEditableWeek(nowMs)) {
    throw new DomainError("INVALID", `Poți planifica cel mult ${LAB_SCHEDULE.weeksAhead} săptămâni înainte.`);
  }
}
function assertEditableWeek(ws, nowMs = Date.now()) {
  if (ws < mondayOf(todayLocal(nowMs))) throw new DomainError("INVALID", "Nu poți schimba programul unei săptămâni trecute.");
  if (ws > lastEditableWeek(nowMs)) throw new DomainError("INVALID", `Poți planifica cel mult ${LAB_SCHEDULE.weeksAhead} săptămâni înainte.`);
}

function dayFrame(date, closures, today) {
  const wd = weekdayOf(date);
  const win = openWindow(wd);
  return {
    date, weekday: wd, label: DAY_LABELS[wd], past: date < today, is_today: date === today,
    open: win ? { start: fmtMin(win[0]), end: fmtMin(win[1]) } : null,
    closures: closuresOn(closures, date).map((c) => ({ reason: c.reason, start: c.start_min == null ? null : fmtMin(c.start_min), end: c.end_min == null ? null : fmtMin(c.end_min) })),
  };
}

// ─── Programul meu ───
function selfTarget(actor) { return { member_id: actor && actor.id }; }

function myWeek(actor, week, nowMs = Date.now()) {
  assertCan(actor, "lab.plan", selfTarget(actor), "Doar membrii activi își pot face programul de laborator.");
  const ws = weekParam(week, nowMs);
  const dates = weekDates(ws);
  const closures = closuresBetween(dates[0], dates[6]);
  const plan = effectivePlans([actor.id], dates[0], dates[6], closures).get(Number(actor.id));
  const explicit = !!db.prepare("SELECT 1 FROM lab_weeks WHERE member_id = ? AND week_start = ?").get(actor.id, ws);
  const defaults = defaultsOf([actor.id]).get(Number(actor.id));
  const today = todayLocal(nowMs);
  return {
    week_start: ws, prev_week: time.addDays(ws, -7), next_week: time.addDays(ws, 7),
    editable: ws >= mondayOf(today) && ws <= lastEditableWeek(nowMs),
    source: explicit ? "saptamana" : (Object.keys(defaults).length ? "obisnuit" : "gol"),
    config: config(),
    days: dates.map((d) => ({ ...dayFrame(d, closures, today), intervals: toPublic(plan[d]) })),
    default: Object.fromEntries(Object.keys(DAY_LABELS).map((wd) => [wd, toPublic(normalize(defaults[wd] || []))])),
  };
}

// Writes the whole week as explicit. `days` = { date: [[s, e]] } already parsed; days before today keep their
// current plan. -> number of minutes cut because the lab is closed then.
function writeWeek(memberId, ws, days, nowMs) {
  const dates = weekDates(ws);
  const today = todayLocal(nowMs);
  const closures = closuresBetween(dates[0], dates[6]);
  const current = rawPlans([memberId], dates[0], dates[6]).get(Number(memberId));
  let cut = 0;
  const final = {};
  for (const d of dates) {
    if (d < today) { final[d] = current[d]; continue; }
    const wanted = normalize(days[d] || []);
    final[d] = clipDay(wanted, d, closures);
    cut += total(wanted) - total(final[d]);
  }
  db.transaction(() => {
    db.prepare("DELETE FROM lab_plan_intervals WHERE member_id = ? AND date BETWEEN ? AND ?").run(memberId, dates[0], dates[6]);
    const ins = db.prepare("INSERT INTO lab_plan_intervals (member_id, date, start_min, end_min) VALUES (?, ?, ?, ?)");
    for (const d of dates) for (const [s, e] of final[d]) ins.run(memberId, d, s, e);
    db.prepare(`INSERT INTO lab_weeks (member_id, week_start) VALUES (?, ?)
      ON CONFLICT(member_id, week_start) DO UPDATE SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(memberId, ws);
  })();
  return cut;
}

// days: { "YYYY-MM-DD": [{start, end}] | ["16:00-19:00"] } for the dates of the week (missing = nothing that day).
function saveWeek(actor, week, days, nowMs = Date.now()) {
  assertCan(actor, "lab.plan", selfTarget(actor), "Doar membrii activi își pot face programul de laborator.");
  const ws = weekParam(week, nowMs);
  assertEditableWeek(ws, nowMs);
  const dates = weekDates(ws);
  const input = days && typeof days === "object" ? days : {};
  const parsed = {};
  for (const d of Object.keys(input)) {
    if (!dates.includes(d)) throw new DomainError("INVALID", `Ziua ${d} nu e în săptămâna ${fmtDate(ws)}.`);
    parsed[d] = parseIntervals(input[d]);
  }
  const cut = writeWeek(actor.id, ws, parsed, nowMs);
  return { ...myWeek(actor, ws, nowMs), clipped: cut > 0 };
}

// The previous week's plan (as planned, closures of last week not applied) copied onto this one.
function copyPrevious(actor, week, nowMs = Date.now()) {
  assertCan(actor, "lab.plan", selfTarget(actor), "Doar membrii activi își pot face programul de laborator.");
  const ws = weekParam(week, nowMs);
  assertEditableWeek(ws, nowMs);
  const prev = time.addDays(ws, -7);
  const raw = rawPlans([actor.id], prev, time.addDays(prev, 6)).get(Number(actor.id));
  const days = Object.fromEntries(Object.entries(raw).map(([d, list]) => [time.addDays(d, 7), list]));
  const cut = writeWeek(actor.id, ws, days, nowMs);
  return { ...myWeek(actor, ws, nowMs), clipped: cut > 0 };
}

// Back to the usual week. The current week keeps its past days (they are history).
function resetWeek(actor, week, nowMs = Date.now()) {
  assertCan(actor, "lab.plan", selfTarget(actor), "Doar membrii activi își pot face programul de laborator.");
  const ws = weekParam(week, nowMs);
  assertEditableWeek(ws, nowMs);
  const dates = weekDates(ws);
  if (ws === mondayOf(todayLocal(nowMs))) {
    const defaults = defaultsOf([actor.id]).get(Number(actor.id));
    writeWeek(actor.id, ws, Object.fromEntries(dates.map((d) => [d, defaults[weekdayOf(d)] || []])), nowMs);
  } else {
    db.transaction(() => {
      db.prepare("DELETE FROM lab_plan_intervals WHERE member_id = ? AND date BETWEEN ? AND ?").run(actor.id, dates[0], dates[6]);
      db.prepare("DELETE FROM lab_weeks WHERE member_id = ? AND week_start = ?").run(actor.id, ws);
    })();
  }
  return myWeek(actor, ws, nowMs);
}

// days: { "1".."7": intervals } (missing = not usually there that day). Cut to the opening hours.
function saveDefault(actor, days) {
  assertCan(actor, "lab.plan", selfTarget(actor), "Doar membrii activi își pot face programul de laborator.");
  const input = days && typeof days === "object" ? days : {};
  const rows = [];
  for (const k of Object.keys(input)) {
    const wd = Number(k);
    if (!DAY_LABELS[wd]) throw new DomainError("INVALID", "Zi a săptămânii invalidă (1 = luni … 7 = duminică).");
    const win = openWindow(wd);
    for (const [s, e] of win ? intersect(parseIntervals(input[k]), win) : []) rows.push([wd, s, e]);
  }
  db.transaction(() => {
    db.prepare("DELETE FROM lab_default_intervals WHERE member_id = ?").run(actor.id);
    const ins = db.prepare("INSERT INTO lab_default_intervals (member_id, weekday, start_min, end_min) VALUES (?, ?, ?, ?)");
    for (const [wd, s, e] of rows) ins.run(actor.id, wd, s, e);
  })();
  return myWeek(actor, null);
}

// One day of the member's own plan (AI tool + PUT /me/days/:date). An implicit week becomes explicit first, so the
// other days keep what the usual week gave them. dryRun: validate and return what would be saved (AI confirmation).
function setDay(actor, date, intervals, { dryRun = false, nowMs = Date.now() } = {}) {
  assertCan(actor, "lab.plan", selfTarget(actor), "Doar membrii activi își pot face programul de laborator.");
  assertEditableDate(date, nowMs);
  const wanted = parseIntervals(intervals);
  const ws = mondayOf(date);
  const closures = closuresBetween(date, date);
  const kept = clipDay(wanted, date, closures);
  const result = { date, label: DAY_LABELS[weekdayOf(date)], intervals: toPublic(kept), clipped: total(wanted) > total(kept) };
  if (dryRun) return result;
  const dates = weekDates(ws);
  const raw = rawPlans([actor.id], dates[0], dates[6]).get(Number(actor.id));
  raw[date] = wanted;
  writeWeek(actor.id, ws, raw, nowMs);
  return result;
}

// ─── Team views ───
function activeMembers(filter) {
  let rows = db.prepare("SELECT id, full_name AS name, department, role FROM members WHERE status = 'activ' ORDER BY full_name COLLATE NOCASE").all();
  if (filter.dept) rows = rows.filter((m) => m.department === filter.dept || m.department === "ambele" || !m.department);
  if (filter.memberIds) rows = rows.filter((m) => filter.memberIds.has(m.id));
  return rows;
}

function deptKey(d) { return d === "tehnic" ? "tehnic" : d === "non-tehnic" ? "non_tehnic" : "ambele"; }

// { dept, group } from the query; a group the actor may not see -> FORBIDDEN (groups.get).
function resolveFilter(actor, { dept, group } = {}) {
  const f = {};
  if (dept) {
    if (!DEPTS.includes(dept)) throw new DomainError("INVALID", "Departament invalid (tehnic / non-tehnic).");
    f.dept = dept;
  }
  if (group) {
    const g = require("./groups").get(actor, group);
    f.group = { id: g.id, name: g.name };
    f.memberIds = new Set(g.members.map((m) => m.id));
  }
  return f;
}

function people(members, plans, date) {
  return members.filter((m) => plans.get(m.id)[date].length)
    .map((m) => ({ id: m.id, name: m.name, department: m.department, intervals: toPublic(plans.get(m.id)[date]) }));
}

// Per slot of the grid: how many are there, by department. closed = outside opening hours or a closure.
function heat(date, members, plans, closures) {
  const step = LAB_SCHEDULE.slotMin;
  const [gs, ge] = gridRange();
  const open = clipDay([[gs, ge]], date, closures);
  const slots = [];
  for (let t = gs; t < ge; t += step) {
    const slot = { start: fmtMin(t), total: 0, tehnic: 0, non_tehnic: 0, ambele: 0, closed: !open.some(([s, e]) => s <= t && t + step <= e) };
    for (const m of members) {
      if (plans.get(m.id)[date].some(([s, e]) => s < t + step && e > t)) { slot.total++; slot[deptKey(m.department)]++; }
    }
    slots.push(slot);
  }
  return slots;
}

function team(actor, { week, dept, group } = {}, nowMs = Date.now()) {
  assertCan(actor, "lab.view", null, "Programul laboratorului îl văd membrii activi.");
  const filter = resolveFilter(actor, { dept, group });
  const ws = weekParam(week, nowMs);
  const dates = weekDates(ws);
  const closures = closuresBetween(dates[0], dates[6]);
  const members = activeMembers(filter);
  const plans = effectivePlans(members.map((m) => m.id), dates[0], dates[6], closures);
  const today = todayLocal(nowMs);
  const days = dates.map((d) => ({ ...dayFrame(d, closures, today), people: people(members, plans, d), slots: heat(d, members, plans, closures) }));
  return {
    week_start: ws, prev_week: time.addDays(ws, -7), next_week: time.addDays(ws, 7),
    config: config(),
    filter: { dept: filter.dept || null, group: filter.group || null },
    groups: require("./groups").list(actor).map((g) => ({ id: g.id, name: g.name })),
    members_count: members.length,
    planned_count: members.filter((m) => dates.some((d) => plans.get(m.id)[d].length)).length,
    days,
    closures: closures.map((c) => closureView(actor, c)),
    can_manage_closures: can(actor, "lab.manage_closures"),
  };
}

// Who comes on one day (AI „cine vine mâine?”, Acasă). date default = today.
function day(actor, date, nowMs = Date.now()) {
  assertCan(actor, "lab.view", null, "Programul laboratorului îl văd membrii activi.");
  const today = todayLocal(nowMs);
  const d = date || today;
  if (!validDate(d)) throw new DomainError("INVALID", "Dată invalidă (AAAA-LL-ZZ).");
  const closures = closuresBetween(d, d);
  const members = activeMembers({});
  const plans = effectivePlans(members.map((m) => m.id), d, d, closures);
  const list = people(members, plans, d);
  const out = { ...dayFrame(d, closures, today), people: list };
  if (d === today) {
    const now = toMin(time.utcToBucharest(nowMs).time);
    out.now_count = members.filter((m) => plans.get(m.id)[d].some(([s, e]) => s <= now && now < e)).length;
  }
  return out;
}

// A member's next `days` days (AI „când vine X?”). from default = today.
function memberPlan(actor, memberId, { from, days = 7 } = {}, nowMs = Date.now()) {
  assertCan(actor, "lab.view", null, "Programul laboratorului îl văd membrii activi.");
  const m = db.prepare("SELECT id, full_name, status FROM members WHERE id = ?").get(memberId);
  if (!m) throw new DomainError("NOT_FOUND", "Membru negăsit.");
  const start = from || todayLocal(nowMs);
  if (!validDate(start)) throw new DomainError("INVALID", "Dată invalidă (AAAA-LL-ZZ).");
  const n = Math.min(Math.max(Number(days) || 7, 1), 31);
  const end = time.addDays(start, n - 1);
  const closures = closuresBetween(start, end);
  const plan = effectivePlans([m.id], start, end, closures).get(m.id);
  const today = todayLocal(nowMs);
  return {
    member: { id: m.id, name: m.full_name, active: m.status === "activ" },
    days: Object.keys(plan).sort().map((d) => ({ ...dayFrame(d, closures, today), intervals: toPublic(plan[d]) })),
  };
}

// Acasă: who is at the lab today, how many right now, and the viewer's own plan.
function today(actor, nowMs = Date.now()) {
  const d = day(actor, null, nowMs);
  const mine = d.people.find((p) => p.id === actor.id);
  return { ...d, mine: mine ? mine.intervals : [], can_plan: can(actor, "lab.plan", selfTarget(actor)) };
}

// ─── Closures ───
function listClosures(actor, { from } = {}, nowMs = Date.now()) {
  assertCan(actor, "lab.view", null, "Programul laboratorului îl văd membrii activi.");
  const start = from && validDate(from) ? from : todayLocal(nowMs);
  return db.prepare("SELECT * FROM lab_closures WHERE date_to >= ? ORDER BY date_from, id").all(start).map((c) => closureView(actor, c));
}

function createClosure(actor, data, nowMs = Date.now()) {
  assertCan(actor, "lab.manage_closures", null, "Doar Team Leader-ul, Co-Leader-ul și șefii de departament închid laboratorul.");
  const d = data || {};
  const from = String(d.date_from || "").trim();
  const to = String(d.date_to || d.date_from || "").trim();
  if (!validDate(from) || !validDate(to)) throw new DomainError("INVALID", "Dată invalidă (AAAA-LL-ZZ).");
  if (to < from) throw new DomainError("INVALID", "Data de sfârșit e înaintea datei de început.");
  if (time.addDays(from, LAB_SCHEDULE.maxClosureDays) <= to) throw new DomainError("INVALID", `O închidere are cel mult ${LAB_SCHEDULE.maxClosureDays} de zile.`);
  const reason = String(d.reason || "").trim();
  if (!reason) throw new DomainError("INVALID", "Scrie motivul (ex. vacanță, școala închisă).");
  if (reason.length > LAB_SCHEDULE.closureReasonMax) throw new DomainError("INVALID", `Motivul are maximum ${LAB_SCHEDULE.closureReasonMax} de caractere.`);
  let s = null, e = null;
  if (d.start || d.end) {
    s = toMin(d.start); e = toMin(d.end);
    if (s == null || e == null || e <= s) throw new DomainError("INVALID", "Interval orar invalid (ex. 16:00 – 18:00), sau lasă-l gol pentru toată ziua.");
  }

  // Who had planned time there (from today on), before the closure takes it away.
  const startDay = from > todayLocal(nowMs) ? from : todayLocal(nowMs);
  const members = activeMembers({});
  const affected = new Set();
  if (startDay <= to) {
    const plans = effectivePlans(members.map((m) => m.id), startDay, to);
    for (const m of members) {
      for (const list of Object.values(plans.get(m.id))) {
        if (list.some(([ps, pe]) => s == null || (ps < e && pe > s))) { affected.add(m.id); break; }
      }
    }
  }
  const id = db.prepare("INSERT INTO lab_closures (date_from, date_to, start_min, end_min, reason, created_by) VALUES (?, ?, ?, ?, ?, ?)")
    .run(from, to, s, e, reason, actor.id).lastInsertRowid;
  const when = `${fmtDate(from)}${to !== from ? ` – ${fmtDate(to)}` : ""}${s == null ? "" : `, ${fmtMin(s)}–${fmtMin(e)}`}`;
  // In-app + push only (no WhatsApp: possibly many people, shared number).
  for (const mid of affected) {
    if (mid === actor.id) continue;
    deliver(mid, { type: "lab", title: "Laboratorul e închis când ai planificat să vii", body: `${when}: ${reason}`, link: LINK });
  }
  return { ...closureView(actor, db.prepare("SELECT * FROM lab_closures WHERE id = ?").get(id)), notified: [...affected].filter((x) => x !== actor.id).length };
}

function removeClosure(actor, id) {
  assertCan(actor, "lab.manage_closures", null, "Doar Team Leader-ul, Co-Leader-ul și șefii de departament închid laboratorul.");
  const info = db.prepare("DELETE FROM lab_closures WHERE id = ?").run(id);
  if (!info.changes) throw new DomainError("NOT_FOUND", "Închidere negăsită.");
  return { ok: true };
}

module.exports = {
  config, parseIntervals, normalize, subtract, clipDay, weekdayOf, mondayOf, toMin, fmtMin,
  myWeek, saveWeek, copyPrevious, resetWeek, saveDefault, setDay,
  team, day, memberPlan, today, listClosures, createClosure, removeClosure, DAY_LABELS,
};
