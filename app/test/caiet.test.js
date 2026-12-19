// Caiet de inginerie (docs/design-caiet-outreach.md §2): create/validate per type, filters, rights, files, printable
// export with "Prenume I.", portfolio cut-off (1 Jan 2026), retention of unattached WhatsApp photos.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("caiet");
const JURNAL_DIR = path.join(__dirname, "._caiet_jurnal");
process.env.JURNAL_DIR = JURNAL_DIR;
fs.rmSync(JURNAL_DIR, { recursive: true, force: true });
const { server } = require("../server");
const db = require("../src/db");
const notebook = require("../src/services/notebook");
const retention = require("../src/services/retention");

let BASE, M, PNG;
const cookies = {};
async function call(who, method, p, body) {
  cookies[who] = cookies[who] || await login(BASE, M[who].phone);
  const res = await fetch(`${BASE}${p}`, { method, headers: { "Content-Type": "application/json", Cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get("content-type") || "";
  return { status: res.status, body: ct.includes("json") ? await res.json() : await res.text(), headers: res.headers };
}
async function upload(who, id, name, buf, type) {
  const fd = new FormData();
  fd.append("files", new Blob([buf], { type }), name);
  const res = await fetch(`${BASE}/api/caiet/${id}/files`, { method: "POST", headers: { Cookie: cookies[who] || (cookies[who] = await login(BASE, M[who].phone)) }, body: fd });
  return { status: res.status, body: await res.json() };
}
const entry = (over = {}) => ({ entry_date: "2026-11-10", subsystem: "intake", type: "test", title: "Test intake",
  test_method: "10 lansări din poziția de start", test_result: "9 din 10 bile prinse", test_value: 90, test_unit: "%", awards: ["think"], ...over });

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "ht", role: "head_tech", department: "tehnic" },
    { key: "a", role: "member", department: "tehnic" }, { key: "b", role: "member", department: "tehnic" },
    { key: "paused", role: "member", status: "pauza" }, { key: "left", role: "member", status: "iesit" },
  ]);
  db.prepare("UPDATE members SET first_name = 'Ana-Maria', last_name = 'Popescu', full_name = 'Ana-Maria Popescu' WHERE id = ?").run(M.a.id);
  db.prepare("UPDATE members SET full_name = 'Ionescu Bogdan' WHERE id = ?").run(M.b.id);
  PNG = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#3a7" } }).png().toBuffer();
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  env.cleanup();
  fs.rmSync(JURNAL_DIR, { recursive: true, force: true });
});

