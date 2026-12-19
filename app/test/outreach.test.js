// Outreach (docs/design-caiet-outreach.md §3-4): department rights (non-tehnic stands in for the Outreach team),
// events + totals + impact table + evidence, STEM contacts + retention, sponsors (levels, benefits, hidden amounts,
// follow-up task), menu tab visibility.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("outreach");
const JURNAL_DIR = path.join(__dirname, "._outreach_jurnal");
process.env.JURNAL_DIR = JURNAL_DIR;
fs.rmSync(JURNAL_DIR, { recursive: true, force: true });
const { server } = require("../server");
const db = require("../src/db");
const { can, uiPermissions } = require("../src/domain/policy");
const rules = require("../src/domain/rules");
const outreach = require("../src/services/outreach");
const sponsors = require("../src/services/sponsors");
const { bucharestToUtcMs } = require("../src/domain/time");

let BASE, M;
const cookies = {};
async function call(who, method, p, body) {
  cookies[who] = cookies[who] || await login(BASE, M[who].phone);
  const res = await fetch(`${BASE}${p}`, { method, headers: { "Content-Type": "application/json", Cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get("content-type") || "";
  return { status: res.status, body: ct.includes("json") ? await res.json() : await res.text() };
}

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "mentor", role: "mentor" }, { key: "hn", role: "head_nontech", department: "non-tehnic" },
    { key: "nt", role: "member", department: "non-tehnic" }, { key: "t", role: "member", department: "tehnic" },
    { key: "both", role: "member", department: "ambele" }, { key: "ntPaused", role: "member", department: "non-tehnic", status: "pauza" },
  ]);
  db.prepare("UPDATE members SET first_name = 'Ioana', last_name = 'Marin', full_name = 'Ioana Marin' WHERE id = ?").run(M.nt.id);
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  env.cleanup();
  fs.rmSync(JURNAL_DIR, { recursive: true, force: true });
});

test("rights by department: non-tehnic (active) manages outreach + sponsors; amounts only for oversight; ambele/tehnic/paused don't", () => {
  const rows = {
    nt: { "outreach.manage": true, "sponsors.view": true, "sponsors.manage": true, "sponsors.view_amounts": false },
    t: { "outreach.manage": false, "sponsors.view": false, "sponsors.manage": false, "sponsors.view_amounts": false },
    both: { "outreach.manage": false, "sponsors.view": false, "sponsors.manage": false, "sponsors.view_amounts": false },
    ntPaused: { "outreach.manage": false, "sponsors.view": false, "sponsors.manage": false, "sponsors.view_amounts": false },
    mentor: { "outreach.manage": false, "sponsors.view": true, "sponsors.manage": false, "sponsors.view_amounts": true },
    hn: { "outreach.manage": true, "sponsors.view": true, "sponsors.manage": true, "sponsors.view_amounts": true },
  };
  for (const [who, exp] of Object.entries(rows)) {
    for (const [action, v] of Object.entries(exp)) assert.equal(can(M[who], action), v, `${who} ${action}`);
  }
  for (const who of ["t", "ntPaused", "both"]) assert.equal(can(M[who], "outreach.view"), true, `${who} reads outreach`);
});

test("menu: Outreach tabs per user (Sponsori only with sponsors.view)", async () => {
  const S = await import(pathToFileURL(path.join(__dirname, "../public/js/sections.js")).href);
  const tabs = (m) => S.visibleTabs(S.SECTIONS.find((s) => s.key === "outreach"), { permissions: uiPermissions(m) }).map((t) => t.key);
  // + Postări (posts.view: active members) and Poze, moved here on 2026-12-19
  assert.deepEqual(tabs(M.t), ["evenimente", "contacte", "postari", "poze"]);
  assert.deepEqual(tabs(M.nt), ["evenimente", "contacte", "sponsori", "postari", "poze"]);
  assert.deepEqual(tabs(M.mentor), ["evenimente", "contacte", "sponsori", "postari", "poze"]);
});

