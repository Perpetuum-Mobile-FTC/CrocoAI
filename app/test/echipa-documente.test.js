// Echipă + Documente as one page each (docs/design-echipa-documente.md): per-member document summary / row (same permission as
// the matrix), directory fields for search, redirects, and the pure front-end modules (search / filters / sort, old URLs).
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const { initEnv, makeMembers, login } = require("./_assign-env");

const env = initEnv("echipa_documente");
const { server } = require("../server");
const db = require("../src/db");

const PUBLIC = path.join(__dirname, "..", "public");
let BASE;
let M;
before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" },
    { key: "co", role: "co_leader" },
    { key: "mentor", role: "mentor" },
    { key: "head", role: "head_tech", department: "tehnic" },
    { key: "a", role: "member" },
    { key: "b", role: "member" },
    { key: "gone", role: "member", status: "iesit" },
  ]);
  db.prepare("UPDATE members SET class = '10A' WHERE id = ?").run(M.a.id);
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  env.cleanup();
});

const call = async (p, cookie, opts = {}) => {
  const res = await fetch(`${BASE}${p}`, { redirect: "manual", ...opts, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(opts.headers || {}) } });
  const ct = res.headers.get("content-type") || "";
  return { status: res.status, res, body: ct.includes("json") ? await res.json() : null };
};
const as = (m) => login(BASE, m.phone);

function addDoc(memberId, typeKey, status) {
  return db.prepare("INSERT INTO member_documents (member_id, type_key, status, file_path, original_name, mime, size) VALUES (?, ?, ?, 'f.pdf', 'f.pdf', 'application/pdf', 1)")
    .run(memberId, typeKey, status).lastInsertRowid;
}

// ─── Server: per-member document summary and row ───

test("GET /api/documents/summary: counts + state per member, same people and same permission as the matrix", async () => {
  addDoc(M.b.id, "anexa5_confidentialitate", "aprobat");
  addDoc(M.b.id, "fisa_medicala", "respins");
  addDoc(M.b.id, "first_policies", "incarcat");
  const tl = await as(M.tl);
  const { status, body } = await call("/api/documents/summary", tl);
  assert.equal(status, 200);
  const b = body.find((r) => r.member_id === M.b.id);
  const matrix = (await call("/api/documents/matrix", tl)).body;
  const row = matrix.find((r) => r.member_id === M.b.id);
  assert.equal(b.total, row.documents.length);
  assert.equal(b.aprobat, 1);
  assert.equal(b.respins, 1);
  assert.equal(b.de_verificat, 1);
  assert.equal(b.lipsa, b.total - 3);
  assert.equal(b.state, "respins", "a rejected document is what needs attention first");
  const a = body.find((r) => r.member_id === M.a.id);
  assert.equal(a.state, "lipsa");
  assert.equal(a.lipsa, a.total);
  assert.deepEqual(body.map((r) => r.member_id).sort(), matrix.map((r) => r.member_id).sort(), "same members as the matrix (those who left are not in it)");
  assert.ok(!body.some((r) => r.member_id === M.gone.id));
});

test("documents summary and member row: only documents.review (TL / co-leader); heads, mentors and members get 403", async () => {
  for (const p of ["/api/documents/summary", `/api/documents/member/${M.b.id}`]) {
    assert.equal((await call(p, await as(M.co))).status, 200, `co ${p}`);
    for (const who of [M.head, M.mentor, M.a]) assert.equal((await call(p, await as(who))).status, 403, `${who.role} ${p}`);
    assert.equal((await call(p)).status, 401, `anonymous ${p}`);
  }
});

test("GET /api/documents/member/:id is the matrix row of that member; medical sheet can_open stays TL / mentor-only", async () => {
  const tl = await as(M.tl);
  const matrixRow = (await call("/api/documents/matrix", tl)).body.find((r) => r.member_id === M.b.id);
  const mine = await call(`/api/documents/member/${M.b.id}`, tl);
  assert.deepEqual(mine.body, matrixRow);
  const medical = (who) => who.documents.find((d) => d.key === "fisa_medicala");
  assert.equal(medical(mine.body).can_open, true);
  const co = (await call(`/api/documents/member/${M.b.id}`, await as(M.co))).body;
  assert.equal(medical(co).can_open, false, "Art. 41.4: the co-leader sees the status, not the file");
  assert.equal(medical(co).status, "respins");
});

