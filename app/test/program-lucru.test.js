// Program de lucru (docs/design-program-lucru.md §1): intervals, usual week vs explicit weeks, past days, closures,
// team view + heatmap, Acasă card, AI tools (seteaza_programul_meu through „DA”), retention.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("program_lucru");
const { server } = require("../server");
const db = require("../src/db");
const lab = require("../src/services/lab-schedule");
const time = require("../src/domain/time");
const { LAB_SCHEDULE } = require("../src/domain/rules");
const { buildToolList } = require("../src/ai/tools");
const pending = require("../src/ai/pending");
const format = require("../src/ai/format");

let BASE, M;
const cookies = {};
async function call(who, method, path, body) {
  cookies[who] = cookies[who] || await login(BASE, M[who].phone);
  const res = await fetch(`${BASE}${path}`, { method, headers: { "Content-Type": "application/json", Cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}
const actor = (k) => db.prepare("SELECT * FROM members WHERE id = ?").get(M[k].id);
const TODAY = time.utcToBucharest(Date.now()).date;
const W1 = time.addDays(lab.mondayOf(TODAY), 7); // next week: every day is in the future
const W2 = time.addDays(W1, 7);
const day = (ws, i) => time.addDays(ws, i); // 0 = Monday
const iv = (a, b) => [{ start: a, end: b }];
const mine = (k, ws) => lab.myWeek(actor(k), ws);
const at = (w, i) => w.days[i].intervals.map((x) => `${x.start}-${x.end}`);

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "ht", role: "head_tech", department: "tehnic" },
    { key: "t1", role: "member", department: "tehnic" }, { key: "t2", role: "member", department: "tehnic" },
    { key: "n1", role: "volunteer", department: "non-tehnic" }, { key: "both", role: "member", department: "ambele" },
    { key: "paused", role: "member", department: "tehnic", status: "pauza" },
  ]);
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

test("rules: lab hours, step and planning horizon are in rules.LAB_SCHEDULE", () => {
  assert.equal(LAB_SCHEDULE.slotMin, 60);
  assert.deepEqual(LAB_SCHEDULE.hours[1], ["14:00", "21:00"]);
  assert.equal(lab.config().grid.start, "10:00");
  assert.equal(lab.config().grid.end, "21:00");
});

test("intervals: parse, merge, step, errors", () => {
  assert.deepEqual(lab.parseIntervals(["16:00-18:00", "17:00-19:00", { start: "19:00", end: "20:00" }]), [[960, 1200]]);
  assert.deepEqual(lab.parseIntervals(["14:00 – 15:00", "18:00-19:00"]), [[840, 900], [1080, 1140]]);
  assert.deepEqual(lab.parseIntervals([]), []);
  assert.throws(() => lab.parseIntervals(["16-19"]), /16:00-19:00/);
  assert.throws(() => lab.parseIntervals(["19:00-16:00"]), /înainte să înceapă/);
  assert.throws(() => lab.parseIntervals(["16:30-19:00"]), /din 60 în 60/);
  assert.throws(() => lab.parseIntervals("16:00-19:00"), /listă/);
  // closures cut a day: whole day -> nothing; a range -> a hole
  const closures = [{ date_from: "2030-01-14", date_to: "2030-01-14", start_min: 1020, end_min: 1080, reason: "x" }];
  assert.deepEqual(lab.clipDay([[600, 1260]], "2030-01-14", closures), [[840, 1020], [1080, 1260]], "Monday opens at 14:00, hole 17-18");
  assert.deepEqual(lab.clipDay([[840, 900]], "2030-01-14", [{ ...closures[0], start_min: null, end_min: null }]), []);
});

