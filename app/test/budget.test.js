// Buget (docs/design-buget.md): visibility split, who records what, money math (RON + exchange rate), soft delete,
// audit_log, plan vs spent, files, exports, Acasă card, AI tools.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("budget");
const BUDGET_DIR = path.join(__dirname, "._budget_files");
process.env.BUDGET_DIR = BUDGET_DIR;
const { server } = require("../server");
const db = require("../src/db");
const { buildToolList } = require("../src/ai/tools");
const { GROUP_PUBLIC_TOOLS } = require("../src/domain/ai-policy");

let BASE, M;
const cookies = {};
async function call(who, method, url, body) {
  cookies[who] = cookies[who] || await login(BASE, M[who].phone);
  const isForm = body instanceof FormData;
  const res = await fetch(`${BASE}${url}`, {
    method, headers: { Cookie: cookies[who], ...(isForm ? {} : { "Content-Type": "application/json" }) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const ct = res.headers.get("content-type") || "";
  return { status: res.status, headers: res.headers, body: ct.includes("json") ? await res.json() : await res.text() };
}
const income = (who, extra = {}) => call(who, "POST", "/api/budget/entries", { kind: "incasare", amount: "1000", source_type: "sponsor", source_name: "Firma A", ...extra });
const expense = (who, extra = {}) => call(who, "POST", "/api/budget/entries", { kind: "cheltuiala", amount: "100", category: "piese_robot", description: "Motoare", status: "platita", ...extra });
const summary = async (who = "tl", qs = "") => (await call(who, "GET", `/api/budget/summary${qs}`)).body;

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "cl", role: "co_leader" }, { key: "mentor", role: "mentor" },
    { key: "ht", role: "head_tech", department: "tehnic" }, { key: "hn", role: "head_nontech", department: "non-tehnic" },
    { key: "m", role: "member", department: "tehnic" }, { key: "paused", role: "member", status: "pauza" },
    { key: "alum", role: "member", status: "alumni" },
  ]);
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  env.cleanup();
  fs.rmSync(BUDGET_DIR, { recursive: true, force: true });
});

test("who records: income = fundraisers + managers, expenses = managers; mentors and members do not", async () => {
  for (const [who, status] of [["tl", 201], ["cl", 201], ["ht", 201], ["hn", 201], ["mentor", 403], ["m", 403], ["paused", 403]]) {
    assert.equal((await income(who)).status, status, `income ${who}`);
    assert.equal((await expense(who)).status, status, `expense ${who}`);
  }
});

test("visibility: everyone on the team sees totals; line items, files and exports only oversight + fundraisers", async () => {
  for (const who of ["m", "paused", "mentor", "hn"]) assert.equal((await call(who, "GET", "/api/budget/summary")).status, 200, who);
  assert.equal((await call("alum", "GET", "/api/budget/summary")).status, 403);
  const s = await summary("m");
  assert.equal(s.can.view_details, false);
  assert.ok(!JSON.stringify(s).includes("Firma A"), "no sponsor names in the summary");
  for (const who of ["m", "paused"]) {
    assert.equal((await call(who, "GET", "/api/budget/entries")).status, 403, who);
    assert.equal((await call(who, "GET", "/api/budget/export/csv")).status, 403, who);
  }
  for (const who of ["mentor", "ht", "hn", "tl"]) assert.equal((await call(who, "GET", "/api/budget/entries")).status, 200, who);
  assert.equal((await summary("mentor")).can.record_expense, false);
});

test("balance = income - paid expenses; planned counted apart; USD converted with its rate; per-category totals", async () => {
  const start = (await summary()).balance;
  assert.equal((await income("tl", { amount: "2000,50" })).status, 201);
  const usd = await expense("tl", { amount: "100", currency: "USD", exchange_rate: "4,5", category: "cnc_materiale" });
  assert.equal(usd.status, 201);
  assert.equal(usd.body.amount_ron, 450);
  assert.equal((await expense("tl", { amount: "300", status: "planificata", category: "inscrieri" })).status, 201);
  const b = (await summary()).balance;
  assert.equal(Math.round((b.income - start.income) * 100), 200050);
  assert.equal(Math.round((b.paid - start.paid) * 100), 45000);
  assert.equal(Math.round((b.planned - start.planned) * 100), 30000);
  assert.equal(b.available, Math.round((b.income - b.paid) * 100) / 100);
  assert.equal(b.after_planned, Math.round((b.income - b.paid - b.planned) * 100) / 100);
  const cats = Object.fromEntries((await summary()).categories.map((c) => [c.key, c]));
  assert.ok(cats.cnc_materiale.spent >= 450);
  assert.ok(cats.inscrieri.planned >= 300);
});

