// Statistici (TL + co-leader, policy "stats.view"): a read-only overview of the team in ONE call (GET /api/stats).
// Four sections, each computed on its own: a failing query gives { error } for that section, never a broken page.
// Reuses the domain services with `actor` where they exist; plain COUNT queries for the rest.
const db = require("../db");
const { assertCan, can, ROLES } = require("../domain/policy");
const rules = require("../domain/rules");
const time = require("../domain/time");
const ntCatalog = require("../domain/nontech-roles");
const { STATUSES: PORTFOLIO_STATUSES } = require("../domain/portfolio");
const attendance = require("./attendance");
const inventory = require("./inventory");
const portfolio = require("./portfolio");
const outreach = require("./outreach");
const budget = require("./budget");

const { DEPT_LABEL } = require("../domain/audience");
// Short department name for the tables („Departament Tehnic” → „Tehnic”).
const deptShort = (d) => (d === "ambele" ? "Ambele" : DEPT_LABEL[d] ? DEPT_LABEL[d].replace(/^Departament /, "") : d || "—");
const DAY_MS = 86400000;

function section(name, fn) {
  try { return fn(); }
  catch (err) {
    console.error(`[STATS] ${name}:`, err.message);
    return { error: "Secțiunea nu a putut fi calculată." };
  }
}

const todayLocal = (nowMs) => time.utcToBucharest(nowMs).date;
function mondayOf(date) {
  const wd = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = Monday
  return time.addDays(date, 1 - wd);
}

function activeMembers() {
  return db.prepare(`SELECT id, full_name, role, status, department, last_login, last_seen_at, must_change_password
    FROM members WHERE status = 'activ' ORDER BY full_name`).all();
}

// ─── 1. Activitatea membrilor ────────────────────────────────────────────────────────────────
function membersActivity(actor, nowMs) {
  const members = activeMembers();
  const week = mondayOf(todayLocal(nowMs));
  const choices = new Map(db.prepare("SELECT * FROM nontech_choices").all().map((c) => [c.member_id, c]));
  const weekSet = new Set(db.prepare("SELECT member_id FROM lab_weeks WHERE week_start = ?").all(week).map((r) => r.member_id));
  const weekIntervals = new Set(db.prepare("SELECT DISTINCT member_id FROM lab_plan_intervals WHERE date BETWEEN ? AND ?")
    .all(week, time.addDays(week, 6)).map((r) => r.member_id));
  const defaults = new Set(db.prepare("SELECT DISTINCT member_id FROM lab_default_intervals").all().map((r) => r.member_id));

  const rows = members.map((m) => {
    const eligible = can(actor, "nontech_roles.eligible", m);
    const c = choices.get(m.id);
    const role = c && ntCatalog.role(c.primary_role);
    const team = c && ntCatalog.team(c.team_key);
    return {
      id: m.id, name: m.full_name, department: m.department, department_label: deptShort(m.department),
      role: m.role, role_label: ROLES[m.role] ? ROLES[m.role].label : m.role,
      last_login: m.last_login, last_seen_at: m.last_seen_at || m.last_login,
      never_logged_in: !m.last_login && !m.last_seen_at,
      temp_password: !!m.must_change_password,
      nontech_eligible: eligible,
      nontech_choice: eligible && c ? { team: team ? team.label : c.team_key, role: role ? role.label : c.primary_role } : null,
      // Lab schedule for this week: the week set explicitly (even „nu vin”), a day planned in it, or a usual week.
      lab_this_week: weekSet.has(m.id) || weekIntervals.has(m.id) ? "setat" : defaults.has(m.id) ? "implicit" : null,
    };
  });
  // „Never logged in / temporary password” first, then the oldest activity.
  rows.sort((a, b) => (Number(b.never_logged_in) - Number(a.never_logged_in)) || (Number(b.temp_password) - Number(a.temp_password)) ||
    String(a.last_seen_at || "").localeCompare(String(b.last_seen_at || "")) || a.name.localeCompare(b.name));
  const eligible = rows.filter((r) => r.nontech_eligible);
  return {
    week_start: week,
    totals: {
      active: rows.length,
      changed_password: rows.filter((r) => !r.temp_password).length,
      temp_password: rows.filter((r) => r.temp_password).length,
      never_logged_in: rows.filter((r) => r.never_logged_in).length,
      seen_last_7_days: rows.filter((r) => r.last_seen_at && Date.parse(r.last_seen_at) >= nowMs - 7 * DAY_MS).length,
      nontech_eligible: eligible.length,
      nontech_chosen: eligible.filter((r) => r.nontech_choice).length,
      lab_this_week: rows.filter((r) => r.lab_this_week).length,
    },
    members: rows,
  };
}