test("events: create (non-tehnic), validation, refusals, totals from 1 Jan 2026, impact table with „Prenume I.”", async () => {
  const ev = (over) => ({ event_date: "2026-03-14", name: "Demo la școala 5", place: "Școala 5", objective: "Să arătăm FIRST elevilor de gimnaziu",
    strategy: "Demo robot + încercare la volan", audience_type: "elevi_gimnaziu", people_reached: 80, recruited_teams: 1, recruited_mentors: 2,
    outcome: "O echipă FLL nouă în formare", member_ids: [M.nt.id, M.t.id], ...over });
  const r = await call("nt", "POST", "/api/outreach/events", ev());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.recruited_total, 3);
  assert.equal(r.body.audience_label, "Elevi (gimnaziu)");
  assert.equal((await call("t", "POST", "/api/outreach/events", ev())).status, 403);
  assert.equal((await call("both", "POST", "/api/outreach/events", ev())).status, 403);
  for (const bad of [{ people_reached: -1 }, { recruited_teams: 1.5 }, { name: "" }, { audience_type: "extraterestri" }, { event_date: "ieri" }]) {
    assert.equal((await call("nt", "POST", "/api/outreach/events", ev(bad))).status, 400, JSON.stringify(bad));
  }
  await call("hn", "POST", "/api/outreach/events", ev({ event_date: "2026-05-01", name: "Târg STEM", people_reached: 120, recruited_teams: 0, recruited_mentors: 0, recruited_volunteers: 4, member_ids: [M.nt.id] }));
  await call("hn", "POST", "/api/outreach/events", ev({ event_date: "2025-11-01", name: "Vechi", people_reached: 999 }));
  const list = (await call("t", "GET", "/api/outreach/events")).body;
  assert.equal(list.range.from, rules.PORTFOLIO_EVIDENCE_FROM);
  assert.deepEqual(list.events.map((e) => e.name), ["Târg STEM", "Demo la școala 5"]);
  assert.deepEqual({ ...list.totals }, { events: 2, people_reached: 200, recruited_total: 7, members_involved: 2,
    recruited_teams: 1, recruited_coaches: 0, recruited_mentors: 2, recruited_volunteers: 4 });
  assert.equal(list.can_manage, false);
  assert.match(list.definitions.reached, /interacționat efectiv/);
  assert.equal((await call("t", "GET", "/api/outreach/events?from=2025-01-01")).body.totals.people_reached, 1199);

  const html = (await call("t", "GET", "/api/outreach/events/print")).body;
  assert.match(html, /Impact outreach/);
  assert.match(html, /Ioana M\./);
  assert.doesNotMatch(html, /Marin/);
  assert.match(html, /<script src="\/js\/print\.js"><\/script>/);
  assert.ok(html.indexOf("Demo la școala 5") < html.indexOf("Târg STEM"), "chronological in the table");
  assert.doesNotMatch(html, /Vechi/);

  const upd = await call("nt", "PUT", `/api/outreach/events/${r.body.id}`, { people_reached: 85 });
  assert.equal(upd.body.people_reached, 85);
  assert.equal(upd.body.members.length, 2, "members kept when not in the patch");
});

test("event evidence: upload by managers of outreach, read by everyone, removed with the event", async () => {
  const ev = outreach.createEvent(M.nt, { event_date: "2026-06-01", name: "Cu dovezi", people_reached: 10 });
  const fd = new FormData();
  fd.append("files", new Blob([Buffer.from("%PDF-1.4 email")], { type: "application/pdf" }), "email-confirmare.pdf");
  const up = await fetch(`${BASE}/api/outreach/events/${ev.id}/files`, { method: "POST", headers: { Cookie: cookies.nt }, body: fd }).then((x) => x.json());
  assert.equal(up.files[0].filename, "email-confirmare.pdf");
  const fd2 = new FormData();
  fd2.append("files", new Blob([Buffer.from("x")], { type: "text/plain" }), "x.txt");
  assert.equal((await fetch(`${BASE}/api/outreach/events/${ev.id}/files`, { method: "POST", headers: { Cookie: cookies.t }, body: fd2 })).status, 403);
  const file = await fetch(`${BASE}/api/outreach/files/${up.files[0].id}`, { headers: { Cookie: cookies.t } });
  assert.equal(file.headers.get("content-type"), "application/pdf");
  const row = db.prepare("SELECT * FROM outreach_files WHERE id = ?").get(up.files[0].id);
  await call("nt", "DELETE", `/api/outreach/events/${ev.id}`);
  assert.equal(fs.existsSync(path.join(JURNAL_DIR, row.path)), false);
});