test("validation: amount, currency rate, category, kind, reimbursement target, date", async () => {
  for (const extra of [{ amount: "0" }, { amount: "-5" }, { amount: "abc" }, { amount: "1.234" }, { currency: "USD" }, { currency: "BTC", exchange_rate: "1" },
    { category: "nimic" }, { description: "" }, { reimburse_status: "de_rambursat" }, { date: "2026-02-30" }, { status: "furat" }]) {
    assert.equal((await expense("tl", extra)).status, 400, JSON.stringify(extra));
  }
  assert.equal((await income("tl", { source_type: "x" })).status, 400);
  assert.equal((await income("tl", { source_name: "" })).status, 400);
  assert.equal((await call("tl", "POST", "/api/budget/entries", { kind: "altceva", amount: "1" })).status, 400);
  const r = await expense("tl", { reimburse_status: "de_rambursat", reimburse_to_member_id: M.m.id, paid_by: "Test m" });
  assert.equal(r.status, 201);
  assert.equal(r.body.reimburse_to_name, "Test m");
});

test("sponsor level from the RON amount; Art. 46.2 approval hint on expenses (unplanned category -> mentor above 200)", async () => {
  assert.equal((await income("tl", { amount: "499" })).body.sponsor_level, null);
  assert.equal((await income("tl", { amount: "500" })).body.sponsor_level.label, "Bronze");
  assert.equal((await income("tl", { amount: "1500" })).body.sponsor_level.label, "Silver");
  assert.equal((await income("tl", { amount: "5000" })).body.sponsor_level.label, "Gold");
  assert.equal((await income("tl", { amount: "5000", source_type: "donatie" })).body.sponsor_level, null);
  assert.equal((await expense("tl", { amount: "50", category: "outreach" })).body.approval.label, "Team Leader");
  assert.equal((await expense("tl", { amount: "250", category: "outreach" })).body.approval.label, "Team Leader + cel puțin un mentor");
  await call("tl", "PUT", "/api/budget/plan", { lines: [{ category: "outreach", amount: "1000" }] });
  assert.equal((await expense("tl", { amount: "250", category: "outreach" })).body.approval.label, "Team Leader + Co-Leader");
  assert.equal((await expense("tl", { amount: "600", category: "outreach" })).body.approval.label, "Team Leader + cel puțin un mentor");
});

test("edit: the author (while allowed) or TL / co-leader; every change in audit_log", async () => {
  const e = (await expense("ht", { amount: "80" })).body;
  assert.equal(e.can_edit, true);
  assert.equal((await call("hn", "PUT", `/api/budget/entries/${e.id}`, { amount: "90" })).status, 403, "another head");
  assert.equal((await call("mentor", "PUT", `/api/budget/entries/${e.id}`, { amount: "90" })).status, 403);
  const upd = await call("ht", "PUT", `/api/budget/entries/${e.id}`, { amount: "90", status: "planificata" });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.amount_ron, 90);
  assert.equal(upd.body.updated_by_name, "Test ht");
  assert.equal((await call("cl", "PUT", `/api/budget/entries/${e.id}`, { supplier: "Robu" })).body.supplier, "Robu");
  assert.equal((await call("tl", "PUT", `/api/budget/entries/${e.id}`, { kind: "incasare", source_name: "x" })).body.kind, "cheltuiala", "kind never changes");
  const log = db.prepare("SELECT * FROM audit_log WHERE object_type = 'budget_entry' AND object_id = ? ORDER BY id").all(e.id);
  assert.deepEqual(log.map((l) => l.action), ["budget.create", "budget.update", "budget.update"]);
  assert.match(log[1].detail, /amount: 80\.00 → 90\.00/);
  assert.match(log[1].detail, /status: platita → planificata/);
});

