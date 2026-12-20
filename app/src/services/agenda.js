// Calendar agenda: one read that lines up, for ONE actor and a date range, what the Calendar page and the
// Acasă cards already show - events (meetings included), the actor's open assignments and tasks with a due date,
// and the team deadlines. No rule of its own: each part comes from its service with `actor`, so nobody sees more
// here than on the page the item comes from. Dates are Europe/Bucharest calendar days ("YYYY-MM-DD").
const { DomainError } = require("../domain/errors");
const time = require("../domain/time");
const events = require("./events");
const deadlines = require("./deadlines");
const tasks = require("./tasks");
const home = require("./home");

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 62;
const DEFAULT_DAYS = 30;

const valid = (s) => {
  const ms = Date.parse(`${s}T00:00:00Z`);
  return DAY_RE.test(s) && !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s;
};
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

// { from, to } from the query, default: today .. today + 29 (30 days).
function range({ from, to } = {}, nowMs = Date.now()) {
  const start = from || time.utcToBucharest(nowMs).date;
  const end = to || time.addDays(start, DEFAULT_DAYS - 1);
  if (!valid(start) || !valid(end)) throw new DomainError("INVALID", "Date invalide (AAAA-LL-ZZ).");
  if (end < start) throw new DomainError("INVALID", "Intervalul e inversat.");
  if (daysBetween(start, end) >= MAX_DAYS) throw new DomainError("INVALID", `Interval prea lung (maximum ${MAX_DAYS} de zile).`);
  return { from: start, to: end };
}

function agenda(actor, query = {}, nowMs = Date.now()) {
  if (!actor) throw new DomainError("FORBIDDEN", "Neautentificat.");
  const { from, to } = range(query, nowMs);
  const inDay = (d) => !!d && d >= from && d <= to;
  const startIso = new Date(time.bucharestToUtcMs(from, "00:00")).toISOString();
  const endIso = new Date(time.bucharestToUtcMs(time.addDays(to, 1), "00:00") - 1).toISOString();
  return {
    from, to,
    events: events.list(actor, { from: startIso, to: endIso }),
    deadlines: deadlines.list(actor, { nowMs }).filter((d) => inDay(d.date))
      .map((d) => ({ id: d.id, title: d.title, date: d.date, countdown: d.countdown })),
    assignments: home.myOpenAssignments(actor).filter((a) => a.due_at && inDay(time.utcToBucharest(Date.parse(a.due_at)).date))
      .map((a) => ({ id: a.id, title: a.title, due_at: a.due_at, target_label: a.target_label })),
    tasks: tasks.list(actor, { mine: true, status: "pending" }).filter((t) => inDay(t.due_date))
      .map((t) => ({ id: t.id, title: t.title, due_date: t.due_date })),
  };
}

module.exports = { agenda, range, MAX_DAYS };
