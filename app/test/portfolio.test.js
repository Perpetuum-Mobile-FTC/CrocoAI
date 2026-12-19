// Portofoliu + interviu (docs/design-portofoliu.md): policy with the department dimension, planner service + routes,
// versions + A201 check, due reminders, rehearsal log, speaker rotation, AI mock interview (commands, agent note,
// tool porneste_interviu_simulat == POST /api/portfolio/interview/mock).
process.env.ANTHROPIC_API_KEY = "test-anthropic-key"; // runAgent goes as far as callModel, which is mocked below
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { initEnv, makeMembers, login } = require("./_assign-env");
process.env.PORTFOLIO_DIR = path.join(__dirname, "._portfolio_files");
const env = initEnv("portfolio");
const { server } = require("../server");
const db = require("../src/db");
const { can } = require("../src/domain/policy");
const { coverage } = require("../src/domain/portfolio");
const portfolio = require("../src/services/portfolio");
const versions = require("../src/services/portfolio-versions");
const check = require("../src/services/portfolio-check");
const interview = require("../src/services/interview");
const conversation = require("../src/services/conversation");
const delivery = require("../src/services/delivery");
const agent = require("../src/ai/agent");
const home = require("../src/services/home");
const { buildToolList } = require("../src/ai/tools");
const { makePdf, A4 } = require("./_pdf");
const bank = require("../src/domain/interview-questions");

let M, BASE;
const cookies = {};
async function api(who, method, url, body) {
  const headers = { Cookie: cookies[who] };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(`${BASE}${url}`, { method, headers, body: payload });
  const ct = res.headers.get("content-type") || "";
  return { status: res.status, json: ct.includes("json") ? await res.json() : null, res };
}
const pdfForm = (label, buf) => {
  const fd = new FormData();
  if (label) fd.append("label", label);
  fd.append("file", new Blob([buf], { type: "application/pdf" }), "portofoliu.pdf");
  return fd;
};
const fresh = (k) => db.prepare("SELECT * FROM members WHERE id = ?").get(M[k].id);

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "ht", role: "head_tech" }, { key: "hn", role: "head_nontech" },
    { key: "nt", role: "member", department: "non-tehnic" }, { key: "tech", role: "member", department: "tehnic" },
    { key: "amb", role: "member", department: "ambele" }, { key: "owner", role: "member", department: "tehnic" },
    { key: "me", role: "mentor" }, { key: "paused", role: "member", status: "pauza", department: "non-tehnic" },
  ]);
  db.prepare("UPDATE members SET full_name = 'Ana Popescu', first_name = 'Ana', last_name = 'Popescu' WHERE id = ?").run(M.owner.id);
  for (const k of ["tl", "nt", "tech", "owner", "amb", "me"]) cookies[k] = await login(BASE, M[k].phone);
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  env.cleanup();
  fs.rmSync(process.env.PORTFOLIO_DIR, { recursive: true, force: true });
});

// ─── Policy (department = second dimension of the matrix) ───

test("policy: managers + active non-tehnic members edit; 'ambele' and tehnic members do not; everyone active views", () => {
  for (const k of ["tl", "ht", "hn", "nt"]) {
    assert.equal(can(M[k], "portfolio.manage"), true, k);
    assert.equal(can(M[k], "portfolio.rehearsals_manage"), true, k);
  }
  for (const k of ["tech", "amb", "owner", "me", "paused"]) {
    assert.equal(can(M[k], "portfolio.manage"), false, k);
    assert.equal(can(M[k], "portfolio.rehearsals_manage"), false, k);
  }
  for (const k of ["tl", "tech", "amb", "me"]) assert.equal(can(M[k], "portfolio.view"), true, k);
  assert.equal(can(M.paused, "portfolio.view"), false);
  assert.equal(can(M.tech, "portfolio.edit_page", { owner_ids: [M.tech.id] }), true);
  assert.equal(can(M.tech, "portfolio.edit_page", { owner_ids: [M.owner.id] }), false);
  assert.equal(can(M.paused, "portfolio.edit_page", { owner_ids: [M.paused.id] }), false);
  assert.equal(can(M.nt, "portfolio.upload_version", { is_page_owner: false }), true);
  assert.equal(can(M.tech, "portfolio.upload_version", { is_page_owner: true }), true);
});

// ─── Planner ───

