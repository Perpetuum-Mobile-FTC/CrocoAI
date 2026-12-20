// Calendar agenda (GET /api/calendar/agenda): the next days as ONE list for the actor - events (meetings included),
// the actor's own open assignments / tasks with a due date, team deadlines. Nobody sees more than on the pages the
// items come from (events: everyone; tasks: assigned to the actor; assignments: those the actor has to do).
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");

const env = initEnv("calendar_agenda");
const { server } = require("../server");
const db = require("../src/db");
const events = require("../src/services/events");
const tasks = require("../src/services/tasks");
const deadlines = require("../src/services/deadlines");
const assignments = require("../src/services/assignments");

let M, BASE, C;
const get = async (cookie, url) => {
  const res = await fetch(`${BASE}${url}`, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, body: await res.json() };
};
const Q = "?from=2027-03-01&to=2027-03-31";

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" },
    { key: "a", role: "member", department: "tehnic" },
    { key: "b", role: "member", department: "tehnic" },
    { key: "c", role: "member", department: "non-tehnic" },
  ]);
  C = { tl: await login(BASE, M.tl.phone), a: await login(BASE, M.a.phone), b: await login(BASE, M.b.phone) };
  events.create(M.tl, { title: "Etapa de test", type: "competitie", competition_level: "regional", start_time: "2027-03-14T07:00:00.000Z" });
  events.create(M.tl, { title: "Ședință de test", type: "sedinta", start_time: "2027-03-02T15:00:00.000Z" });
  events.create(M.tl, { title: "Prea târziu", type: "eveniment", start_time: "2027-04-20T15:00:00.000Z" });
  deadlines.create(M.tl, { title: "Termen în martie", date: "2027-03-20" });
  deadlines.create(M.tl, { title: "Termen fără dată", date_text: "primăvara" });
  tasks.create(M.tl, { title: "Task pentru A", assigned_member_id: M.a.id, due_date: "2027-03-05" });
  tasks.create(M.tl, { title: "Task fără termen", assigned_member_id: M.a.id });
  tasks.create(M.tl, { title: "Task pentru B", assigned_member_id: M.b.id, due_date: "2027-03-06" });
  assignments.create(M.tl, { title: "Temă tehnică", mode: "individual", target_type: "departament", target_dept: "tehnic", due_at: "2027-03-10T15:00:00.000Z" });
  assignments.create(M.tl, { title: "Temă fără termen", mode: "individual", target_type: "departament", target_dept: "tehnic" });
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

const titles = (list) => list.map((x) => x.title).sort();

test("agenda: events in range (type and level kept for the competition days), dated deadlines only, nothing outside the range", async () => {
  const { status, body } = await get(C.a, `/api/calendar/agenda${Q}`);
  assert.equal(status, 200);
  assert.deepEqual(titles(body.events), ["Etapa de test", "Ședință de test"]);
  const comp = body.events.find((e) => e.type === "competitie");
  assert.equal(comp.competition_level, "regional");
  assert.deepEqual(titles(body.deadlines), ["Termen în martie"]);
});

test("agenda: tasks and assignments are the actor's own - a task of B or a department the actor is not in never shows", async () => {
  const a = (await get(C.a, `/api/calendar/agenda${Q}`)).body;
  assert.deepEqual(titles(a.tasks), ["Task pentru A"]);
  assert.deepEqual(titles(a.assignments), ["Temă tehnică"]);
  const b = (await get(C.b, `/api/calendar/agenda${Q}`)).body;
  assert.deepEqual(titles(b.tasks), ["Task pentru B"]);
  const tl = (await get(C.tl, `/api/calendar/agenda${Q}`)).body;
  assert.deepEqual(tl.tasks, [], "the team leader's agenda lists what is assigned to them, like Acasă (tasks.view_all does not widen it)");
  assert.deepEqual(tl.assignments, []);
  // same rows as the services the other pages use
  const viaTasks = tasks.list(M.a, { mine: true, status: "pending" }).filter((t) => t.due_date >= "2027-03-01" && t.due_date <= "2027-03-31");
  assert.deepEqual(a.tasks.map((t) => t.id), viaTasks.map((t) => t.id));
});

test("agenda: default is the next 30 days from today; bad or too long ranges are refused; anonymous gets 401", async () => {
  const def = await get(C.a, "/api/calendar/agenda");
  assert.equal(def.status, 200);
  const days = (Date.parse(`${def.body.to}T00:00:00Z`) - Date.parse(`${def.body.from}T00:00:00Z`)) / 86400000;
  assert.equal(days, 29);
  assert.equal((await get(C.a, "/api/calendar/agenda?from=2027-13-01&to=2027-03-01")).status, 400);
  assert.equal((await get(C.a, "/api/calendar/agenda?from=2027-03-10&to=2027-03-01")).status, 400);
  assert.equal((await get(C.a, "/api/calendar/agenda?from=2027-01-01&to=2027-06-30")).status, 400);
  assert.equal((await get(null, "/api/calendar/agenda")).status, 401);
});