test("opening a medical sheet from the card still goes through the tighter permission and writes the access log", async () => {
  const docId = db.prepare("SELECT id FROM member_documents WHERE member_id = ? AND type_key = 'fisa_medicala'").get(M.b.id).id;
  db.prepare("DELETE FROM audit_log").run();
  const orig = console.log;
  console.log = () => {};
  try {
    assert.equal((await call(`/api/documents/file/${docId}`, await as(M.co))).status, 403);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log").get().c, 0, "refused: nothing opened, nothing logged");
    await call(`/api/documents/file/${docId}`, await as(M.tl)); // the file is not on disk in the test: 404, but the open was logged first
  } finally { console.log = orig; }
  const rows = db.prepare("SELECT * FROM audit_log WHERE action = 'fisa_medicala.open'").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].member_id, M.b.id);
});

test("member row: unknown member 404; a member who left has nothing to review", async () => {
  const tl = await as(M.tl);
  assert.equal((await call("/api/documents/member/999999", tl)).status, 404);
  const gone = (await call(`/api/documents/member/${M.gone.id}`, tl)).body;
  assert.deepEqual(gone.documents, []);
  assert.equal(gone.left, true);
});

test("approve / reject from the card use the existing review route (and its permission)", async () => {
  const tl = await as(M.tl);
  const json = { "Content-Type": "application/json" };
  const id = db.prepare("SELECT id FROM member_documents WHERE member_id = ? AND type_key = 'first_policies'").get(M.b.id).id;
  const reject = await call(`/api/documents/${id}/review`, tl, { method: "POST", headers: json, body: JSON.stringify({ status: "respins", note: "Lipsește semnătura" }) });
  assert.equal(reject.status, 200);
  const row = (await call(`/api/documents/member/${M.b.id}`, tl)).body.documents.find((d) => d.key === "first_policies");
  assert.equal(row.status, "respins");
  assert.equal(row.review_note, "Lipsește semnătura");
  const asMember = await call(`/api/documents/${id}/review`, await as(M.a), { method: "POST", headers: json, body: JSON.stringify({ status: "aprobat" }) });
  assert.equal(asMember.status, 403);
});

// ─── Server: directory fields the search uses ───

test("GET /api/members: phone + username only on rows the viewer may see contacts of (never widened); search by class works for all", async () => {
  const tlRows = (await call("/api/members", await as(M.tl))).body;
  const b = tlRows.find((r) => r.id === M.b.id);
  assert.equal(b.phone, M.b.phone);
  assert.equal(b.username, M.b.username);
  const mentorRows = (await call("/api/members", await as(M.mentor))).body;
  assert.equal(mentorRows.find((r) => r.id === M.b.id).phone, M.b.phone, "oversight roles may see contacts (members.view_contacts)");
  const memberRows = (await call("/api/members", await as(M.a))).body;
  const other = memberRows.find((r) => r.id === M.b.id);
  assert.ok(!("phone" in other) && !("username" in other), "another member's contacts are not in a member's rows");
  assert.ok(!("last_seen_at" in other));
  const own = memberRows.find((r) => r.id === M.a.id);
  assert.equal(own.phone, M.a.phone, "their own row has their own phone");
  assert.equal(own.class, "10A");
});

// ─── Server: addresses ───

test("/regulament keeps its query and lands on the reading page; /membri and /grupuri land on Echipă", async () => {
  for (const [from, to] of [["/regulament", "/documente/regulament"], ["/regulament?q=sanctiuni", "/documente/regulament?q=sanctiuni"],
    ["/membri", "/echipa"], ["/grupuri", "/echipa?panou=grupuri"]]) {
    for (const cookie of [await as(M.a), null]) {
      const r = await call(from, cookie);
      assert.equal(r.status, 302, from);
      assert.equal(r.res.headers.get("location"), to, from);
    }
  }
});

