// De făcut (/teme): Teme + Taskuri on one page (docs/design-de-facut.md): pure list model (search, filters, sort, done fold),
// old URLs -> filters / popups, audiences from the server (no role list in the SPA), wiring.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const { initEnv, makeMembers } = require("./_assign-env");

const env = initEnv("de_facut");
const db = require("../src/db");
const reminders = require("../src/services/reminders");

const PUBLIC = path.join(__dirname, "..", "public");
let M;
before(() => {
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" },
    { key: "co", role: "co_leader" },
    { key: "ht", role: "head_tech", department: "tehnic" },
    { key: "hn", role: "head_nontech", department: "non-tehnic" },
    { key: "a", role: "member" },
  ]);
});
after(() => { db.close(); env.cleanup(); });

async function esm(rel) {
  const tmp = path.join(os.tmpdir(), `crocoai-${path.basename(rel, ".js")}-${process.pid}.mjs`);
  fs.copyFileSync(path.join(PUBLIC, rel), tmp);
  try { return await import(pathToFileURL(tmp).href); } finally { fs.unlinkSync(tmp); }
}

const ME = 7;
const NOW = Date.parse("2030-03-10T12:00:00Z");
const task = (o) => ({ id: 1, title: "Task", status: "pending", assigned_member_id: ME, created_by: ME, due_date: null, remind_at: null, reminded: 0, batch_id: null, ...o });
const tema = (o) => ({ id: 1, title: "Temă", status: "activa", mode: "individual", target_label: "Departament Tehnic", created_by: 99, due_at: null, my_submission: { id: 1, status: "de_facut" }, __mine: true, ...o });

test("one list: type label, deadline / reminder and what is left; nearest date first, overdue leading, no date last", async () => {
  const m = await esm("js/de-facut-model.js");
  const items = m.buildItems({
    meId: ME,
    tasks: [task({ id: 1, title: "Fără dată" }), task({ id: 2, title: "Mâine", due_date: "2030-03-11" }), task({ id: 3, title: "Ieri", due_date: "2030-03-09" }),
      task({ id: 4, title: "Aminteste", remind_at: "2030-03-12T10:00:00.000Z", assigned_name: "Eu" })],
    assignments: [tema({ id: 5, title: "Raport", due_at: "2030-03-10T15:00:00.000Z" }), tema({ id: 6, title: "Gata", my_submission: { id: 2, status: "predat" } })],
    todos: [{ submission_id: 9, todo_id: 3, text: "Taie lemnul", assignment_id: 5, assignment_title: "Raport", due_at: "2030-03-10T15:00:00.000Z" }],
  });
  const by = (t) => items.find((i) => i.title === t);
  assert.deepEqual([by("Aminteste").kind, by("Mâine").kind, by("Raport").kind, by("Taie lemnul").kind], ["reminder", "task", "tema", "punct"]);
  assert.equal(by("Raport").action, "De predat · 1 punct de făcut", "what the student still has to do");
  assert.equal(by("Gata").state, "done", "handed in = nothing left to do");
  const { main, rest } = m.view(items, { scope: "mine" });
  assert.deepEqual(main.map((i) => i.title), ["Ieri", "Raport", "Taie lemnul", "Mâine", "Aminteste", "Fără dată"]);
  assert.equal(main[0].title, "Ieri");
  assert.equal(main[main.length - 1].title, "Fără dată");
  assert.equal(m.isOverdue(by("Ieri"), NOW), true);
  assert.equal(m.isOverdue(by("Mâine"), NOW), false);
  assert.deepEqual(rest.map((i) => i.title), ["Gata"], "done items fold at the bottom");
  assert.equal(m.view(items, { scope: "mine", status: "gata" }).main.length, 1);
});

test("search ignores diacritics and case; type, status (arhivă, de verificat) and sort filters", async () => {
  const m = await esm("js/de-facut-model.js");
  const items = m.buildItems({
    meId: ME,
    tasks: [task({ id: 1, title: "Cumpără șuruburi" }), task({ id: 2, title: "Reminder baterii", remind_at: "2030-03-12T10:00:00.000Z" })],
    assignments: [tema({ id: 3, title: "Închisă veche", status: "inchisa" }), tema({ id: 4, title: "De corectat", my_submission: null, waiting: 2, __mine: false, created_by: ME, __given: true })],
    todos: [],
  });
  const titles = (f) => m.view(items, { scope: "all", ...f }).main.map((i) => i.title);
  assert.deepEqual(titles({ q: "SURUBURI" }), ["Cumpără șuruburi"]);
  assert.deepEqual(titles({ q: "cumpara suruburi" }), ["Cumpără șuruburi"]);
  assert.deepEqual(titles({ type: "remindere" }), ["Reminder baterii"]);
  assert.deepEqual(titles({ type: "teme" }), ["De corectat"]);
  assert.deepEqual(titles({ type: "taskuri" }).sort(), ["Cumpără șuruburi", "Reminder baterii"]);
  assert.deepEqual(titles({ status: "arhiva" }), ["Închisă veche"]);
  assert.deepEqual(titles({ status: "de_verificat" }), ["De corectat"]);
  assert.ok(!titles({}).includes("Închisă veche"), "archive only under its filter");
  assert.deepEqual(titles({ sort: "titlu", type: "taskuri" }), ["Cumpără șuruburi", "Reminder baterii"]);
  assert.equal(m.hasReview(items), true);
});

