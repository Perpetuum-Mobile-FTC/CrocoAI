// Acasă redesign: the number cards (`numbers`), the finite setup steps behind „Ce ai de făcut” (`setup`) and the
// per-card `errors`. Names and phone numbers are invented (the repo is public).
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { initEnv, makeMembers, actorOf, login } = require("./_assign-env");
const env = initEnv("acasa_numbers");
process.env.MEETINGS_AUDIO_DIR = path.join(__dirname, "._acasa_numbers_audio");

const { server } = require("../server");
const db = require("../src/db");
const time = require("../src/domain/time");
const rules = require("../src/domain/rules");
const home = require("../src/services/home");
const tasks = require("../src/services/tasks");
const meetings = require("../src/services/meetings");
const absences = require("../src/services/absences");

let BASE, M;
const cookies = {};
async function req(key, method, url, body) {
  const r = await fetch(`${BASE}${url}`, { method, headers: { "Content-Type": "application/json", Cookie: cookies[key] }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}
const actor = (key) => actorOf(db, M[key].id);
const nums = async (key) => (await req(key, "GET", "/api/home")).body.numbers;
const num = (list, key) => list.find((n) => n.key === key);
const today = () => time.utcToBucharest(Date.now()).date;

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" },
    { key: "mentor", role: "mentor" },
    { key: "ht", role: "head_tech", department: "tehnic" },
    { key: "mt", role: "member", department: "tehnic" },
    { key: "mn", role: "member", department: "non-tehnic" },
  ]);
  for (const k of Object.keys(M)) cookies[k] = await login(BASE, M[k].phone);
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  env.cleanup();
  fs.rmSync(process.env.MEETINGS_AUDIO_DIR, { recursive: true, force: true });
});

test("a plain member gets no leader numbers, only their own", async () => {
  const keys = (await nums("mt")).map((n) => n.key);
  for (const leaderOnly of ["de_verificat", "cereri_noi"]) assert.ok(!keys.includes(leaderOnly), leaderOnly);
  assert.ok(keys.includes("teme") && keys.includes("todo") && keys.includes("documente"));
  const body = (await req("mt", "GET", "/api/home")).body;
  assert.equal(body.review, null);
});

test("review rights decide the leader numbers: team leader both, head of department only „de verificat”, mentor none of the decisions", async () => {
  db.prepare("INSERT INTO absence_requests (member_id, date, reason) VALUES (?, '2099-01-01', 'concurs')").run(M.mt.id);
  db.prepare("UPDATE members SET requested_role = 'head_tech' WHERE id = ?").run(M.mn.id);
  const tl = await nums("tl");
  assert.ok(num(tl, "de_verificat") && num(tl, "cereri_noi"));
  assert.equal(num(tl, "de_verificat").value, 1); // the absence request
  assert.equal(num(tl, "cereri_noi").value, 1); // the role request
  assert.equal(num(tl, "cereri_noi").link, "/admin?tab=cereri-rol");
  const ht = await nums("ht");
  assert.ok(num(ht, "de_verificat"));
  assert.equal(num(ht, "cereri_noi"), undefined);
  const mentor = await nums("mentor");
  assert.equal(num(mentor, "cereri_noi"), undefined);
  assert.equal(num(mentor, "documente"), undefined, "no student paperwork for a mentor");
  assert.equal(num(mentor, "prezenta"), undefined);
  db.prepare("UPDATE members SET requested_role = NULL WHERE id = ?").run(M.mn.id);
  db.prepare("DELETE FROM absence_requests").run();
});

test("to-do number: urgent when overdue, due today or tomorrow, calm when far or empty", async () => {
  assert.equal(num(await nums("mn"), "todo").value, 0);
  assert.equal(num(await nums("mn"), "todo").urgent, false);
  assert.equal(num(await nums("mn"), "todo").due_in_days, null);
  tasks.create(actor("mn"), { title: "Departe", due_date: time.addDays(today(), 5) });
  let n = num(await nums("mn"), "todo");
  assert.deepEqual([n.value, n.due_in_days, n.urgent, n.link], [1, 5, false, "/teme?tab=taskuri"]);
  tasks.create(actor("mn"), { title: "Mâine", due_date: time.addDays(today(), 1) });
  n = num(await nums("mn"), "todo");
  assert.deepEqual([n.value, n.due_in_days, n.urgent], [2, 1, true]);
  assert.equal(rules.HOME_URGENT_DAYS, 1);
  db.prepare("UPDATE tasks SET due_date = ? WHERE title = 'Mâine'").run(time.addDays(today(), -2));
  n = num(await nums("mn"), "todo");
  assert.deepEqual([n.due_in_days, n.urgent], [-2, true]);
});