test("the new pages are SPA routes: served when logged in, login?next keeps the full address when not", async () => {
  const cookie = await as(M.a);
  for (const p of ["/echipa", "/echipa?panou=roluri", "/membri/12", "/membri/12?sectiune=documente", "/documente", "/documente/regulament", "/documente/manual-ftc?doc=npe"]) {
    const r = await call(p, cookie);
    assert.equal(r.status, 200, p);
    assert.match(r.res.headers.get("content-type"), /text\/html/);
  }
  const anon = await call("/documente/regulament?q=art", null);
  assert.equal(anon.status, 302);
  assert.equal(anon.res.headers.get("location"), `/login?next=${encodeURIComponent("/documente/regulament?q=art")}`);
});

test("links made by the server land in the new design: upload -> Echipă documents filter, manual update -> manual page", () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, "..", "src", "services", f), "utf8");
  assert.match(src("documents.js"), /"document_uploaded", "Document încărcat", body, "\/echipa\?documente=de_verificat"/);
  assert.match(src("ftc-manual-updater.js"), /link: "\/documente\/manual-ftc"/);
});

// ─── Front-end: pure modules ───

async function esm(rel) {
  const tmp = path.join(os.tmpdir(), `crocoai-${path.basename(rel, ".js")}-${process.pid}.mjs`);
  fs.copyFileSync(path.join(PUBLIC, rel), tmp);
  try { return await import(pathToFileURL(tmp).href); } finally { fs.unlinkSync(tmp); }
}

const person = (o) => ({ id: 1, name: "Test Persoana", role: "member", department: "tehnic", status: "activ", ...o });

test("search: diacritics and case do not matter; username, class and phone (0744555xxx / +40) are searched when the row has them", async () => {
  const m = await esm("js/echipa-model.js");
  const p = person({ name: "Ștefan Țicu", username: "stefan.ticu", class: "10A", phone: "40744555123" });
  for (const q of ["stefan", "ȘTEFAN țicu", "ticu stefan", "stefan.t", "10a", "0744555", "+40 744 555", "744555123"]) assert.ok(m.matchesQuery(p, q), q);
  for (const q of ["ionel", "11b", "0755", "stefan 11b"]) assert.ok(!m.matchesQuery(p, q), q);
  assert.ok(!m.matchesQuery(person({ name: "Fără Telefon" }), "0744555"), "a row without a phone never matches a number");
  assert.ok(m.matchesQuery(person({ name: "Oricine" }), ""));
});

test("default view hides who left; the Status filter brings them back (or shows everybody)", async () => {
  const m = await esm("js/echipa-model.js");
  const people = [person({ id: 1, name: "A" }), person({ id: 2, name: "B", status: "iesit" }), person({ id: 3, name: "C", status: "pauza" }), person({ id: 4, name: "D", status: "alumni" })];
  const names = (f) => m.filterPeople(people, f).map((p) => p.name);
  assert.deepEqual(names({}), ["A", "C", "D"]);
  assert.deepEqual(names({ status: "iesit" }), ["B"]);
  assert.deepEqual(names({ status: "toate" }), ["A", "B", "C", "D"]);
  assert.deepEqual(names({ status: "pauza" }), ["C"]);
  assert.match(m.STATUS_OPTIONS[0][1], /fără cei ieșiți/, "the default option says it hides them");
  assert.ok(m.STATUS_OPTIONS.some(([v, l]) => v === "toate" && /inclusiv ieșiții/.test(l)));
});