test("STEM contacts: person or organization + dates, no future; retention erases the person after 24 months, keeps the learning", async () => {
  assert.equal((await call("nt", "POST", "/api/outreach/contacts", { field: "CAD", interaction_dates: "2026-04-02" })).status, 400);
  assert.equal((await call("nt", "POST", "/api/outreach/contacts", { organization: "Firma X", interaction_dates: "" })).status, 400);
  assert.equal((await call("nt", "POST", "/api/outreach/contacts", { organization: "Firma X", interaction_dates: "2999-01-01" })).status, 400);
  assert.equal((await call("t", "POST", "/api/outreach/contacts", { organization: "Firma X", interaction_dates: "2026-04-02" })).status, 403);
  const c = (await call("nt", "POST", "/api/outreach/contacts", { person_name: "Dan Pop", organization: "Continental", field: "Embedded",
    interaction_dates: "2026-04-10, 2026-03-02", learned: "Filtru Kalman pentru odometrie", changed: "Am adăugat IMU" })).body;
  assert.deepEqual(c.interaction_dates, ["2026-03-02", "2026-04-10"]);
  assert.equal(c.last_interaction, "2026-04-10");
  assert.equal((await call("t", "GET", "/api/outreach/contacts")).body.contacts.length, 1);
  assert.equal(outreach.anonymizeOldContacts(new Date("2028-04-01T00:00:00Z")), 0, "within 24 months");
  assert.equal(outreach.anonymizeOldContacts(new Date("2028-04-11T00:00:00Z")), 1);
  const after = (await call("t", "GET", "/api/outreach/contacts")).body.contacts[0];
  assert.equal(after.person_name, null);
  assert.equal(after.organization, "Continental");
  assert.equal(after.learned, "Filtru Kalman pentru odometrie");
});

test("sponsor levels and benefits come from rules.js", () => {
  for (const [amount, level] of [[null, null], [499, null], [500, "bronze"], [1499, "bronze"], [1500, "silver"], [4999.99, "silver"], [5000, "gold"]]) {
    assert.equal(rules.sponsorLevel(amount), level, String(amount));
  }
  assert.deepEqual(rules.sponsorBenefits("bronze").map((b) => b.key), ["site", "postari", "placheta"]);
  assert.equal(rules.sponsorBenefits("gold").find((b) => b.key === "evenimente").detail, "toate evenimentele + VIP");
  assert.equal(rules.sponsorBenefits("silver").find((b) => b.key === "robot").detail, "mic");
});

