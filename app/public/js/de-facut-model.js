// „De făcut” list model (docs/design-de-facut.md): assignments (teme), tasks, reminders and to-do points of group assignments in ONE list.
// Pure - no imports, no DOM - so the node tests can run it. Rights are never decided here: rows carry what the server
// allows (`can_edit`, `can_manage`, ...) and a scope/filter exists only when the viewer's data has something behind it.

// "Ștefan Țicu" -> "stefan ticu": diacritics and case do not matter in search.
export const fold = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export const KIND_LABELS = { tema: "Temă", punct: "Punct de temă", task: "Task", reminder: "Reminder", batch: "Reminder de grup" };
export const SUBMISSION_STATUS = { de_facut: ["De făcut", ""], predat: ["Predat", "badge-warn"], de_refacut: ["De refăcut", "badge-danger"], acceptat: ["Acceptat", "badge-ok"] };

const time = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? null : t; };
// A task's due date is a day (YYYY-MM-DD): it is over when that day is.
const endOfDay = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? time(`${d}T23:59:59`) : time(d));

function baseItem(o) {
  return { who: "", action: "", status: null, waiting: 0, progress: null, scopes: ["all"], at: null, atKind: null, remindAt: null, reminded: false, ...o };
}

function taskItem(t, meId) {
  const mine = t.assigned_member_id === meId;
  const due = t.due_date ? endOfDay(t.due_date) : null;
  const remind = t.remind_at ? time(t.remind_at) : null;
  const done = t.status === "done";
  return baseItem({
    key: `t:${t.id}`, kind: t.remind_at && !t.due_date ? "reminder" : "task", id: t.id, title: t.title, raw: t,
    state: done ? "done" : "open",
    at: due !== null ? due : remind, atKind: due !== null ? "due" : remind !== null ? "remind" : null,
    dueDate: t.due_date || null, remindAt: t.remind_at || null, reminded: !!t.reminded,
    who: mine ? "" : t.assigned_name || "",
    status: done ? { text: "Gata", cls: "badge-ok" } : { text: "De făcut", cls: "" },
    checkable: true,
    scopes: [...(mine ? ["mine"] : []), ...(!mine && t.created_by === meId ? ["given"] : []), "all"],
  });
}

// One row for a reminder set for a whole audience (the creator sees it once, with its progress).
function batchItem(tasks, meId) {
  const t = tasks[0];
  const done = tasks.filter((x) => x.status === "done").length;
  const remind = time(t.remind_at);
  return baseItem({
    key: `b:${t.batch_id}`, kind: "batch", id: t.batch_id, title: t.title, raw: t, batch: tasks,
    state: done === tasks.length ? "done" : "open",
    at: remind, atKind: remind !== null ? "remind" : null, remindAt: t.remind_at || null, reminded: !!t.reminded,
    progress: { done, total: tasks.length },
    action: `${done} din ${tasks.length} gata`,
    scopes: [...(t.created_by === meId ? ["given"] : []), "all"],
  });
}

function assignmentItem(a, meId, points) {
  const due = a.due_at ? time(a.due_at) : null;
  const archived = a.status === "inchisa";
  const sub = a.my_submission || null;
  const left = points || 0;
  const pts = left ? `${left} ${left === 1 ? "punct" : "puncte"} de făcut` : "";
  let state = archived ? "archived" : "open";
  let status = null;
  let action = "";
  if (archived) status = { text: "Închisă", cls: "" };
  else if (sub) {
    const [text, cls] = SUBMISSION_STATUS[sub.status] || [sub.status, ""];
    status = { text, cls };
    // What is still on me: hand it in / redo it. Handed in or accepted = nothing left (collapsed at the bottom).
    if (sub.status === "de_facut") action = ["De predat", pts].filter(Boolean).join(" · ");
    else if (sub.status === "de_refacut") action = ["De refăcut și predat din nou", pts].filter(Boolean).join(" · ");
    else { state = "done"; action = sub.status === "predat" ? "Predat, așteaptă verificarea" : "Acceptată"; }
  }
  const waiting = a.waiting || 0;
  if (waiting) { state = "open"; action = waiting === 1 ? "1 predare de verificat" : `${waiting} predări de verificat`; }
  const p = a.progress;
  const progressText = p ? `${p.acceptat} acceptate · ${p.predat} de verificat · ${p.de_facut + p.de_refacut} nepredate (din ${p.total})` : "";
  return baseItem({
    key: `a:${a.id}`, kind: "tema", id: a.id, title: a.title, raw: a,
    state, at: due, atKind: due !== null ? "due" : null, dueAt: a.due_at || null,
    who: `${a.target_label || ""}${a.mode === "grup" ? " · de grup" : ""}`,
    action, status, waiting, progress: null, progressText,
    scopes: [...(a.__mine ? ["mine"] : []), ...(a.created_by === meId || a.__given ? ["given"] : []), "all"],
  });
}

function pointItem(p) {
  const due = p.due_at ? time(p.due_at) : null;
  return baseItem({
    key: `p:${p.submission_id}:${p.todo_id}`, kind: "punct", id: p.todo_id, title: p.text, raw: p,
    state: "open", at: due, atKind: due !== null ? "due" : null, dueAt: p.due_at || null,
    who: p.assignment_title || "", action: "Punct din tema de grup", status: { text: "De făcut", cls: "" },
    checkable: true, scopes: ["mine", "all"],
  });
}

