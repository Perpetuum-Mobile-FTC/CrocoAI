// Acasă (docs/design-pachet-b.md B1): every card of the personal home page in ONE call, built only from the
// domain services with `actor`. Each card is guarded: a card the actor may not see (DomainError) is null, a bug in
// one card never takes the page down. No permission logic here - the services / policy.js decide.
const { DomainError } = require("../domain/errors");
const { can } = require("../domain/policy");
const { hasAttendanceDuty, HOME_URGENT_DAYS } = require("../domain/rules");
const profileDomain = require("../domain/profile");
const time = require("../domain/time");
const db = require("../db");
const members = require("./members");
const deadlines = require("./deadlines");
const announcements = require("./announcements");
const assignments = require("./assignments");
const tasks = require("./tasks");
const meetings = require("./meetings");
const attendance = require("./attendance");
const absences = require("./absences");
const documents = require("./documents");
const applications = require("./applications");
const registration = require("./registration");
const behaviors = require("./behaviors");
const inventory = require("./inventory");
const nontechRoles = require("./nontech-roles");
const portfolio = require("./portfolio");
const labSchedule = require("./lab-schedule");
const budget = require("./budget");

// Names of the cards that failed with a real error while building the current summary (summary() is synchronous,
// so one module-level list is safe). A DomainError is "not for you" -> null with no error; a bug -> null + listed in
// `errors`, so the UI can say "could not load" instead of silently hiding the card.
let failed = [];
function card(name, fn) {
  try { return fn(); }
  catch (err) {
    if (!(err instanceof DomainError)) { console.error(`[HOME] card ${name}:`, err.message); failed.push(name); }
    return null;
  }
}

// „De verificat”: only what the actor is entitled to decide. `verify` / `requests` are the two numbers of the
// Acasă cards (null = the actor decides nothing of that kind); `items` is the detailed list (zero rows left out).
function reviewData(actor) {
  const items = [];
  let verifyEntitled = false;
  let requestsEntitled = false;
  const subs = assignments.toReview(actor);
  if (subs.length || can(actor, "assignments.view_all") || can(actor, "assignments.view_dept")) verifyEntitled = true;
  const waiting = subs.reduce((n, a) => n + a.waiting, 0);
  if (waiting) items.push({ key: "predari", label: waiting === 1 ? "predare de verificat" : "predări de verificat", count: waiting, link: subs.length === 1 ? `/teme/${subs[0].id}` : "/teme?filtru=de-verificat" });
  if (can(actor, "absence.decide")) {
    verifyEntitled = true;
    const n = absences.list(actor, { status: "pending" }).length;
    if (n) items.push({ key: "motivari", label: n === 1 ? "cerere de motivare" : "cereri de motivare", count: n, link: "/sedinte?tab=prezenta" });
  }
  const contests = behaviors.contestsToDecide(actor);
  if (contests.length) {
    verifyEntitled = true;
    items.push({ key: "contestatii", label: contests.length === 1 ? "contestație de analizat" : "contestații de analizat", count: contests.length, link: `/membri/${contests[0].member_id}?tab=comportamente` });
  }
  if (can(actor, "members.manage")) {
    requestsEntitled = true;
    const n = registration.listRoleRequests(actor).length;
    if (n) items.push({ key: "roluri", label: n === 1 ? "cerere de rol" : "cereri de rol", count: n, link: "/admin?tab=cereri-rol" });
  }
  if (can(actor, "onboarding.start")) {
    requestsEntitled = true;
    const n = applications.pendingCount(actor);
    if (n) items.push({ key: "inscrieri", label: n === 1 ? "cerere de înscriere" : "cereri de înscriere", count: n, link: "/echipa?tab=cereri" });
  }
  const sum = (keys) => items.filter((i) => keys.includes(i.key)).reduce((n, i) => n + i.count, 0);
  const firstLink = (keys, fallback) => (items.find((i) => keys.includes(i.key)) || { link: fallback }).link;
  return {
    items: verifyEntitled || requestsEntitled ? items : null,
    verify: verifyEntitled ? { value: sum(["predari", "motivari", "contestatii"]), link: firstLink(["predari", "motivari", "contestatii"], "/teme?filtru=de-verificat") } : null,
    requests: requestsEntitled ? { value: sum(["roluri", "inscrieri"]), link: firstLink(["roluri", "inscrieri"], "/echipa?tab=cereri") } : null,
  };
}
const review = (actor) => reviewData(actor).items;

// Which personal cards apply to this account (not a permission: mentors/alumni have no attendance duty and
// none of the student paperwork) - the UI draws only these.
function cardsFor(actor) {
  const student = hasAttendanceDuty(actor);
  return { attendance: student, absence_request: student && can(actor, "absence.request"), documents: student };
}

// "Temele mele": active assignments the actor still has to do or redo (also the app icon badge, services/devices.js).
function myOpenAssignments(actor) {
  return assignments.list(actor, { scope: "mine", status: "activa" })
    .filter((a) => a.my_submission && ["de_facut", "de_refacut"].includes(a.my_submission.status));
}

const daysFromToday = (date, today) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
const earliest = (dates) => dates.filter(Boolean).sort()[0] || null;