test("filters: department, Non-Tehnic team (incl. none), role, documents state", async () => {
  const m = await esm("js/echipa-model.js");
  const nt = (k) => ({ team_key: k, team_label: k, role_label: "x", is_coordinator: false });
  const docs = (o) => m.docCounts(o);
  const people = [
    person({ id: 1, name: "A", department: "non-tehnic", nt: nt("media"), docs: docs(["aprobat", "aprobat"]) }),
    person({ id: 2, name: "B", department: "tehnic", docs: docs(["lipsa", "aprobat"]) }),
    person({ id: 3, name: "C", role: "volunteer", department: "non-tehnic", nt: nt("outreach"), docs: docs(["incarcat", "aprobat"]) }),
    person({ id: 4, name: "D", docs: docs(["respins", "lipsa"]) }),
    person({ id: 5, name: "E" }), // no document data
  ];
  const ids = (f) => m.filterPeople(people, { status: "toate", ...f }).map((p) => p.id);
  assert.deepEqual(ids({ dept: "non-tehnic" }), [1, 3]);
  assert.deepEqual(ids({ nt: "media" }), [1]);
  assert.deepEqual(ids({ nt: "_none" }), [2, 4, 5]);
  assert.deepEqual(ids({ role: "volunteer" }), [3]);
  assert.deepEqual(ids({ docs: "lipsa" }), [2, 4]);
  assert.deepEqual(ids({ docs: "de_verificat" }), [3]);
  assert.deepEqual(ids({ docs: "respins" }), [4]);
  assert.deepEqual(ids({ docs: "complet" }), [1]);
  assert.deepEqual(ids({ dept: "tehnic", docs: "lipsa", q: "d" }), [4], "filters combine");
});

test("sorting + which sorts exist: only the ones whose data the rows carry", async () => {
  const m = await esm("js/echipa-model.js");
  const plain = [person({ id: 1, name: "Zoe" }), person({ id: 2, name: "Ana", role: "team_leader" })];
  assert.deepEqual(m.availableSorts(plain).map(([k]) => k), ["nume", "departament", "rol"], "a member's rows: no activity, documents, behaviours or team");
  const rich = [
    person({ id: 1, name: "Zoe", last_seen_at: "2026-12-01T10:00:00Z", docs: m.docCounts(["aprobat"]), bh: { pozitiv: 2, negativ: 0 }, nt: { team_key: "media", team_label: "Media", role_label: "x" } }),
    person({ id: 2, name: "Ana", role: "team_leader", last_seen_at: "2026-12-10T10:00:00Z", docs: m.docCounts(["lipsa", "aprobat"]), bh: { pozitiv: 0, negativ: 3 } }),
    person({ id: 3, name: "Mia", last_seen_at: null, docs: m.docCounts(["aprobat", "aprobat"]), bh: { pozitiv: 0, negativ: 1 } }),
  ];
  assert.deepEqual(m.availableSorts(rich).map(([k]) => k), ["nume", "departament", "echipa", "rol", "activitate", "documente", "comportamente"]);
  const order = (key, roles) => m.sortPeople(rich, key, roles).map((p) => p.name);
  assert.deepEqual(order("nume"), ["Ana", "Mia", "Zoe"]);
  assert.deepEqual(order("rol", ["team_leader", "member"]), ["Ana", "Mia", "Zoe"]);
  assert.deepEqual(order("activitate"), ["Ana", "Zoe", "Mia"], "most recent first, never seen last");
  assert.deepEqual(order("documente"), ["Ana", "Mia", "Zoe"], "least complete first");
  assert.deepEqual(order("comportamente"), ["Ana", "Mia", "Zoe"], "most negative first");
  assert.deepEqual(order("echipa"), ["Zoe", "Ana", "Mia"], "people with a team first");
  assert.equal(m.countLabel(1), "1 persoană");
  assert.equal(m.countLabel(12), "12 persoane");
});