// data: { tasks, assignments: [{...summary, __mine?, __given?, waiting?}], todos, meId }.
// A group reminder is ONE row for whoever sees several of its tasks; the viewer's own task of it stays under „Ale mele”.
export function buildItems({ tasks = [], assignments = [], todos = [], meId }) {
  const byBatch = new Map();
  for (const t of tasks) if (t.batch_id) byBatch.set(t.batch_id, [...(byBatch.get(t.batch_id) || []), t]);
  const collapsed = new Set([...byBatch].filter(([, list]) => list.some((t) => t.assigned_member_id !== meId)).map(([id]) => id));
  const out = [];
  const shown = new Set();
  for (const t of tasks) {
    if (!t.batch_id || !collapsed.has(t.batch_id)) { out.push(taskItem(t, meId)); continue; }
    if (t.assigned_member_id === meId) { const own = taskItem(t, meId); own.scopes = ["mine"]; out.push(own); }
    if (!shown.has(t.batch_id)) { shown.add(t.batch_id); out.push(batchItem(byBatch.get(t.batch_id), meId)); }
  }
  const left = new Map();
  for (const p of todos) left.set(p.assignment_id, (left.get(p.assignment_id) || 0) + 1);
  for (const a of assignments) out.push(assignmentItem(a, meId, left.get(a.id)));
  for (const p of todos) out.push(pointItem(p));
  return out;
}

// ─── Search, filters, sort ───

export function matchesQuery(it, q) {
  const terms = fold(q).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = [it.title, it.who, KIND_LABELS[it.kind], it.status && it.status.text].map(fold).filter(Boolean);
  return terms.every((t) => hay.some((h) => h.includes(t)));
}

export const TYPE_OPTIONS = [["", "Toate"], ["teme", "Teme"], ["taskuri", "Taskuri"], ["remindere", "Remindere"]];
const TYPE_KINDS = { teme: ["tema", "punct"], taskuri: ["task", "reminder", "batch"], remindere: ["reminder", "batch"] };

export const STATUS_OPTIONS = [["", "De făcut"], ["gata", "Terminate"], ["arhiva", "Arhivă (teme închise)"], ["de_verificat", "De verificat"], ["toate", "Toate"]];

export const SORT_OPTIONS = [["termen", "Termen (cel mai apropiat)"], ["titlu", "Titlu (A–Z)"], ["tip", "Tip"]];
const byTitle = (a, b) => String(a.title).localeCompare(String(b.title), "ro");
const KIND_ORDER = ["tema", "punct", "task", "reminder", "batch"];
// Nearest date first (overdue ones are the oldest dates, so they lead), no date last.
const byDate = (a, b) => (a.at === null) - (b.at === null) || (a.at - b.at) || byTitle(a, b);
const SORTS = {
  termen: byDate,
  titlu: byTitle,
  tip: (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || byDate(a, b),
};
export const sortItems = (items, key) => [...items].sort(SORTS[key] || byDate);

export const isOverdue = (it, now = Date.now()) => it.state === "open" && it.atKind === "due" && it.at !== null && it.at < now;

// Which scopes the viewer can switch to (only those with something behind them). `canGive`: may create a temă (server: /targets).
export function availableScopes(items, { canGive = false } = {}) {
  const out = [["mine", "Ale mele"]];
  if (items.some((i) => !i.scopes.includes("mine"))) out.push(["all", "Toate"]);
  if (canGive || items.some((i) => i.scopes.includes("given"))) out.push(["given", "Date de mine"]);
  return out;
}

// Landing scope: „Ale mele”, unless there is nothing to do there and the viewer has things they gave (a leader).
export function defaultScope(items) {
  const open = (s) => items.some((i) => i.scopes.includes(s) && i.state === "open");
  return !open("mine") && open("given") ? "given" : "mine";
}

export const hasReview = (items) => items.some((i) => i.waiting > 0);

// -> { main, rest }: `main` is the list, `rest` the done ones to fold at the bottom (default view and „Toate”).
export function view(items, f = {}) {
  const scope = f.scope || "mine";
  const kinds = f.type ? TYPE_KINDS[f.type] : null;
  const pool = items.filter((i) => i.scopes.includes(scope) && (!kinds || kinds.includes(i.kind)) && matchesQuery(i, f.q || ""));
  const sorted = sortItems(pool, f.sort || "termen");
  const st = f.status || "";
  if (st === "gata") return { main: sorted.filter((i) => i.state === "done"), rest: [] };
  if (st === "arhiva") return { main: sorted.filter((i) => i.state === "archived"), rest: [] };
  if (st === "de_verificat") return { main: sorted.filter((i) => i.waiting > 0), rest: [] };
  const open = sorted.filter((i) => i.state === "open");
  const rest = sorted.filter((i) => i.state === "done" || (st === "toate" && i.state === "archived"));
  return { main: open, rest };
}

export const countLabel = (n) => (n === 1 ? "1 element" : `${n} elemente`);