test("assignment number takes the nearest due day in Bucharest time", async () => {
  const created = await req("ht", "POST", "/api/assignments", { title: "Schiță CAD", mode: "individual", target_type: "departament", target_dept: "tehnic", due_at: `${time.addDays(today(), 1)}T12:00` });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const n = num(await nums("mt"), "teme");
  assert.deepEqual([n.value, n.due_in_days, n.urgent, n.link], [1, 1, true, "/teme"]);
  const h = (await req("mt", "GET", "/api/home")).body;
  assert.ok(h.assignments.some((a) => a.title === "Schiță CAD"));
});

test("next meeting number: days away, date and time; no card when nothing is scheduled", async () => {
  assert.equal(num(await nums("mt"), "sedinta"), undefined);
  const date = time.addDays(today(), 3);
  await meetings.schedule(actor("tl"), { title: "Ședință de test", type: "sedinta", date, time: "18:00", duration: 60, mode: "fizic", location: "S03", agenda: [] });
  const n = num(await nums("mt"), "sedinta");
  assert.deepEqual([n.value, n.date, n.time, n.urgent, n.link], [3, date, "18:00", false, "/sedinte"]);
});

test("documents number counts what is still missing or rejected and is urgent while > 0; setup says how many are uploaded", async () => {
  const h = (await req("mt", "GET", "/api/home")).body;
  const total = h.setup.documents.total;
  assert.ok(total > 0);
  const n = num(h.numbers, "documente");
  assert.deepEqual([n.value, n.urgent, n.rejected], [total, true, 0]);
  assert.equal(h.setup.documents.uploaded, 0);
  const typeKey = (db.prepare("SELECT key FROM document_types").all().map((r) => r.key).find((k) => h.documents.some((d) => d.key === k)));
  db.prepare("INSERT INTO member_documents (member_id, type_key, status) VALUES (?, ?, 'incarcat')").run(M.mt.id, typeKey);
  let h2 = (await req("mt", "GET", "/api/home")).body;
  assert.equal(h2.setup.documents.uploaded, 1);
  assert.equal(num(h2.numbers, "documente").value, total - 1);
  db.prepare("UPDATE member_documents SET status = 'respins' WHERE member_id = ?").run(M.mt.id);
  h2 = (await req("mt", "GET", "/api/home")).body;
  assert.equal(h2.setup.documents.uploaded, 0, "a rejected document does not count as uploaded");
  assert.equal(num(h2.numbers, "documente").rejected, 1);
  db.prepare("DELETE FROM member_documents WHERE member_id = ?").run(M.mt.id);
});

test("setup: profile lists what is missing; mentor has no profile/documents steps; Non-Tehnic step only where it applies", async () => {
  const mt = (await req("mt", "GET", "/api/home")).body.setup;
  assert.ok(mt.profile.missing.length > 0);
  assert.ok(mt.profile.missing.includes("data nașterii") && mt.profile.missing.includes("clasă"), "readable labels, not field keys");
  assert.deepEqual(mt.profile.by_leader, ["data nașterii", "datele părintelui/tutorelui"], "only what Contul meu cannot edit (no birthdate = treated as a minor)");
  db.prepare("UPDATE members SET email = 'ana@example.test', birthdate = '1990-01-01', class = 'a XI-a', school = 'Liceul Test' WHERE id = ?").run(M.mt.id);
  assert.deepEqual((await req("mt", "GET", "/api/home")).body.setup.profile.missing, []);
  const mentor = (await req("mentor", "GET", "/api/home")).body.setup;
  assert.equal(mentor.profile, null);
  assert.equal(mentor.documents, null);
  assert.equal(mentor.nontech_role, null);
  assert.equal((await req("mt", "GET", "/api/home")).body.setup.nontech_role, null, "Tehnic member: no role step");
  const nt = (await req("mn", "GET", "/api/home")).body;
  assert.deepEqual(nt.setup.nontech_role, { chosen: false });
});

test("a card that breaks on the server is named in `errors` and has no number; a card the actor may not see is not an error", async () => {
  const original = tasks.list;
  const log = console.error;
  console.error = () => {};
  tasks.list = () => { throw new Error("boom"); };
  try {
    const h = home.summary(actor("mt"));
    assert.deepEqual(h.errors, ["todos"]);
    assert.equal(h.todos, null);
    assert.equal(num(h.numbers, "todo"), undefined);
    assert.ok(num(h.numbers, "teme"), "other cards are unaffected");
  } finally { tasks.list = original; console.error = log; }
  assert.deepEqual(home.summary(actor("mt")).errors, []);
  assert.deepEqual(home.summary(actor("mentor")).errors, []);
});

test("the page source: one h1, no emoji, no inline handlers, links stay on the existing URLs", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/js/pages/acasa.js"), "utf8");
  assert.equal((src.match(/<h1\b/g) || []).length, 2, "title + the sr-only one of the error state (never both rendered)");
  assert.doesNotMatch(src, /\son[a-z]+=["']/);
  assert.doesNotMatch(src, /\p{Extended_Pictographic}/u);
  for (const url of ["/documente", "/scaneaza", "/echipa?tab=rolul-meu"]) assert.ok(src.includes(url), url);
});