test("document state of a row: worst first (respins > lipsă > de verificat > complete), own list from /api/documents/me", async () => {
  const m = await esm("js/echipa-model.js");
  assert.equal(m.docCounts(["aprobat", "incarcat", "lipsa", "respins"]).state, "respins");
  assert.equal(m.docCounts(["aprobat", "incarcat", "lipsa"]).state, "lipsa");
  assert.equal(m.docCounts(["aprobat", "incarcat"]).state, "de_verificat");
  assert.equal(m.docCounts(["aprobat"]).state, "complet");
  assert.equal(m.docPill(m.docCounts(["lipsa", "lipsa", "aprobat"])).text, "2 lipsă");
  assert.equal(m.docPill(m.docCounts(["aprobat"])).text, "Complete");
  assert.equal(m.docPill(null), null);
  assert.equal(m.docCountsOfMine([{ document: null }, { document: { status: "aprobat" } }]).lipsa, 1);
});

test("old Echipă URLs map to a popup / panel / the list, canonical form given", async () => {
  const u = await esm("js/legacy-urls.js");
  const s = (p, q = "", h = "") => u.echipaState(p, q, h);
  assert.equal(s("/echipa").canonical, null);
  assert.equal(s("/echipa", "?tab=membri").canonical, "/echipa");
  assert.deepEqual([s("/echipa", "?tab=grupuri").panel, s("/echipa", "?tab=grupuri").canonical], ["grupuri", "/echipa?panou=grupuri"]);
  for (const tab of ["roluri", "rolul-meu"]) assert.equal(s("/echipa", `?tab=${tab}`).panel, "roluri", tab);
  assert.equal(s("/echipa", "?panou=roluri").canonical, null);
  assert.equal(s("/echipa", "?tab=comportamente").select, true, "behaviours for several people = select mode of the list");
  assert.equal(s("/echipa", "?tab=cereri").cereri, true);
  assert.equal(s("/echipa", "", "#cereri").cereri, true);
  assert.equal(s("/echipa", "?documente=lipsa").docs, "lipsa");
  assert.equal(s("/echipa", "?documente=nimic").docs, "");
  assert.equal(s("/echipa", "?panou=nimic").panel, "");
  assert.equal(s("/documente"), null);
  // member card
  assert.deepEqual([s("/membri/5").memberId, s("/membri/5").section, s("/membri/5").canonical], ["5", "", null]);
  const tabToSection = { info: "profil", parinti: "profil", prezenta: "profil", taskuri: "profil", integrare: "rol", documente: "documente", comportamente: "comportamente", avertismente: "comportamente" };
  for (const [tab, section] of Object.entries(tabToSection)) {
    const r = s("/membri/5", `?tab=${tab}`);
    assert.equal(r.section, section, tab);
    assert.equal(r.canonical, `/membri/5?sectiune=${section}`, tab);
  }
  assert.equal(s("/membri/5", "?sectiune=documente").canonical, null);
  assert.equal(s("/membri/5", "?sectiune=nimic").section, "");
  assert.equal(s("/membri/5", "?tab=nimic").section, "");
});

test("old Documente URLs: Regulament -> its reading page (query + #article kept), Matrice -> Echipă, Resurse -> scroll", async () => {
  const u = await esm("js/legacy-urls.js");
  assert.deepEqual(u.documenteTarget("?tab=regulament", "#art-5"), { redirect: "/documente/regulament#art-5", scroll: "" });
  assert.deepEqual(u.documenteTarget("?tab=regulament&q=art", ""), { redirect: "/documente/regulament?q=art", scroll: "" });
  assert.deepEqual(u.documenteTarget("?tab=matrice", ""), { redirect: "/echipa?documente=de_verificat", scroll: "" });
  assert.deepEqual(u.documenteTarget("?tab=resurse", ""), { redirect: "", scroll: "resurse" });
  assert.deepEqual(u.documenteTarget("", "#resurse"), { redirect: "", scroll: "resurse" });
  assert.deepEqual(u.documenteTarget("", ""), { redirect: "", scroll: "" });
  assert.deepEqual(u.documenteTarget("?tab=documente", ""), { redirect: "", scroll: "" });
});