// The number cards of Acasă, in display order: { key, value, link, urgent, ... }. A card exists only when the actor
// has the data for it (null source = no card); urgency is decided here, from rules.HOME_URGENT_DAYS, never in the UI.
function numbersFor(s, rv, today) {
  const out = [];
  const deadlineCard = (key, link, dates) => {
    const due = earliest(dates);
    const dueIn = due ? daysFromToday(due, today) : null;
    return { key, link, due_in_days: dueIn, urgent: dueIn !== null && dueIn <= HOME_URGENT_DAYS };
  };
  if (s.assignments) {
    out.push({ ...deadlineCard("teme", "/teme", s.assignments.map((a) => a.due_at && time.utcToBucharest(Date.parse(a.due_at)).date)), value: s.assignments.length });
  }
  if (s.todos) out.push({ ...deadlineCard("todo", "/teme?tab=taskuri", s.todos.map((t) => t.due_date)), value: s.todos.length });
  const next = s.meetings && s.meetings[0];
  if (next) out.push({ key: "sedinta", link: "/sedinte", value: daysFromToday(next.date, today), due_in_days: daysFromToday(next.date, today), urgent: false, date: next.date, time: next.time || null, title: next.title });
  const st = s.attendance && s.attendance.stats;
  if (st && st.pct != null) out.push({ key: "prezenta", link: "#prezenta-mea", value: st.pct, urgent: !!(st.signals && st.signals.length), signals: (st.signals || []).length });
  if (s.documents) out.push({ key: "documente", link: "/documente", value: s.documents.length, urgent: s.documents.length > 0, rejected: s.documents.filter((d) => d.status === "respins").length });
  if (rv.verify) out.push({ key: "de_verificat", link: rv.verify.link, value: rv.verify.value, urgent: false });
  if (rv.requests) out.push({ key: "cereri_noi", link: rv.requests.link, value: rv.requests.value, urgent: false });
  if (s.inventory) out.push({ key: "de_cumparat", link: s.inventory.link, value: s.inventory.count, urgent: false, totals: s.inventory.totals, unpriced: s.inventory.unpriced });
  return out;
}

// Finite setup steps behind the „Ce ai de făcut” progress bar: only what applies to this account.
// profile = null for roles without student paperwork; nontech_role = null when it does not apply.
function setupFor(actor, cards) {
  const hasChosen = () => !!db.prepare("SELECT 1 FROM nontech_choices WHERE member_id = ?").get(actor.id);
  return {
    // by_leader: fields the member cannot edit in „Contul meu” (birthdate, guardian) - they need a completion link.
    profile: !cards.attendance ? null : card("setup_profile", () => {
      const missing = members.myMissingFields(actor);
      const labels = (list) => list.map((f) => profileDomain.FIELD_LABELS[f] || f);
      return { missing: labels(missing), by_leader: labels(missing.filter((f) => !profileDomain.OWN_EDITABLE.includes(f))) };
    }),
    documents: !cards.documents ? null : card("setup_documents", () => {
      const all = documents.myStatus(actor, actor.id);
      return { total: all.length, uploaded: all.filter((d) => d.document && d.document.status !== "respins").length };
    }),
    nontech_role: card("setup_nontech", () => {
      if (!can(actor, "nontech_roles.choose")) return null;
      const chosen = hasChosen();
      return nontechRoles.homeCard(actor) || chosen ? { chosen } : null;
    }),
  };
}

function summary(actor) {
  failed = [];
  const cards = cardsFor(actor);
  const today = time.utcToBucharest(Date.now()).date;
  const rv = card("review", () => reviewData(actor)) || { items: null, verify: null, requests: null };
  const out = {
    cards,
    deadlines: card("deadlines", () => deadlines.list(actor)),
    announcements: card("announcements", () => announcements.list(actor, { limit: 3 })),
    can_publish: can(actor, "announcements.publish"),
    assignments: card("assignments", () => myOpenAssignments(actor)
      .sort((x, y) => (x.due_at || "9999").localeCompare(y.due_at || "9999"))
      .map((a) => ({ id: a.id, title: a.title, due_at: a.due_at, status: a.my_submission.status, target_label: a.target_label }))),
    todos: card("todos", () => tasks.list(actor, { mine: true, status: "pending" })
      .map((t) => ({ id: t.id, title: t.title, due_date: t.due_date, remind_at: t.remind_at, reminded: !!t.reminded }))),
    meetings: card("meetings", () => meetings.upcomingMine(actor).slice(0, 5)),
    attendance: !cards.attendance ? null : card("attendance", () => ({
      stats: attendance.statsFor(actor, actor.id),
      pending_absences: absences.list(actor, { member_id: actor.id, status: "pending" }),
    })),
    documents: !cards.documents ? null : card("documents", () => documents.myStatus(actor, actor.id)
      .filter((d) => !d.document || d.document.status === "respins")
      .map((d) => ({ key: d.key, title: d.title, status: d.document ? d.document.status : "lipsa" }))),
    behaviors: !can(actor, "behaviors.receive", actor) ? null : card("behaviors", () => {
      const b = behaviors.listFor(actor, actor.id);
      return { season: b.season, counts: b.counts, tiktok: b.tiktok, items: b.items.slice(0, 3) };
    }),
    nontech_role: card("nontech_role", () => nontechRoles.homeCard(actor)),
    review: rv.items,
    inventory: !can(actor, "inventory.view") ? null : card("inventory", () => inventory.homeCard(actor)), // design-inventar.md §6
    portfolio: card("portfolio", () => portfolio.myOpenPages(actor)), // design-portofoliu.md §5
    lab_today: !can(actor, "lab.view") ? null : card("lab_today", () => labSchedule.today(actor)),
    budget: card("budget", () => budget.homeCard(actor)),
    setup: setupFor(actor, cards),
  };
  out.numbers = card("numbers", () => numbersFor(out, rv, today)) || [];
  out.errors = failed;
  return out;
}

module.exports = { summary, review, cardsFor, myOpenAssignments };