test("delete: soft, Team Leader only, with a reason; leaves the totals, stays listed with include_deleted", async () => {
  const e = (await income("hn", { amount: "777", source_name: "De șters" })).body;
  const before = (await summary()).balance.income;
  for (const who of ["cl", "hn", "mentor"]) assert.equal((await call(who, "DELETE", `/api/budget/entries/${e.id}`, { reason: "dublură" })).status, 403, who);
  assert.equal((await call("tl", "DELETE", `/api/budget/entries/${e.id}`, {})).status, 400, "reason required");
  assert.equal((await call("tl", "DELETE", `/api/budget/entries/${e.id}`, { reason: "dublură" })).status, 200);
  assert.equal(Math.round(((await summary()).balance.income - (before - 777)) * 100), 0);
  assert.ok(db.prepare("SELECT 1 FROM budget_entries WHERE id = ?").get(e.id), "row kept");
  assert.ok(!(await call("tl", "GET", "/api/budget/entries")).body.some((x) => x.id === e.id));
  const all = (await call("tl", "GET", "/api/budget/entries?include_deleted=1")).body.find((x) => x.id === e.id);
  assert.equal(all.delete_reason, "dublură");
  assert.equal(all.can_edit, false);
  assert.equal((await call("tl", "PUT", `/api/budget/entries/${e.id}`, { amount: "1" })).status, 409);
  assert.equal((await call("tl", "DELETE", `/api/budget/entries/${e.id}`, { reason: "iar" })).status, 409);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'budget.delete' AND object_id = ?").get(e.id));
});

test("plan per season: TL / co-leader; planned vs spent per category; empty removes a line", async () => {
  assert.equal((await call("ht", "PUT", "/api/budget/plan", { lines: [{ category: "piese_robot", amount: "1" }] })).status, 403);
  assert.equal((await call("cl", "PUT", "/api/budget/plan", { lines: [{ category: "nimic", amount: "1" }] })).status, 400);
  const s = (await call("cl", "PUT", "/api/budget/plan", { season: "2030-2031", lines: [{ category: "piese_robot", amount: "1000" }, { category: "outreach", amount: "0" }] })).body;
  assert.equal(s.season, "2030-2031");
  await expense("tl", { amount: "400", date: "2030-10-01" });
  await expense("tl", { amount: "700", date: "2030-11-01", status: "planificata" });
  const p = (await summary("m", "?season=2030-2031")).categories.find((c) => c.key === "piese_robot");
  assert.deepEqual([p.budget, p.spent, p.planned, p.remaining], [1000, 400, 700, -100]);
  assert.equal((await summary("m", "?season=2030-2031")).categories.find((c) => c.key === "outreach").budget, 0);
  const cleared = (await call("tl", "PUT", "/api/budget/plan", { season: "2030-2031", lines: [{ category: "outreach", amount: null }] })).body;
  assert.equal(cleared.categories.find((c) => c.key === "outreach").budget, null);
  assert.ok((await summary("m")).seasons.includes("2030-2031"));
  assert.equal((await call("m", "GET", "/api/budget/summary?season=2030")).status, 400);
});

test("proof file: upload with the entry, replace, download for details viewers only", async () => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ kind: "cheltuiala", amount: "45.5", category: "filament_consumabile", description: "PLA", status: "platita" })) fd.append(k, v);
  fd.append("file", new Blob(["%PDF-1.4 factura"], { type: "application/pdf" }), "factură.pdf");
  const created = await call("ht", "POST", "/api/budget/entries", fd);
  assert.equal(created.status, 201);
  assert.equal(created.body.file.name, "factură.pdf");
  const dl = await call("mentor", "GET", `/api/budget/entries/${created.body.id}/file`);
  assert.equal(dl.status, 200);
  assert.equal(dl.body, "%PDF-1.4 factura");
  assert.equal((await call("m", "GET", `/api/budget/entries/${created.body.id}/file`)).status, 403);
  const fd2 = new FormData();
  fd2.append("file", new Blob(["bon"], { type: "image/png" }), "bon.png");
  assert.equal((await call("ht", "POST", `/api/budget/entries/${created.body.id}/file`, fd2)).body.file.name, "bon.png");
  assert.equal(fs.readdirSync(BUDGET_DIR).length >= 2, true, "the replaced invoice stays on disk");
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'budget.file' AND object_id = ?").get(created.body.id));
});