// ─── 2. Prezență și teme ─────────────────────────────────────────────────────────────────────
function assignmentCounts(season, nowIso) {
  // Individual submissions + group submissions counted for every member of the target group.
  const rows = db.prepare(`
    SELECT s.member_id AS member_id, s.status, s.submitted_at, a.due_at FROM submissions s
      JOIN assignments a ON a.id = s.assignment_id
      WHERE a.mode = 'individual' AND s.member_id IS NOT NULL AND a.created_at >= ?
    UNION ALL
    SELECT tm.member_id AS member_id, s.status, s.submitted_at, a.due_at FROM submissions s
      JOIN assignments a ON a.id = s.assignment_id
      JOIN team_members tm ON tm.team_id = a.target_team_id
      WHERE a.mode = 'grup' AND s.member_id IS NULL AND a.created_at >= ?
  `).all(season.from, season.from);
  const out = {};
  for (const r of rows) {
    const t = out[r.member_id] || (out[r.member_id] = { total: 0, on_time: 0, late: 0, missing: 0, open: 0 });
    t.total += 1;
    const done = ["predat", "acceptat"].includes(r.status) && r.submitted_at;
    if (done) {
      if (r.due_at && r.submitted_at > r.due_at) t.late += 1;
      else t.on_time += 1;
    } else if (r.due_at && r.due_at < nowIso) t.missing += 1;
    else t.open += 1;
  }
  return out;
}

function attendanceAndAssignments(actor, nowMs) {
  const season = rules.seasonFor(new Date(nowMs));
  const nowIso = new Date(nowMs).toISOString();
  const members = activeMembers().filter((m) => rules.hasAttendanceDuty(m));
  const warnings = new Map(db.prepare("SELECT member_id, COUNT(*) AS c FROM warnings WHERE created_at >= ? GROUP BY member_id")
    .all(season.from).map((r) => [r.member_id, r.c]));
  const absences = new Map(db.prepare(`SELECT member_id, COUNT(*) AS c, SUM(status = 'pending') AS pending
    FROM absence_requests WHERE date >= ? GROUP BY member_id`).all(season.from).map((r) => [r.member_id, r]));
  const teme = assignmentCounts(season, nowIso);
  const empty = { total: 0, on_time: 0, late: 0, missing: 0, open: 0 };

  const rows = members.map((m) => {
    const s = attendance.statsFor(actor, m.id);
    const a = absences.get(m.id);
    return {
      id: m.id, name: m.full_name, department: m.department, department_label: deptShort(m.department),
      sessions: s.sessions_counted, present: s.present, absent: s.absent, motivat: s.motivat, scutit: s.scutit, pct: s.pct,
      below_threshold: s.pct != null && s.pct < s.threshold_pct,
      absence_requests: a ? a.c : 0, absence_pending: a ? a.pending || 0 : 0,
      warnings: warnings.get(m.id) || 0,
      assignments: teme[m.id] || empty,
    };
  });
  rows.sort((x, y) => (x.pct == null ? 101 : x.pct) - (y.pct == null ? 101 : y.pct) || x.name.localeCompare(y.name));

  const byDept = {};
  for (const r of rows) {
    const d = byDept[r.department] || (byDept[r.department] = { department: r.department, label: r.department_label, members: 0, sessions: 0, statuses: [] });
    d.members += 1;
    d.sessions += r.sessions;
    for (const k of ["present", "absent", "motivat", "scutit"]) d.statuses.push(...Array(r[k]).fill(k === "present" ? "prezent" : k));
  }
  const departments = Object.values(byDept).map(({ statuses, ...d }) => ({ ...d, pct: rules.computeAttendancePct(statuses) }));
  const sum = (k) => rows.reduce((n, r) => n + r.assignments[k], 0);
  return {
    season: season.id, from: season.from, threshold_pct: season.thresholdPct,
    totals: {
      below_threshold: rows.filter((r) => r.below_threshold).length,
      warnings: rows.reduce((n, r) => n + r.warnings, 0),
      absence_requests: rows.reduce((n, r) => n + r.absence_requests, 0),
      absence_pending: rows.reduce((n, r) => n + r.absence_pending, 0),
      assignments: { on_time: sum("on_time"), late: sum("late"), missing: sum("missing"), open: sum("open") },
    },
    departments,
    members: rows,
  };
}