test("seed: cover + the agreed 15 pages with their awards; coverage per award and the Inspire categories", async () => {
  const r = await api("tech", "GET", "/api/portfolio");
  assert.equal(r.status, 200);
  const { pages, coverage: c } = r.json;
  assert.equal(pages.length, 16);
  assert.equal(pages[0].is_cover, true);
  assert.equal(pages[0].number, null);
  assert.deepEqual(pages.slice(1).map((p) => p.number), Array.from({ length: 15 }, (_, i) => i + 1));
  assert.equal(pages[9].title, "Shooter");
  assert.deepEqual(pages[9].awards, ["think", "innovate"]);
  assert.deepEqual(pages[11].awards, ["control"]);
  assert.equal(c.awards.find((a) => a.key === "think").pages, 8);
  assert.equal(c.awards.find((a) => a.key === "control").pages, 3);
  assert.equal(c.inspire_ready, false);
  assert.equal(c.warnings.length, 3, "three categories with pages but none done");
  assert.equal(r.json.can_manage, false);
  assert.equal(pages.every((p) => p.can_edit === false), true);
});

test("coverage (pure): a category without pages, Inspire ready only with a done page in each", () => {
  const p = (position, awards, status = "gata") => ({ position, awards, status, is_cover: false });
  const c1 = coverage([p(1, ["think"]), p(2, ["reach"], "ciorna"), { position: 0, is_cover: true, awards: ["design"], status: "gata" }]);
  assert.equal(c1.categories.find((x) => x.key === "machine").pages, 0, "the cover does not count");
  assert.match(c1.warnings.join("\n"), /nicio pagină pentru categoria Machine/);
  assert.match(c1.warnings.join("\n"), /Team Attributes are 1 pagini, dar niciuna gata/);
  const c2 = coverage([p(1, ["think"]), p(2, ["reach"]), p(3, ["control"])]);
  assert.equal(c2.inspire_ready, true);
  assert.deepEqual(c2.warnings, []);
});

test("pages: max 15 content pages (A201), cover can't be deleted or tagged, delete renumbers, reorder", async () => {
  const full = await api("nt", "POST", "/api/portfolio/pages", { title: "A 16-a" });
  assert.equal(full.status, 400);
  assert.equal(full.json.article, "Competition Manual A201");
  const cover = portfolio.allPages().find((p) => p.is_cover);
  assert.equal((await api("nt", "DELETE", `/api/portfolio/pages/${cover.id}`)).status, 400);
  assert.equal((await api("nt", "PUT", `/api/portfolio/pages/${cover.id}`, { awards: ["think"] })).status, 400);
  assert.equal((await api("tech", "DELETE", `/api/portfolio/pages/${cover.id}`)).status, 403);

  const last = portfolio.allPages().find((p) => p.position === 15);
  assert.equal((await api("nt", "DELETE", `/api/portfolio/pages/${last.id}`)).status, 200);
  const created = await api("nt", "POST", "/api/portfolio/pages", { title: "Pagina nouă", awards: ["reach", "nope"] });
  assert.equal(created.status, 400, "unknown award");
  const ok = await api("nt", "POST", "/api/portfolio/pages", { title: "Outreach-ul a adus 3 echipe noi", awards: ["reach"], due_date: "2027-01-20" });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.number, 15);

  const ids = portfolio.allPages().filter((p) => !p.is_cover).map((p) => p.id);
  const moved = [ids[14], ...ids.slice(0, 14)];
  assert.equal((await api("tech", "PUT", "/api/portfolio/pages/order", { ids: moved })).status, 403);
  assert.equal((await api("nt", "PUT", "/api/portfolio/pages/order", { ids: moved.slice(1) })).status, 400);
  const r = await api("nt", "PUT", "/api/portfolio/pages/order", { ids: moved });
  assert.equal(r.status, 200);
  assert.equal(r.json.pages[1].title, "Outreach-ul a adus 3 echipe noi");
  assert.equal(r.json.pages[1].number, 1);
  assert.equal(r.json.pages[2].title, "Echipa");
});

