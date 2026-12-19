// Documents per age group: minors only get the minor forms, adults only the adult ones.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("documents_age");
const { server } = require("../server");
const db = require("../src/db");
const documents = require("../src/services/documents");
const templates = require("../src/services/doc-templates");

const MINOR = ["consimtamant_participanti_minori", "consimtamant_imagine_minori"];
const ADULT = ["consimtamant_participanti_majori", "consimtamant_imagine_majori"];
let BASE, M;
const raw = (m) => db.prepare("SELECT * FROM members WHERE id = ?").get(m.id);
const keys = (m) => documents.requiredFor(raw(m)).map((d) => d.key);
const yearsAgo = (n) => { const d = new Date(); d.setFullYear(d.getFullYear() - n); return d.toISOString().slice(0, 10); };

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [{ key: "tl", role: "team_leader" }, { key: "minor", role: "member" }, { key: "adult", role: "member" },
    { key: "unknown", role: "member" }, { key: "mentor", role: "mentor" }, { key: "asked", role: "member" }]);
  const set = db.prepare("UPDATE members SET birthdate = ? WHERE id = ?");
  set.run(yearsAgo(15), M.minor.id);
  set.run(yearsAgo(18), M.adult.id);
  set.run(yearsAgo(19), M.tl.id);
  db.prepare("UPDATE members SET requested_role = 'mentor' WHERE id = ?").run(M.asked.id);
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

test("required documents: only the member's own age group, common ones for everybody", () => {
  for (const m of [M.minor, M.unknown]) {
    assert.deepEqual(MINOR.filter((k) => !keys(m).includes(k)), []);
    assert.deepEqual(ADULT.filter((k) => keys(m).includes(k)), []);
  }
  for (const m of [M.adult, M.mentor, M.asked]) { // mentors have no birthdate, but are adults
    assert.deepEqual(ADULT.filter((k) => !keys(m).includes(k)), []);
    assert.deepEqual(MINOR.filter((k) => keys(m).includes(k)), []);
  }
  for (const m of [M.minor, M.adult]) assert.ok(keys(m).includes("first_policies") && keys(m).includes("fisa_medicala"));
});

test("upload of the other age group's form is refused, also when a leader uploads for the member", async () => {
  const send = async (who, key, memberId) => {
    const fd = new FormData();
    fd.append("file", new Blob(["%PDF-1.4 x"], { type: "application/pdf" }), "x.pdf");
    if (memberId) fd.append("member_id", String(memberId));
    const res = await fetch(`${BASE}/api/documents/${key}/upload`, { method: "POST", headers: { Cookie: await login(BASE, who.phone) }, body: fd });
    return { status: res.status, body: await res.json() };
  };
  const bad = await send(M.minor, ADULT[0]);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, "Documentul este doar pentru majori.");
  assert.equal((await send(M.adult, MINOR[0])).body.error, "Documentul este doar pentru minori.");
  assert.equal((await send(M.adult, "acord_parental_deplasare")).status, 400);
  assert.equal((await send(M.tl, ADULT[0], M.minor.id)).status, 400);
  assert.equal((await send(M.minor, MINOR[0])).status, 200);
  assert.equal((await send(M.minor, "acord_parental_deplasare")).status, 200);
  assert.equal((await send(M.adult, ADULT[0])).status, 200);
});

test("every pdf type has its template file; annexes ask for the parent's signature only for minors", async () => {
  const cookie = await login(BASE, M.minor.phone);
  for (const t of documents.listTypes().filter((x) => x.source === "pdf")) {
    const res = await fetch(`${BASE}/api/documents/template/${t.key}`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200, t.key);
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
  }
  for (const key of ["anexa5_confidentialitate", "anexa6_regulament", "anexa13_foto_video", "fisa_medicala"]) {
    assert.match(templates.render(key, raw(M.minor)), /Semnătura părintelui\/tutorelui/, key);
    assert.doesNotMatch(templates.render(key, raw(M.adult)), /părintelui/, key);
  }
});