// ─── 3. Progres spre Regională ──────────────────────────────────────────────────────────────
function regionalProgress(actor, nowMs) {
  const season = rules.seasonFor(new Date(nowMs));
  const thisWeek = mondayOf(todayLocal(nowMs));
  return {
    inventory: section("inventory", () => {
      const s = inventory.shopping(actor, {});
      return { robot: s.robot, to_buy: s.count, ordered: s.ordered.length, received: s.received.length,
        cost_left: s.totals, unpriced: s.unpriced, ordered_cost: s.ordered_totals, to_verify: s.to_verify.length };
    }),
    notebook: section("notebook", () => {
      const weeks = [5, 4, 3, 2, 1, 0].map((i) => time.addDays(thisWeek, -7 * i));
      const rows = db.prepare("SELECT entry_date FROM notebook_entries WHERE entry_date >= ?").all(weeks[0]);
      const counts = Object.fromEntries(weeks.map((w) => [w, 0]));
      for (const r of rows) { const w = mondayOf(r.entry_date); if (w in counts) counts[w] += 1; }
      const total = db.prepare("SELECT COUNT(*) AS c FROM notebook_entries").get().c;
      return { total, weeks: weeks.map((w) => ({ week_start: w, count: counts[w] })) };
    }),
    portfolio: section("portfolio", () => {
      const o = portfolio.overview(actor);
      const by = PORTFOLIO_STATUSES.map((s) => ({ key: s.key, label: s.label, count: o.pages.filter((p) => p.status === s.key).length }));
      return { pages: o.pages.length, by_status: by };
    }),
    outreach: section("outreach", () => {
      const o = outreach.listEvents(actor, { from: season.from });
      return { from: season.from, events: o.totals.events, people_reached: o.totals.people_reached, members_involved: o.totals.members_involved };
    }),
    posts: section("posts", () => {
      const r = db.prepare(`SELECT SUM(status = 'publicat') AS published, SUM(status = 'programat') AS scheduled,
        SUM(status NOT IN ('publicat', 'programat')) AS in_work, COUNT(*) AS total,
        SUM(status != 'publicat' AND planned_at IS NOT NULL AND planned_at < ?) AS overdue FROM social_posts`).get(new Date(nowMs).toISOString());
      return { total: r.total || 0, published: r.published || 0, scheduled: r.scheduled || 0, in_work: r.in_work || 0, overdue: r.overdue || 0 };
    }),
    budget: section("budget", () => {
      const s = budget.summary(actor);
      return { season: s.season, currency: s.currency, income: s.season_totals.income, spent: s.season_totals.spent,
        planned: s.season_totals.planned, available: s.balance.available, after_planned: s.balance.after_planned };
    }),
  };
}