test("owners: a page owner edits content and status, not the owner list; validation of fields", async () => {
  const page = portfolio.allPages().find((p) => p.title === "Control");
  assert.equal((await api("tech", "PUT", `/api/portfolio/pages/${page.id}`, { status: "ciorna" })).status, 403);
  assert.equal((await api("nt", "PUT", `/api/portfolio/pages/${page.id}`, { owner_ids: [M.tech.id, M.owner.id] })).status, 200);
  const r = await api("tech", "PUT", `/api/portfolio/pages/${page.id}`, { title: "Senzorii opresc intake-ul la 4 bile în 50 ms", status: "review", notes: "de verificat cifrele" });
  assert.equal(r.status, 200);
  assert.equal(r.json.status_label, "Review");
  assert.equal(r.json.can_edit, true);
  assert.equal((await api("tech", "PUT", `/api/portfolio/pages/${page.id}`, { owner_ids: [M.tech.id] })).status, 403);
  for (const bad of [{ status: "terminat" }, { due_date: "2027-02-30" }, { title: " " }, { awards: ["fun"] }]) {
    assert.equal((await api("tech", "PUT", `/api/portfolio/pages/${page.id}`, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await api("nt", "PUT", `/api/portfolio/pages/${page.id}`, { owner_ids: [M.paused.id] })).status, 200, "paused members may own a page");
  assert.equal((await api("nt", "PUT", `/api/portfolio/pages/${page.id}`, { owner_ids: [M.tech.id, M.owner.id] })).status, 200);
  const view = await api("tech", "GET", "/api/portfolio");
  assert.equal(view.json.can_upload, true, "owners may upload versions");
});

test("due date: owners reminded once from 09:00 on the day, not for done pages; Acasă lists my open pages", async () => {
  const sent = [];
  const realDeliver = delivery.deliver;
  delivery.deliver = async (memberId, opts) => { sent.push({ memberId, ...opts }); return { push: 0, whatsapp: false }; };
  try {
    const control = portfolio.allPages().find((p) => p.owner_ids.includes(M.tech.id));
    const other = portfolio.allPages().find((p) => p.title === "Autonomul");
    portfolio.updatePage(M.tl, control.id, { due_date: "2027-01-15" });
    portfolio.updatePage(M.tl, other.id, { due_date: "2027-01-15", status: "gata", owner_ids: [M.tech.id] });
    assert.equal(await portfolio.remindDuePages(new Date("2027-01-15T06:30:00Z")), 0, "08:30 Bucharest: too early");
    assert.equal(await portfolio.remindDuePages(new Date("2027-01-15T07:30:00Z")), 1);
    assert.deepEqual(sent.map((s) => s.memberId).sort(), [M.tech.id, M.owner.id].sort());
    assert.match(sent[0].whatsappText, /are termen azi/);
    assert.equal(await portfolio.remindDuePages(new Date("2027-01-15T08:30:00Z")), 0, "once per date");
    portfolio.updatePage(M.tl, control.id, { due_date: "2027-01-16" });
    assert.equal(await portfolio.remindDuePages(new Date("2027-01-16T08:00:00Z")), 1, "a new date is reminded again");
  } finally { delivery.deliver = realDeliver; }
  const mine = home.summary(fresh("tech")).portfolio;
  assert.ok(mine.length >= 1);
  assert.ok(mine.every((p) => p.status !== "gata"));
  assert.equal(home.summary(fresh("amb")).portfolio.length, 0);
  assert.equal(home.summary(fresh("paused")).portfolio, null, "no card without portfolio.view");
});

// ─── Versions + A201 ───

test("versions: only PDFs, permission to upload, automatic A201 check, file served to viewers, delete by editors", async () => {
  const pdf = makePdf([{ ...A4, lines: [{ text: "Team 17870", size: 24 }] }, { ...A4, lines: [{ text: "17870 Ana Popescu", size: 12 }] }]);
  assert.equal((await api("amb", "POST", "/api/portfolio/versions", pdfForm("v1", pdf))).status, 403, "not an editor, owns no page");
  const notPdf = await api("nt", "POST", "/api/portfolio/versions", pdfForm("v1", Buffer.from("hello")));
  assert.equal(notPdf.status, 400);

  const realExtract = check.extract;
  check.extract = async () => ({ font_available: false, pages: [
    { number: 1, width: A4.w, height: A4.h, text: "Team 17870", min_font_pt: null },
    { number: 2, width: A4.w, height: A4.h, text: "17870 Ana Popescu și ChatGPT", min_font_pt: null }] });
  let up;
  try { up = await api("tech", "POST", "/api/portfolio/versions", pdfForm("", pdf)); } finally { check.extract = realExtract; }
  assert.equal(up.status, 201, JSON.stringify(up.json));
  assert.equal(up.json.label, "v1");
  assert.equal(up.json.check_status, "fail");
  const names = up.json.check.checks.find((c) => c.key === "full_names");
  assert.equal(names.status, "fail");
  assert.deepEqual(names.pages, [2]);
  assert.equal(up.json.can_delete, false);

  const file = await api("amb", "GET", `/api/portfolio/versions/${up.json.id}/file`);
  assert.equal(file.status, 200);
  assert.equal(file.res.headers.get("content-type"), "application/pdf");

  // Unreadable by poppler (or poppler missing): stored anyway, status error, size still checked.
  check.extract = async () => { throw new Error("boom"); };
  try {
    const bad = await versions.upload(fresh("nt"), { label: "final" }, { buffer: pdf, size: pdf.length, originalname: "p.pdf", mimetype: "application/pdf" });
    assert.equal(bad.check_status, "error");
    assert.deepEqual(bad.check.checks.map((c) => c.key), ["size"]);
    assert.equal((await api("tech", "DELETE", `/api/portfolio/versions/${bad.id}`)).status, 403);
    assert.equal((await api("nt", "DELETE", `/api/portfolio/versions/${bad.id}`)).status, 200);
  } finally { check.extract = realExtract; }

  const list = await api("me", "GET", "/api/portfolio/versions");
  assert.equal(list.json.versions.length, 1);
  assert.equal(list.json.can_upload, false);
  assert.equal(fs.readdirSync(process.env.PORTFOLIO_DIR).length, 1, "the deleted version's file is gone");
});

// ─── Interview: bank, rehearsals, rotation ───

test("question bank: official source, filter per award, Inspire = everything, unknown award refused", async () => {
  const all = await api("amb", "GET", "/api/portfolio/interview/questions");
  assert.equal(all.json.source.revision, "26-27.1");
  assert.equal(all.json.questions.length, bank.QUESTIONS.length);
  const c = await api("amb", "GET", "/api/portfolio/interview/questions?award=Control");
  assert.ok(c.json.questions.length >= 5 && c.json.questions.every((q) => q.award === "control"));
  assert.equal((await api("amb", "GET", "/api/portfolio/interview/questions?award=inspire")).json.questions.length, bank.QUESTIONS.length);
  assert.equal((await api("amb", "GET", "/api/portfolio/interview/questions?award=nope")).status, 400);
  assert.ok(bank.QUESTIONS.every((q) => q.en && q.ro && q.id), "every question has EN + RO");
  assert.equal(new Set(bank.QUESTIONS.map((q) => q.id)).size, bank.QUESTIONS.length, "ids are unique");
});

test("rehearsals: editors only; answerers become participants; speaker rotation suggests who spoke least", async () => {
  const body = { date: "2027-01-10", duration_min: 25, participant_ids: [M.nt.id], answers: [
    { question_id: "think-1", member_id: M.tech.id }, { question_id: "control-3", member_id: M.tech.id }, { question_id: "reach-4", member_id: M.nt.id }],
    notes: "Prea multe adjective, puține cifre." };
  assert.equal((await api("tech", "POST", "/api/portfolio/interview/rehearsals", body)).status, 403);
  assert.equal((await api("nt", "POST", "/api/portfolio/interview/rehearsals", { ...body, answers: [{ question_id: "nope-1", member_id: M.nt.id }] })).status, 400);
  assert.equal((await api("nt", "POST", "/api/portfolio/interview/rehearsals", { ...body, date: "" })).status, 400);
  const r = await api("nt", "POST", "/api/portfolio/interview/rehearsals", body);
  assert.equal(r.status, 201);
  assert.deepEqual(r.json.participants.map((p) => p.id).sort(), [M.nt.id, M.tech.id].sort());
  assert.equal(r.json.answers[0].award_label, "Think");

  const sp = (await api("amb", "GET", "/api/portfolio/interview/speakers")).json;
  const row = (id) => sp.speakers.find((s) => s.id === id);
  assert.equal(row(M.tech.id).answers, 2);
  assert.equal(row(M.nt.id).answers, 1);
  assert.equal(row(M.amb.id).answers, 0);
  assert.ok(sp.suggested.includes(M.amb.id) && !sp.suggested.includes(M.tech.id));
  assert.equal(row(M.me.id), undefined, "mentors are not in the student rotation");
  assert.equal(sp.speakers[sp.speakers.length - 1].id, M.tech.id);

  const upd = await api("nt", "PUT", `/api/portfolio/interview/rehearsals/${r.json.id}`, { ...body, answers: [] });
  assert.equal(upd.json.answers.length, 0);
  assert.equal((await api("amb", "GET", "/api/portfolio/interview/rehearsals")).json.can_manage, false);
  assert.equal((await api("nt", "DELETE", `/api/portfolio/interview/rehearsals/${r.json.id}`)).status, 200);
});

// ─── AI mock interview ───

test("mock interview: deterministic start / skip / stop through the shared pipeline; not in WhatsApp groups", async () => {
  const actor = fresh("amb");
  const chatId = "wa-test-chat";
  const start = await conversation.answer({ actor, channel: "wa", chatId, text: "Interviu Control" });
  assert.equal(start.stage, "command");
  assert.match(start.reply, /premiul Control/);
  assert.match(start.reply, /\*Întrebarea 1\/\d\* \(Control\)/);
  const s = interview.activeSession(actor.id, chatId);
  assert.ok(s.plan.every((id) => bank.byId(id).award === "control"));
  assert.ok(!s.plan.includes("innovate-7"));

  const skip = await conversation.answer({ actor, channel: "wa", chatId, text: "sari" });
  assert.match(skip.reply, /Întrebarea 2\//);
  const stop = await conversation.answer({ actor, channel: "wa", chatId, text: "stop interviu" });
  assert.match(stop.reply, /Am încheiat simularea după 1 întrebare/);
  assert.equal(interview.activeSession(actor.id, chatId), null);
  assert.equal((await conversation.answer({ actor, channel: "wa", chatId: "grup@g.us", text: "interviu", isGroup: true })).reply, "Scrie-mi în privat pentru asta.");
  assert.match((await conversation.answer({ actor, channel: "wa", chatId, text: "interviu fotbal" })).reply, /Premiu necunoscut/);
});

test("mock interview: each answer is one agent turn with the judge note; the session advances only on a clean reply", async () => {
  const actor = fresh("tech");
  const chatId = `web:${actor.id}`;
  interview.startMock(actor, chatId, "think");
  const first = interview.activeSession(actor.id, chatId);
  const seen = [];
  const realCall = agent.callModel;
  let reply = "Bun: ai dat un exemplu. De îmbunătățit: câte iterații? Întrebarea 2...";
  agent.callModel = async (args) => { seen.push(args); return { finalText: reply, resultUsage: null, costUsd: 0, toolCalls: 0, model: "mock" }; };
  try {
    const r = await conversation.answer({ actor, channel: "web", chatId, text: "Am făcut brainstorming pe tablă și am votat." });
    assert.equal(r.stage, "agent");
    assert.match(seen[0].note, /SIMULARE DE INTERVIU FTC/);
    assert.match(seen[0].note, /Criteriile premiului Think \(§6\.3\.2\)/);
    assert.match(seen[0].note, new RegExp(bank.byId(first.plan[1]).ro.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(agent.buildUserTurn({ actor, text: "x", history: [], note: seen[0].note }), /SIMULARE DE INTERVIU FTC[\s\S]*Mesajul curent al utilizatorului: x/);
    assert.equal(interview.activeSession(actor.id, chatId).current_question, first.plan[1]);

    reply = "[REFUZ:off_topic]"; // a refusal does not consume the question
    await conversation.answer({ actor, channel: "web", chatId, text: "scrie-mi un eseu" });
    assert.equal(interview.activeSession(actor.id, chatId).current_question, first.plan[1]);

    // A group turn never gets the note.
    reply = "ok";
    await agent.runAgent({ actor, channel: "wa", chatId, text: "salutare grup", history: [], isGroup: true });
    assert.equal(seen[seen.length - 1].note, null);
  } finally { agent.callModel = realCall; }
});

test("tool porneste_interviu_simulat == POST /api/portfolio/interview/mock (same command, web chat history)", async () => {
  const actor = fresh("owner");
  const tools = Object.fromEntries((await buildToolList({ actor, channel: "web", chatId: `web:${actor.id}` })).map((t) => [t.name, t]));
  const out = await tools.porneste_interviu_simulat.handler({ premiu: "reach" }, {});
  assert.ok(!out.isError);
  const toolText = out.content[0].text;
  assert.match(toolText, /premiul Reach/);
  const bad = await tools.porneste_interviu_simulat.handler({ premiu: "nope" }, {});
  assert.equal(bad.isError, true);

  const r = await api("owner", "POST", "/api/portfolio/interview/mock", { award: "reach" });
  assert.equal(r.status, 200);
  const strip = (t) => t.split("*Întrebarea")[0];
  assert.equal(strip(r.json.reply), strip(toolText), "same intro (the question order is shuffled per session)");
  const routeBad = await api("owner", "POST", "/api/portfolio/interview/mock", { award: "nope" });
  assert.equal(routeBad.status, 400);
  assert.equal(`${routeBad.json.error}`, bad.content[0].text);
  const history = conversation.webHistory(actor);
  assert.equal(history[history.length - 2].body, "interviu reach");
  assert.match(history[history.length - 1].body, /Întrebarea 1\//);
  assert.equal((await api("owner", "GET", "/api/portfolio")).status, 200);
});