test("my week: empty, then usual week fills every week not set explicitly; explicit week overrides it", async () => {
  assert.equal(mine("t1", W1).source, "gol");
  assert.equal((await call("t1", "PUT", "/api/lab/me/default", { days: { 1: iv("16:00", "19:00"), 3: ["15:00-17:00"], 7: iv("08:00", "12:00") } })).status, 200);
  const w = mine("t1", W1);
  assert.equal(w.source, "obisnuit");
  assert.deepEqual(at(w, 0), ["16:00-19:00"]);
  assert.deepEqual(at(w, 2), ["15:00-17:00"]);
  assert.deepEqual(at(w, 6), ["10:00-12:00"], "cut to Sunday's opening hours");
  assert.deepEqual(at(mine("t1", W2), 0), ["16:00-19:00"]);

  const saved = await call("t1", "PUT", `/api/lab/me/weeks/${W1}`, { days: { [day(W1, 1)]: iv("12:00", "16:00") } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.source, "saptamana");
  assert.equal(saved.body.clipped, true, "12:00-14:00 is outside Tuesday's hours");
  assert.deepEqual(at(saved.body, 1), ["14:00-16:00"]);
  assert.deepEqual(at(saved.body, 0), [], "an explicit week replaces the usual one");
  assert.deepEqual(at(mine("t1", W2), 0), ["16:00-19:00"], "other weeks keep the usual one");

  // copy previous: W2 <- W1
  const copied = await call("t1", "POST", `/api/lab/me/weeks/${W2}/copy-previous`);
  assert.deepEqual(at(copied.body, 1), ["14:00-16:00"]);
  assert.deepEqual(at(copied.body, 0), []);
  // back to the usual week
  const reset = await call("t1", "DELETE", `/api/lab/me/weeks/${W2}`);
  assert.equal(reset.body.source, "obisnuit");
  assert.deepEqual(at(reset.body, 0), ["16:00-19:00"]);
});

test("bounds: no past weeks, not beyond weeksAhead, dates outside the week refused", async () => {
  const past = time.addDays(lab.mondayOf(TODAY), -7);
  assert.equal((await call("t2", "PUT", `/api/lab/me/weeks/${past}`, { days: {} })).status, 400);
  const far = time.addDays(lab.mondayOf(TODAY), 7 * (LAB_SCHEDULE.weeksAhead + 1));
  assert.equal((await call("t2", "PUT", `/api/lab/me/weeks/${far}`, { days: {} })).status, 400);
  const r = await call("t2", "PUT", `/api/lab/me/weeks/${W1}`, { days: { [day(W2, 0)]: iv("16:00", "17:00") } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /nu e în săptămâna/);
  assert.equal((await call("t2", "GET", "/api/lab/me?week=bad")).status, 400);
});

test("days already past keep their plan when the week is saved", () => {
  const ws = time.addDays(W1, 14);
  const wed = time.bucharestToUtcMs(day(ws, 2), "12:00"); // „now” = Wednesday of that week
  const a = actor("t2");
  lab.saveWeek(a, ws, { [day(ws, 0)]: ["16:00-18:00"], [day(ws, 3)]: ["16:00-18:00"] });
  const r = lab.saveWeek(a, ws, { [day(ws, 0)]: [], [day(ws, 3)]: ["17:00-19:00"] }, wed);
  assert.deepEqual(at(r, 0), ["16:00-18:00"], "Monday is in the past: unchanged");
  assert.deepEqual(at(r, 3), ["17:00-19:00"]);
  assert.throws(() => lab.setDay(a, day(ws, 1), ["16:00-17:00"], { nowMs: wed }), /zile trecute/);
});

test("only active members plan; nobody plans for someone else (there is no such route)", async () => {
  assert.equal((await call("paused", "GET", "/api/lab/me")).status, 403);
  assert.equal((await call("paused", "PUT", "/api/lab/me/default", { days: {} })).status, 403);
  assert.equal((await call("paused", "GET", "/api/lab/team")).status, 403);
  assert.equal((await call("t2", "GET", "/api/lab/team")).status, 200);
});

test("team: people per day, heatmap by department, filters by department and group", async () => {
  const mon = day(W1, 0);
  for (const k of ["t2", "n1", "both"]) await call(k, "PUT", `/api/lab/me/days/${mon}`, { intervals: k === "n1" ? ["17:00-18:00"] : ["16:00-18:00"] });
  const r = await call("t2", "GET", `/api/lab/team?week=${W1}`);
  assert.equal(r.status, 200);
  const d = r.body.days[0];
  assert.deepEqual(d.people.map((p) => p.id).sort(), [M.t2.id, M.n1.id, M.both.id].sort(), "t1's explicit W1 has nothing on Monday");
  const slot = (h) => d.slots.find((s) => s.start === h);
  assert.deepEqual([slot("16:00").total, slot("16:00").tehnic, slot("16:00").non_tehnic, slot("16:00").ambele], [2, 1, 0, 1]);
  assert.deepEqual([slot("17:00").total, slot("17:00").tehnic, slot("17:00").non_tehnic, slot("17:00").ambele], [3, 1, 1, 1]);
  assert.equal(slot("10:00").closed, true, "Monday opens at 14:00");
  assert.equal(slot("15:00").closed, false);

  const tech = (await call("t2", "GET", `/api/lab/team?week=${W1}&dept=tehnic`)).body.days[0];
  assert.deepEqual(tech.people.map((p) => p.id).sort(), [M.t2.id, M.both.id].sort(), "Tehnic = tehnic + ambele");
  assert.equal((await call("t2", "GET", `/api/lab/team?week=${W1}&dept=x`)).status, 400);

  const g = db.prepare("INSERT INTO teams (name, department) VALUES ('Grup lab', 'tehnic')").run().lastInsertRowid;
  db.prepare("INSERT INTO team_members (team_id, member_id) VALUES (?, ?), (?, ?)").run(g, M.t2.id, g, M.n1.id);
  const grp = await call("tl", "GET", `/api/lab/team?week=${W1}&group=${g}`);
  assert.deepEqual(grp.body.days[0].people.map((p) => p.id).sort(), [M.t2.id, M.n1.id].sort());
  assert.equal(grp.body.filter.group.name, "Grup lab");
  assert.equal((await call("both", "GET", `/api/lab/team?week=${W1}&group=${g}`)).status, 403, "a group the viewer cannot see");
  assert.ok((await call("t2", "GET", `/api/lab/team?week=${W1}`)).body.groups.some((x) => x.id === g), "own groups offered as filters");
});

test("closures: managers only; they block slots and notify (in-app, no WhatsApp) whoever had planned time", async () => {
  const tue = day(W1, 1);
  await call("t2", "PUT", `/api/lab/me/days/${tue}`, { intervals: ["16:00-19:00"] });
  await call("n1", "PUT", `/api/lab/me/days/${tue}`, { intervals: ["14:00-15:00"] });
  assert.equal((await call("t1", "POST", "/api/lab/closures", { date_from: tue, reason: "Vacanță" })).status, 403);
  assert.equal((await call("ht", "POST", "/api/lab/closures", { date_from: tue })).status, 400, "reason required");
  assert.equal((await call("ht", "POST", "/api/lab/closures", { date_from: tue, date_to: day(W1, 0), reason: "x" })).status, 400);
  const waBefore = env.waSent.length;
  const c = await call("ht", "POST", "/api/lab/closures", { date_from: tue, start: "17:00", end: "18:00", reason: "Curățenie" });
  assert.equal(c.status, 200);
  assert.equal(c.body.notified, 1, "only t2 overlaps 17-18");
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE member_id = ? AND type = 'lab' AND body LIKE '%Curățenie%'").get(M.t2.id));
  assert.equal(env.waSent.length, waBefore, "no WhatsApp");
  const d = (await call("t2", "GET", `/api/lab/day?date=${tue}`)).body;
  assert.deepEqual(d.people.find((p) => p.id === M.t2.id).intervals, [{ start: "16:00", end: "17:00" }, { start: "18:00", end: "19:00" }]);
  assert.deepEqual(d.closures, [{ reason: "Curățenie", start: "17:00", end: "18:00" }]);
  // saving inside a closure is cut, and says so
  const saved = await call("t2", "PUT", `/api/lab/me/days/${tue}`, { intervals: ["17:00-18:00"] });
  assert.deepEqual([saved.body.intervals, saved.body.clipped], [[], true]);
  // remove
  assert.equal((await call("t1", "DELETE", `/api/lab/closures/${c.body.id}`)).status, 403);
  assert.equal((await call("tl", "DELETE", `/api/lab/closures/${c.body.id}`)).status, 200);
  assert.equal((await call("tl", "DELETE", `/api/lab/closures/${c.body.id}`)).status, 404);
  const whole = await call("tl", "POST", "/api/lab/closures", { date_from: day(W1, 5), date_to: day(W1, 6), reason: "Weekend liber" });
  assert.equal(whole.status, 200);
  const list = (await call("t1", "GET", "/api/lab/closures")).body;
  assert.ok(list.some((x) => x.id === whole.body.id && x.start === null && x.can_delete === false));
  const sat = (await call("t1", "GET", `/api/lab/team?week=${W1}`)).body.days[5];
  assert.ok(sat.slots.every((s) => s.closed) && sat.people.length === 0);
});

test("Acasă: who is at the lab today, how many now, my own plan", async () => {
  await call("both", "PUT", `/api/lab/me/days/${TODAY}`, { intervals: [] }); // may be any weekday, possibly with no hours
  const h = (await call("both", "GET", "/api/home")).body;
  assert.ok(h.lab_today);
  assert.equal(h.lab_today.date, TODAY);
  assert.deepEqual(h.lab_today.mine, []);
  assert.equal(typeof h.lab_today.now_count, "number");
  assert.equal(h.lab_today.can_plan, true);
  assert.equal((await call("paused", "GET", "/api/home")).body.lab_today, null);
});

test("member plan (next 7 days) and AI read tools match the routes", async () => {
  const r = await call("t1", "GET", `/api/lab/member/${M.t2.id}?from=${day(W1, 0)}&days=3`);
  assert.equal(r.body.days.length, 3);
  assert.deepEqual(r.body.days[0].intervals, [{ start: "16:00", end: "18:00" }]);
  assert.equal((await call("t1", "GET", "/api/lab/member/999999")).status, 404);
  const tools = Object.fromEntries((await buildToolList({ actor: actor("t1"), channel: "web", chatId: `web:${M.t1.id}` })).map((t) => [t.name, t]));
  const out = await tools.cine_vine_la_laborator.handler({ data: day(W1, 0) }, {});
  assert.equal(out.content[0].text, format.formatLabDay((await call("t1", "GET", `/api/lab/day?date=${day(W1, 0)}`)).body));
  assert.match(out.content[0].text, /Test t2 \(Tehnic\): 16:00–18:00/);
  // by name: one match -> that member's plan; several -> list; none -> message
  db.prepare("UPDATE members SET full_name = 'Ana Lăbuș' WHERE id = ?").run(M.n1.id);
  assert.match((await tools.programul_membrului.handler({ nume: "labus" }, {})).content[0].text, /Ana Lăbuș/);
  assert.match((await tools.programul_membrului.handler({ nume: "Test" }, {})).content[0].text, /mai mulți membri/);
  assert.match((await tools.programul_membrului.handler({ nume: "nimeni" }, {})).content[0].text, /Niciun membru/);
});

test("seteaza_programul_meu: prepares, saves only after DA (same result as PUT /api/lab/me/days/:date)", async () => {
  const chatId = `web:${M.t1.id}`;
  const tools = Object.fromEntries((await buildToolList({ actor: actor("t1"), channel: "web", chatId })).map((t) => [t.name, t]));
  const thu = day(W1, 3);
  const out = await tools.seteaza_programul_meu.handler({ data: thu, intervale: ["17:00-20:00"] }, {});
  assert.ok(!out.isError, out.content[0].text);
  assert.match(out.content[0].text, /Joi .*17:00–20:00.*Răspunde DA/);
  assert.deepEqual(at(mine("t1", W1), 3), [], "nothing saved yet");
  assert.match(pending.getPublic(M.t1.id, chatId).summary, /Program laborator/);
  assert.match(await pending.confirmIfAny(M.t1.id, chatId, "DA"), /Am salvat programul/);
  assert.deepEqual(at(mine("t1", W1), 3), ["17:00-20:00"]);
  assert.deepEqual(at(mine("t1", W1), 1), ["14:00-16:00"], "other days of the week untouched");

  // anything else cancels
  await tools.seteaza_programul_meu.handler({ data: thu, intervale: [] }, {});
  assert.match(await pending.confirmIfAny(M.t1.id, chatId, "nu"), /Am anulat/);
  assert.deepEqual(at(mine("t1", W1), 3), ["17:00-20:00"]);

  // same refusal as the route
  const past = time.addDays(TODAY, -1);
  const bad = await tools.seteaza_programul_meu.handler({ data: past, intervale: ["16:00-17:00"] }, {});
  const route = await call("t1", "PUT", `/api/lab/me/days/${past}`, { intervals: ["16:00-17:00"] });
  assert.equal(bad.isError, true);
  assert.equal(bad.content[0].text, route.body.error);
  // route and tool produce the same day
  const viaRoute = await call("t2", "PUT", `/api/lab/me/days/${thu}`, { intervals: ["17:00-20:00"] });
  assert.deepEqual(viaRoute.body.intervals, [{ start: "17:00", end: "20:00" }]);

  // not in WhatsApp groups, and listed as a write tool
  const groupTools = (await buildToolList({ actor: actor("t1"), channel: "wa", chatId: "g@g.us", isGroup: true })).map((t) => t.name);
  assert.ok(!groupTools.includes("seteaza_programul_meu") && !groupTools.includes("cine_vine_la_laborator"));
  assert.ok(require("../src/ai/tools").WRITE_TOOLS.has("seteaza_programul_meu"));
});

test("retention: lab rows older than rules.RETENTION.labSchedule are deleted", () => {
  const retention = require("../src/services/retention");
  const now = new Date("2031-06-15T03:30:00Z");
  db.prepare("INSERT INTO lab_plan_intervals (member_id, date, start_min, end_min) VALUES (?, '2030-01-07', 960, 1020)").run(M.t1.id);
  db.prepare("INSERT INTO lab_weeks (member_id, week_start) VALUES (?, '2030-01-07')").run(M.t1.id);
  db.prepare("INSERT INTO lab_closures (date_from, date_to, reason) VALUES ('2030-01-01', '2030-01-02', 'vechi')").run();
  db.prepare("INSERT INTO lab_plan_intervals (member_id, date, start_min, end_min) VALUES (?, '2031-05-05', 960, 1020)").run(M.t1.id);
  const counts = retention.run(now);
  assert.ok(counts.lab_plans >= 3);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM lab_plan_intervals WHERE date = '2030-01-07'").get().c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM lab_plan_intervals WHERE date = '2031-05-05'").get().c, 1);
});