test("scopes exist only when there is something behind them; a leader with nothing to do lands on „Date de mine”", async () => {
  const m = await esm("js/de-facut-model.js");
  const mineOnly = m.buildItems({ meId: ME, tasks: [task({})], assignments: [], todos: [] });
  assert.deepEqual(m.availableScopes(mineOnly).map((s) => s[0]), ["mine"]);
  assert.deepEqual(m.availableScopes(mineOnly, { canGive: true }).map((s) => s[0]), ["mine", "given"]);
  const leader = m.buildItems({ meId: ME, tasks: [task({ id: 2, assigned_member_id: 3, assigned_name: "Ana Test" })], assignments: [], todos: [] });
  assert.deepEqual(m.availableScopes(leader).map((s) => s[0]), ["mine", "all", "given"]);
  assert.equal(m.defaultScope(leader), "given");
  assert.equal(m.defaultScope(mineOnly), "mine");
});

test("a group reminder is ONE row for whoever sees several of its tasks (own task stays under „Ale mele”)", async () => {
  const m = await esm("js/de-facut-model.js");
  const b = (id, member, status) => task({ id, title: "Aduceți afișele", assigned_member_id: member, created_by: ME, batch_id: 4, batch_audience: "tehnic", status, remind_at: "2030-03-12T10:00:00.000Z" });
  const items = m.buildItems({ meId: ME, tasks: [b(1, 1, "done"), b(2, 2, "pending"), b(3, 3, "pending")], assignments: [], todos: [] });
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].kind, items[0].progress, items[0].scopes], ["batch", { done: 1, total: 3 }, ["given", "all"]]);
  // a member only sees their own task of it: a normal reminder row
  const own = m.buildItems({ meId: 2, tasks: [b(2, 2, "pending")], assignments: [], todos: [] });
  assert.deepEqual([own.length, own[0].kind], [1, "reminder"]);
  // the creator who is also in the audience keeps their own task under „Ale mele”
  const both = m.buildItems({ meId: 2, tasks: [b(2, 2, "pending"), b(3, 3, "pending")], assignments: [], todos: [] });
  assert.equal(m.view(both, { scope: "mine" }).main.length, 1);
  assert.equal(m.view(both, { scope: "all" }).main.length, 1);
});

test("old links: ?tab=taskuri|teme, /taskuri, /remindere, ?filtru=de-verificat are filters; /teme/:id, ?task, ?grup are popups", async () => {
  const u = await esm("js/legacy-urls.js");
  const s = (p, q = "") => u.deFacutState(p, q);
  assert.equal(s("/teme").canonical, null);
  assert.deepEqual([s("/teme", "?tab=taskuri").type, s("/teme", "?tab=taskuri").canonical], ["taskuri", "/teme"]);
  assert.equal(s("/teme", "?tab=teme").type, "teme");
  for (const p of ["/taskuri", "/remindere"]) assert.deepEqual([s(p).type, s(p).canonical], ["taskuri", "/teme"], p);
  assert.deepEqual([s("/teme", "?filtru=de-verificat").status, s("/teme", "?filtru=de-verificat").canonical], ["de_verificat", "/teme"]);
  assert.deepEqual([s("/teme/12").assignmentId, s("/teme/12").canonical], ["12", null]);
  assert.deepEqual([s("/teme", "?task=5").taskId, s("/teme", "?task=5").canonical], ["5", null]);
  assert.equal(s("/teme", "?grup=3").batchId, "3");
  assert.equal(s("/teme", "?task=abc").taskId, "", "only numbers open a popup");
  assert.equal(s("/echipa"), null);
});

test("who may set a group reminder comes from the server (policy), the SPA has no role list", () => {
  assert.deepEqual(reminders.audiencesFor(M.tl), ["tehnic", "non-tehnic", "echipa"]);
  assert.deepEqual(reminders.audiencesFor(M.co), ["tehnic", "non-tehnic", "echipa"]);
  assert.deepEqual(reminders.audiencesFor(M.ht), ["tehnic"]);
  assert.deepEqual(reminders.audiencesFor(M.hn), ["non-tehnic"]);
  assert.deepEqual(reminders.audiencesFor(M.a), []);
});

test("wiring: no inline handlers, no role lists, one h1, popup is address-driven, router + menu use the merged page", () => {
  const read = (rel) => fs.readFileSync(path.join(PUBLIC, "js", rel), "utf8");
  for (const f of ["pages/de-facut.js", "pages/de-facut-task.js", "de-facut-model.js"]) {
    const src = read(f);
    assert.doesNotMatch(src, /\son(click|change|input|submit|load|error)=/i, `${f}: CSP`);
    assert.doesNotMatch(src, /["'`](team_leader|co_leader|head_tech|head_nontech|mentor)["'`]/, `${f}: rights come from the server`);
  }
  assert.equal((read("pages/de-facut.js").match(/<h1[ >]/g) || []).length, 1);
  assert.match(read("pages/de-facut.js"), /cleanup\.onLocation = onLocation/);
  assert.match(read("pages/de-facut.js"), /history\.back\(\)/);
  const app = read("app.js");
  assert.match(app, /"\/teme\/:id", "\/taskuri", "\/remindere"/);
  assert.doesNotMatch(app, /mountTaskuri|mountTeme\b/);
  assert.ok(!fs.existsSync(path.join(PUBLIC, "js", "pages", "taskuri.js")), "the Taskuri tab is gone");
  const css = fs.readFileSync(path.join(PUBLIC, "css", "style.css"), "utf8");
  assert.match(css, /=== De făcut[\s\S]*=== \/De făcut ===/);
});