test("sponsors: amounts hidden from non-tehnic members (and not changeable by them), visible to oversight; benefits checklist", async () => {
  assert.equal((await call("t", "GET", "/api/outreach/sponsors")).status, 403);
  const s = (await call("nt", "POST", "/api/outreach/sponsors", { company: "Firma Y", contact_person: "Ana", status: "contactat", amount: 9000 })).body;
  assert.equal(s.amount, null);
  assert.equal(s.amount_hidden, true);
  assert.equal(s.level, null, "the non-tehnic member's amount was ignored");
  assert.equal((await call("mentor", "PUT", `/api/outreach/sponsors/${s.id}`, { amount: 2000 })).status, 403, "mentors see, do not manage");
  const set = (await call("tl", "PUT", `/api/outreach/sponsors/${s.id}`, { amount: 2000, status: "semnat" })).body;
  assert.equal(set.amount, 2000);
  assert.equal(set.level, "silver");
  const seen = (await call("nt", "GET", "/api/outreach/sponsors")).body;
  const row = seen.sponsors.find((x) => x.id === s.id);
  assert.equal(row.amount, null);
  assert.equal(row.level, "silver");
  assert.equal(seen.summary.signed_total, null);
  assert.equal((await call("mentor", "GET", "/api/outreach/sponsors")).body.summary.signed_total, 2000);
  await call("nt", "PUT", `/api/outreach/sponsors/${s.id}`, { amount: 1, notes: "a trimis logo" });
  assert.equal(db.prepare("SELECT amount FROM sponsors WHERE id = ?").get(s.id).amount, 2000, "a hidden amount survives an edit");
  const ticked = (await call("nt", "PUT", `/api/outreach/sponsors/${s.id}/benefits`, { key: "robot", done: true })).body;
  assert.equal(ticked.benefits.find((b) => b.key === "robot").done, true);
  await call("tl", "PUT", `/api/outreach/sponsors/${s.id}`, { amount: 600 });
  assert.equal((await call("nt", "PUT", `/api/outreach/sponsors/${s.id}/benefits`, { key: "robot", done: true })).status, 400, "no logo on the robot at Bronze");
  assert.equal((await call("nt", "POST", "/api/outreach/sponsors", { company: "Z", status: "pe jumatate" })).status, 400);
});

test("sponsor follow-up: one task + 09:00 reminder for the owner, moved with the date, removed when cleared / sponsor deleted", async () => {
  const s = sponsors.create(M.hn, { company: "Firma F", status: "in_discutie", owner_id: M.nt.id, follow_up_date: "2030-01-15" });
  const task = () => db.prepare("SELECT * FROM tasks WHERE id = (SELECT follow_up_task_id FROM sponsors WHERE id = ?)").get(s.id);
  let t = task();
  assert.equal(t.kind, "sponsor_followup");
  assert.equal(t.assigned_member_id, M.nt.id);
  assert.equal(t.title, "Follow-up sponsor: Firma F");
  assert.equal(t.due_date, "2030-01-15");
  assert.equal(Date.parse(t.remind_at), bucharestToUtcMs("2030-01-15", "09:00"));
  sponsors.update(M.hn, s.id, { follow_up_date: "2030-02-01" });
  assert.equal(task().id, t.id, "the same task moves");
  assert.equal(task().due_date, "2030-02-01");
  sponsors.update(M.hn, s.id, { follow_up_date: null });
  assert.equal(db.prepare("SELECT 1 FROM tasks WHERE id = ?").get(t.id), undefined);
  sponsors.update(M.hn, s.id, { follow_up_date: "2030-03-01" });
  t = task();
  sponsors.remove(M.hn, s.id);
  assert.equal(db.prepare("SELECT 1 FROM tasks WHERE id = ?").get(t.id), undefined);
  const past = sponsors.create(M.hn, { company: "Trecut", status: "contactat", owner_id: M.nt.id, follow_up_date: "2026-01-02" });
  assert.equal(db.prepare("SELECT remind_at FROM tasks WHERE id = ?").get(past.follow_up_task_id).remind_at, null, "no reminder in the past");
});

test("retention: the contact person of a refused sponsor is erased after 24 months", () => {
  const s = sponsors.create(M.hn, { company: "Refuz SRL", contact_person: "Mihai", status: "refuzat" });
  db.prepare("UPDATE sponsors SET updated_at = ? WHERE id = ?").run("2026-01-01T00:00:00.000Z", s.id);
  assert.equal(sponsors.anonymizeRefused(new Date("2027-12-01T00:00:00Z")), 0);
  assert.equal(sponsors.anonymizeRefused(new Date("2028-01-02T00:00:00Z")), 1);
  assert.equal(db.prepare("SELECT contact_person FROM sponsors WHERE id = ?").get(s.id).contact_person, null);
});