test("create: required fields per type, defaults (writer as author), awards in canonical order", async () => {
  const r = await call("a", "POST", "/api/caiet", entry({ awards: ["sustain", "think", "think"] }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.authors.map((x) => x.id), [M.a.id]);
  assert.deepEqual(r.body.awards, ["think", "sustain"]);
  assert.equal(r.body.subsystem_label, "Intake");
  assert.equal(r.body.test_value, 90);
  assert.equal(r.body.portfolio_eligible, true);
  assert.equal(r.body.can_edit, true);

  for (const [over, msg] of [
    [{ test_result: "" }, /Rezultatul/], [{ type: "decizie", decision: "Roți mecanum" }, /Motivul/], [{ type: "lectie" }, /Lecția/],
    [{ subsystem: "rachete" }, /subsistemul/], [{ title: "" }, /titlu/], [{ awards: ["inspire"] }, /Premiu/],
    [{ entry_date: "2999-01-01" }, /viitor/], [{ author_ids: [999999] }, /autori/], [{ test_value: "multe" }, /număr/],
  ]) {
    const bad = await call("a", "POST", "/api/caiet", entry(over));
    assert.equal(bad.status, 400, JSON.stringify(over));
    assert.match(bad.body.error, msg);
  }
});

test("rights: paused and left members read/cannot write; author / co-author / managers edit; creator / managers delete", async () => {
  assert.equal((await call("paused", "POST", "/api/caiet", entry())).status, 403);
  assert.equal((await call("paused", "GET", "/api/caiet")).status, 200);
  const e = (await call("a", "POST", "/api/caiet", entry({ author_ids: [M.a.id, M.b.id], title: "Comun" }))).body;
  assert.equal((await call("b", "PUT", `/api/caiet/${e.id}`, { next_steps: "Mai testăm" })).status, 200, "listed author edits");
  assert.equal((await call("b", "DELETE", `/api/caiet/${e.id}`)).status, 403, "only the creator (or managers) deletes");
  const solo = (await call("a", "POST", "/api/caiet", entry({ title: "Doar A" }))).body;
  assert.equal((await call("b", "PUT", `/api/caiet/${solo.id}`, { title: "X" })).status, 403);
  assert.equal((await call("b", "GET", `/api/caiet/${solo.id}`)).body.can_edit, false);
  assert.equal((await call("ht", "PUT", `/api/caiet/${solo.id}`, { title: "Corectat" })).body.title, "Corectat");
  const upd = await call("a", "PUT", `/api/caiet/${solo.id}`, { type: "lectie" });
  assert.equal(upd.status, 400, "the merged entry is validated like a new one");
  assert.equal((await call("a", "DELETE", `/api/caiet/${solo.id}`)).status, 200);
  assert.equal((await call("a", "GET", `/api/caiet/${solo.id}`)).status, 404);
});

test("filters: subsystem, award, type, author, date range, text (diacritics-insensitive)", async () => {
  await call("b", "POST", "/api/caiet", { entry_date: "2026-10-01", subsystem: "software", type: "decizie", title: "Odometrie",
    decision: "Folosim odometrie cu 3 roți", options_compared: "2 roți vs 3 roți", decision_reason: "Eroare mai mică la rotire", awards: ["control"] });
  const ids = async (qs) => (await call("tl", "GET", `/api/caiet?${qs}`)).body.entries.map((e) => e.title);
  assert.deepEqual(await ids("subsystem=software"), ["Odometrie"]);
  assert.deepEqual(await ids("award=control"), ["Odometrie"]);
  assert.ok((await ids("type=decizie")).includes("Odometrie"));
  assert.deepEqual(await ids(`author_id=${M.b.id}&subsystem=software`), ["Odometrie"]);
  assert.deepEqual(await ids("to=2026-10-31&subsystem=software"), ["Odometrie"]);
  assert.deepEqual(await ids("from=2026-11-01&subsystem=software"), []);
  assert.deepEqual(await ids("q=ROȚI"), ["Odometrie"]);
  const meta = (await call("a", "GET", "/api/caiet/meta")).body;
  assert.equal(meta.subsystems.length, 8);
  assert.equal(meta.can_create, true);
});

test("files: images get a JPEG view variant, original on request; non-members of the entry cannot upload; delete removes from disk", async () => {
  const e = (await call("a", "POST", "/api/caiet", entry({ title: "Cu poze" }))).body;
  assert.equal((await upload("b", e.id, "x.png", PNG, "image/png")).status, 403);
  const up = await upload("a", e.id, "intake.png", PNG, "image/png");
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const f = up.body.files[0];
  assert.equal(f.is_image, true);
  const view = await fetch(`${BASE}/api/caiet/files/${f.id}`, { headers: { Cookie: cookies.b } });
  assert.equal(view.headers.get("content-type"), "image/jpeg");
  assert.match(view.headers.get("content-disposition"), /^inline/);
  const orig = await fetch(`${BASE}/api/caiet/files/${f.id}?original=1`, { headers: { Cookie: cookies.b } });
  assert.equal(orig.headers.get("content-type"), "image/png");
  await upload("a", e.id, "schita.pdf", Buffer.from("%PDF-1.4 test"), "application/pdf");
  const row = db.prepare("SELECT * FROM notebook_files WHERE id = ?").get(f.id);
  assert.ok(fs.existsSync(path.join(JURNAL_DIR, row.path)) && fs.existsSync(path.join(JURNAL_DIR, row.view_path)));
  await call("a", "DELETE", `/api/caiet/${e.id}`);
  assert.equal(fs.existsSync(path.join(JURNAL_DIR, row.path)), false);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM notebook_files WHERE entry_id = ?").get(e.id).c, 0);
});

test("print: chronological, authors as „Prenume I.” (initials when the parts are unknown), photos inline, pre-2026 excluded unless all=1", async () => {
  const old = (await call("tl", "POST", "/api/caiet", entry({ entry_date: "2025-12-20", title: "Din 2025", subsystem: "shooter" }))).body;
  assert.equal(old.portfolio_eligible, false);
  const e1 = (await call("a", "POST", "/api/caiet", entry({ entry_date: "2026-02-01", subsystem: "shooter", title: "Primul shooter", author_ids: [M.a.id, M.b.id] }))).body;
  await call("a", "POST", "/api/caiet", entry({ entry_date: "2026-03-01", subsystem: "shooter", title: "Al doilea shooter" }));
  await upload("a", e1.id, "shooter.png", PNG, "image/png");
  const html = (await call("b", "GET", "/api/caiet/print?subsystem=shooter")).body;
  assert.match(html, /<script src="\/js\/print\.js"><\/script>/);
  assert.doesNotMatch(html, /<script>/);
  assert.ok(html.indexOf("Primul shooter") < html.indexOf("Al doilea shooter"), "chronological");
  assert.match(html, /Ana-Maria P\./);
  assert.match(html, /I\. B\./, "no stored parts -> initials only");
  assert.doesNotMatch(html, /Popescu|Ionescu/, "no family names in the portfolio export");
  assert.match(html, /completează-le în Membri/i);
  assert.match(html, /<img src="\/api\/caiet\/files\/\d+"/);
  assert.doesNotMatch(html, /Din 2025/);
  assert.match((await call("b", "GET", "/api/caiet/print?subsystem=shooter&all=1")).body, /Din 2025/);
  const byAward = (await call("b", "GET", "/api/caiet/print?award=think")).body;
  assert.match(byAward, /Premiu: Think/);
  const portfolio = notebook.forPortfolio(M.tl, { subsystem: "shooter" });
  assert.deepEqual(portfolio.entries.map((e) => e.title), ["Primul shooter", "Al doilea shooter"]);
  assert.deepEqual(portfolio.entries[0].authors_portfolio, ["Ana-Maria P.", "I. B."]);
});

test("retention: unattached WhatsApp photos older than 24 h are deleted (rows + files), attached ones stay", async () => {
  const stored = await notebook.storeWaMedia({ msgId: "wa-old", from: M.a.phone, mimetype: "image/png", filename: "p.png", data: PNG.toString("base64") });
  assert.equal(stored.stored, true);
  const row = db.prepare("SELECT * FROM notebook_files WHERE id = ?").get(stored.notebook_file_id);
  db.prepare("UPDATE notebook_files SET created_at = ? WHERE id = ?").run(new Date(Date.now() - 25 * 3600000).toISOString(), row.id);
  const counts = retention.run(new Date());
  assert.equal(counts.notebook_inbox, 1);
  assert.equal(db.prepare("SELECT 1 FROM notebook_files WHERE id = ?").get(row.id), undefined);
  assert.equal(fs.existsSync(path.join(JURNAL_DIR, row.path)), false);
  assert.equal((await notebook.storeWaMedia({ msgId: "wa-old", from: M.a.phone, mimetype: "image/png", data: PNG.toString("base64") })).stored, true, "deleted -> msg id free again");
  await assert.rejects(() => notebook.storeWaMedia({ msgId: "x", from: M.left.phone, mimetype: "image/png", data: PNG.toString("base64") }), /Expeditor/);
  await assert.rejects(() => notebook.storeWaMedia({ msgId: "y", from: M.a.phone, mimetype: "image/png", data: Buffer.from("nu e png").toString("base64") }), /nu corespunde/);
});

test("SPA routes /caiet, /caiet/:id, /outreach are served to a logged-in user", async () => {
  for (const p of ["/caiet", "/caiet/12", "/outreach", "/outreach?tab=sponsori"]) {
    const res = await fetch(`${BASE}${p}`, { redirect: "manual", headers: { Cookie: cookies.a } });
    assert.equal(res.status, 200, p);
  }
});
