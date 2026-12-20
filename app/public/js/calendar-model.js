// Calendar list model: turns GET /api/calendar/agenda into items grouped by day. Pure - no imports, no DOM - so the node
// tests can run it. Days are "YYYY-MM-DD" in the viewer's local time (same as the month grid); `today` is passed in.

const WEEKDAYS = ["duminică", "luni", "marți", "miercuri", "joi", "vineri", "sâmbătă"];
const MONTHS = ["ianuarie", "februarie", "martie", "aprilie", "mai", "iunie", "iulie", "august", "septembrie", "octombrie", "noiembrie", "decembrie"];

const p2 = (n) => String(n).padStart(2, "0");
export const dayKey = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const timeOf = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };

// Next day's key (DST-safe: calendar arithmetic on the local date).
export function addDays(day, n) {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

// A competition day = an event of type "competitie" (regional / național / internațional is its competition_level).
// League meets stay type "eveniment" (the type "competitie" asks every minor for travel papers), so they are known by name.
const MEET_RE = /\b(ftc|league)\b.*\bmeet\b/i;
export const isCompetition = (item) => item.kind === "event"
  && (item.type === "competitie" || (item.type === "eveniment" && MEET_RE.test(item.title || "")));

// Flat, sorted items. kind: event | deadline | assignment | task. `time` is "" for items that have a day only.
export function agendaItems(data) {
  const out = [];
  for (const ev of data.events || []) {
    const d = new Date(ev.start_time);
    if (isNaN(d)) continue;
    out.push({ key: `e${ev.id}-${ev.start_time}`, kind: "event", day: dayKey(d), time: timeOf(d), title: ev.title, type: ev.type, level: ev.competition_level || null,
      location: ev.location || "", event: ev });
  }
  for (const dl of data.deadlines || []) out.push({ key: `d${dl.id}`, kind: "deadline", day: dl.date, time: "", title: dl.title, note: dl.countdown || "" });
  for (const a of data.assignments || []) {
    const d = new Date(a.due_at);
    if (isNaN(d)) continue;
    out.push({ key: `a${a.id}`, kind: "assignment", day: dayKey(d), time: timeOf(d), title: a.title, href: `/teme/${a.id}`, note: a.target_label || "" });
  }
  for (const t of data.tasks || []) out.push({ key: `t${t.id}`, kind: "task", day: t.due_date, time: "", title: t.title, href: "/teme?tab=taskuri" });
  // by day; inside a day the timed items by hour, then the ones with a day only (deadlines, tasks)
  const order = { event: 0, assignment: 1, deadline: 2, task: 3 };
  return out.sort((a, b) => a.day.localeCompare(b.day) || (a.time ? 0 : 1) - (b.time ? 0 : 1) || a.time.localeCompare(b.time) || order[a.kind] - order[b.kind] || a.title.localeCompare(b.title, "ro"));
}

export function groupByDay(items) {
  const days = [];
  for (const it of items) {
    const last = days[days.length - 1];
    if (last && last.day === it.day) last.items.push(it);
    else days.push({ day: it.day, items: [it] });
  }
  return days;
}

// "Azi" / "Mâine" / "joi" + the date ("24 decembrie", with the year when it is not this one).
export function dayLabel(day, today) {
  const d = parseDay(day);
  const t = parseDay(today);
  const date = `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== t.getFullYear() ? ` ${d.getFullYear()}` : ""}`;
  const weekday = WEEKDAYS[d.getDay()];
  if (day === today) return { lead: "Azi", weekday, date };
  if (day === addDays(today, 1)) return { lead: "Mâine", weekday, date };
  return { lead: weekday.charAt(0).toUpperCase() + weekday.slice(1), weekday, date };
}

// First view: the one saved on this device, else the list on a phone and the month on a wide screen.
export const VIEWS = ["lista", "luna"];
export function startView(saved, width) {
  if (VIEWS.includes(saved)) return saved;
  return width >= 900 ? "luna" : "lista";
}

// Items of the month grid by day.
export function itemsByDay(items) {
  const m = {};
  for (const it of items) (m[it.day] = m[it.day] || []).push(it);
  return m;
}