test("article links made by the SPA go to the reading page", async () => {
  const ui = await esm("js/ui.js");
  assert.match(ui.linkifyArticles("vezi Art. 20.1 și Art 51"), /href="\/documente\/regulament#art-20\.1"[\s\S]*href="\/documente\/regulament#art-51"/);
});

// ─── Front-end: wiring (no DOM) ───

const read = (rel) => fs.readFileSync(path.join(PUBLIC, "js", rel), "utf8");

test("wiring: no inline handlers, one h1 per page, no role lists in the new pages, popups are address-driven", () => {
  for (const f of ["pages/echipa.js", "pages/membri-profil.js", "pages/membri-dialoguri.js", "pages/documente.js", "pages/regulament.js", "echipa-model.js", "legacy-urls.js"]) {
    const src = read(f);
    assert.doesNotMatch(src, /\son(click|change|input|submit|load|error)=/i, `${f}: CSP script-src 'self' - no inline handlers`);
    assert.doesNotMatch(src, /["'`](team_leader|co_leader|head_tech|head_nontech|mentor)["'`]/, `${f}: rights come from can(action) / the rows, not from role lists`);
  }
  assert.equal((read("pages/echipa.js").match(/<h1[ >]/g) || []).length, 1);
  assert.equal((read("pages/documente.js").match(/<h1[ >]/g) || []).length, 1);
  assert.equal((read("pages/regulament.js").match(/<h1[ >]/g) || []).length, 1, "readHead is the only h1 (one per reading page)");
  const echipa = read("pages/echipa.js");
  assert.match(echipa, /cleanup\.onLocation = onLocation/, "same page, other address: handled in place (Back closes the popup)");
  assert.match(echipa, /history\.back\(\)/);
  const app = read("app.js");
  assert.match(app, /router\.register\("\/membri\/:id", \(p, c\) => mountEchipa\(c\)\)/);
  assert.match(app, /router\.register\("\/documente\/regulament"/);
  assert.match(app, /router\.register\("\/documente\/manual-ftc"/);
  assert.match(read("router.js"), /onLocation/);
});

test("wiring: the card keeps every feature of the old profile (parents, attendance, warnings, onboarding, edit, reset, link, remove)", () => {
  const card = read("pages/membri-profil.js") + read("pages/membri-dialoguri.js");
  for (const needle of ["loadGuardians", "renderAttendance", "loadWarnings", "loadOnboarding", "openEditOwnModal", "openChangePasswordModal", "openEditMemberModal",
    "reset-password", "completion-links/bulk", "openRemoveMemberModal", "can_remove", "renderTasks", "bindNativeSettings", "loadMemberBehaviors", "/api/documents/member/"]) {
    assert.ok(card.includes(needle), needle);
  }
  assert.match(card, /\/api\/documents\/file\/\$\{esc\(d\.document_id\)\}/, "Vezi opens the authorized download (access log + medical permission are the server's)");
});

test("regulament reading page: tables, diagrams and lists are rendered, nothing raw is left", async () => {
  const { pathToFileURL } = require("url");
  let mod;
  try { mod = await import(pathToFileURL(require("path").join(__dirname, "..", "public", "js", "pages", "regulament.js")).href); }
  catch (e) { assert.fail(`regulament.js does not load in node: ${e.message}`); }
  const html = mod.mdToHtml("Se poate dacă:\n- **unu**;\n- doi <b>\n\n| A | B |\n|---|:-:|\n| 1 | x |\n\n```\nTL\n└── CL\n\nMentori\n```\n\n---\n\nDenumit *gazdă*.");
  assert.match(html, /<p>Se poate dacă:<\/p><ul><li><strong>unu<\/strong>;<\/li><li>doi &lt;b&gt;<\/li><\/ul>/);
  assert.match(html, /<th scope="col">A<\/th>/);
  assert.match(html, /<td>1<\/td><td>x<\/td>/);
  assert.match(html, /<pre class="reg-pre">TL\n└── CL\n\nMentori<\/pre>/);
  assert.match(html, /<em>gazdă<\/em>/);
  assert.doesNotMatch(html, /\||```|---/);
});