// ─── 4. Folosirea aplicației ─────────────────────────────────────────────────────────────────
function appUsage(actor, nowMs) {
  const today = todayLocal(nowMs);
  const days = [...Array(14).keys()].reverse().map((i) => time.addDays(today, -i));
  const since = time.bucharestDayStartIso(Date.parse(`${days[0]}T12:00:00Z`));
  const usage = db.prepare("SELECT member_id, channel, cost_usd, created_at FROM ai_usage WHERE created_at >= ?").all(since);
  const perDay = Object.fromEntries(days.map((d) => [d, { date: d, messages: 0, cost_usd: 0 }]));
  for (const u of usage) {
    const d = perDay[time.utcToBucharest(Date.parse(u.created_at)).date];
    if (d) { d.messages += 1; d.cost_usd += u.cost_usd || 0; }
  }
  const top = db.prepare(`SELECT m.id, m.full_name AS name, COUNT(*) AS messages, COALESCE(SUM(u.cost_usd), 0) AS cost_usd,
      SUM(u.channel = 'web') AS web, SUM(u.channel != 'web') AS whatsapp
    FROM ai_usage u JOIN members m ON m.id = u.member_id WHERE u.created_at >= ? GROUP BY m.id ORDER BY messages DESC LIMIT 10`).all(since);
  const since30 = new Date(nowMs - 30 * DAY_MS).toISOString();
  const count = (label, sql) => {
    try { return { label, count: db.prepare(sql).get(since30).c }; } catch (err) { console.error(`[STATS] module ${label}:`, err.message); return null; }
  };
  const modules = [
    count("Intrări în caiet", "SELECT COUNT(*) AS c FROM notebook_entries WHERE created_at >= ?"),
    count("Teme predate", "SELECT COUNT(*) AS c FROM submissions WHERE submitted_at >= ?"),
    count("Taskuri create", "SELECT COUNT(*) AS c FROM tasks WHERE created_at >= ?"),
    count("Anunțuri", "SELECT COUNT(*) AS c FROM announcements WHERE created_at >= ?"),
    count("Poze încărcate", "SELECT COUNT(*) AS c FROM photos WHERE uploaded_at >= ?"),
    count("Evenimente outreach", "SELECT COUNT(*) AS c FROM outreach_events WHERE created_at >= ?"),
    count("Postări create", "SELECT COUNT(*) AS c FROM social_posts WHERE created_at >= ?"),
    count("Linii de cumpărat", "SELECT COUNT(*) AS c FROM inventory_orders WHERE created_at >= ?"),
    count("Înregistrări buget", "SELECT COUNT(*) AS c FROM budget_entries WHERE created_at >= ?"),
    count("Membri cu program în laborator", "SELECT COUNT(DISTINCT member_id) AS c FROM lab_weeks WHERE updated_at >= ?"),
  ].filter(Boolean);
  const round4 = (v) => Math.round(v * 10000) / 10000;
  return {
    days: Object.values(perDay).map((d) => ({ ...d, cost_usd: round4(d.cost_usd) })),
    totals: { messages: usage.length, cost_usd: round4(usage.reduce((n, u) => n + (u.cost_usd || 0), 0)) },
    top_members: top.map((t) => ({ ...t, cost_usd: round4(t.cost_usd) })),
    modules_last_30_days: modules,
  };
}

function overview(actor, nowMs = Date.now()) {
  assertCan(actor, "stats.view", null, "Statisticile le văd doar Team Leader-ul și Co-Leader-ul.");
  return {
    generated_at: new Date(nowMs).toISOString(),
    members: section("members", () => membersActivity(actor, nowMs)),
    attendance: section("attendance", () => attendanceAndAssignments(actor, nowMs)),
    regional: section("regional", () => regionalProgress(actor, nowMs)),
    usage: section("usage", () => appUsage(actor, nowMs)),
  };
}

module.exports = { overview };