test("exports: CSV (BOM, ';', decimal comma, running balance) and print page for details viewers", async () => {
  await income("tl", { amount: "100", date: "2031-09-05", source_name: "Export SRL" });
  await expense("tl", { amount: "40", date: "2031-09-06", description: "Export piese" });
  await expense("tl", { amount: "10", date: "2031-09-07", description: "Doar planificată", status: "planificata" });
  const csv = await call("mentor", "GET", "/api/budget/export/csv?season=2031-2032");
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-disposition"), /buget-2031-2032\.csv/);
  const raw = new Uint8Array(await (await fetch(`${BASE}/api/budget/export/csv?season=2031-2032`, { headers: { Cookie: cookies.mentor } })).arrayBuffer());
  assert.deepEqual([...raw.slice(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 BOM for Excel");
  const lines = csv.body.split("\r\n");
  const opening = lines[1].split(";").pop();
  assert.match(lines[0], /"Data";"Tip"/);
  assert.match(csv.body, /"Export SRL"/);
  assert.match(lines.at(-1), /Sold final/);
  const num = (s) => Number(s.replace(/"/g, "").replace(",", "."));
  assert.equal(Math.round((num(lines.at(-1).split(";").pop()) - num(opening)) * 100), 6000, "planned rows do not move the balance");
  const html = await call("hn", "GET", "/api/budget/export/html?season=2031-2032");
  assert.equal(html.status, 200);
  assert.match(html.body, /Registru buget/);
  assert.match(html.body, /<script src="\/js\/print\.js"><\/script>/);
  assert.doesNotMatch(html.body, /<script>(?!<)/, "no inline script (CSP)");
  assert.equal((await call("m", "GET", "/api/budget/export/html")).status, 403);
});

test("Acasă: balance card for everyone on the team, not for alumni", async () => {
  const h = (await call("m", "GET", "/api/home")).body;
  assert.equal(typeof h.budget.available, "number");
  assert.equal(h.budget.available, (await summary("m")).balance.available);
  assert.equal((await call("alum", "GET", "/api/home")).body.budget, null);
});

test("AI: two read-only tools, same split as the routes, not available in WhatsApp groups", async () => {
  const tools = async (who, opts = {}) => Object.fromEntries((await buildToolList({ actor: db.prepare("SELECT * FROM members WHERE id = ?").get(M[who].id), channel: "web", chatId: "x", ...opts })).map((t) => [t.name, t]));
  const mine = await tools("m");
  const out = await mine.buget_echipa.handler({}, {});
  assert.ok(!out.isError);
  assert.match(out.content[0].text, /Cât mai avem: /);
  const refused = await mine.buget_detalii.handler({}, {});
  assert.equal(refused.isError, true);
  const ok = await (await tools("hn")).buget_detalii.handler({ tip: "cheltuiala", categorie: "piese_robot" }, {});
  assert.match(ok.content[0].text, /Piese robot/);
  assert.ok(!GROUP_PUBLIC_TOOLS.some((t) => t.startsWith("buget")));
  assert.ok(!(await tools("tl", { isGroup: true })).buget_echipa);
  const { WRITE_TOOLS } = require("../src/ai/tools");
  assert.ok(![...WRITE_TOOLS].some((t) => t.startsWith("buget")));
});

test("Roluri Non-Tehnic: a member of Parteneriate & Finanțare is a fundraiser (records income, sees details)", () => {
  const { can } = require("../src/domain/policy");
  const fund = { id: 900, role: "member", status: "activ", nontech_team: "parteneriate" };
  assert.equal(can(fund, "budget.record_income"), true);
  assert.equal(can(fund, "budget.view_details"), true);
  assert.equal(can({ ...fund, nontech_team: "media" }, "budget.record_income"), false);
  assert.equal(can({ ...fund, status: "pauza" }, "budget.record_income"), false);
});
