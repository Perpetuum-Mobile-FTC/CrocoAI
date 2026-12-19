// /scaneaza (Task 8): parseScan (pure, from the page module), the SPA route and the menu entry.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const DB_FILE = path.join(__dirname, "._scan_page_test.db");
process.env.DB_PATH = DB_FILE;
process.env.JWT_SECRET = "test-jwt-secret";
for (const ext of ["", "-wal", "-shm"]) { try { fs.unlinkSync(DB_FILE + ext); } catch {} }

const { server } = require("../server");
const PUBLIC = path.join(__dirname, "..", "public");
let BASE;
before(async () => { await new Promise((r) => server.listen(0, r)); BASE = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); for (const ext of ["", "-wal", "-shm"]) { try { fs.unlinkSync(DB_FILE + ext); } catch {} } });

async function load(file) {
  const tmp = path.join(os.tmpdir(), `crocoai-${process.pid}-${path.basename(file)}.mjs`);
  fs.copyFileSync(path.join(PUBLIC, "js", file), tmp);
  return import(pathToFileURL(tmp).href);
}

const TOKEN = "12.AbC_-0123456789x"; // <meeting id>.<16 chars>
test("parseScan accepts the team URL and same-origin paths, rejects the rest", async () => {
  const { parseScan } = await load("pages/scaneaza.js");
  const o = "http://localhost:3001";
  assert.equal(parseScan(`https://crocoai.perpetuummobile.tech/p/${TOKEN}`, o), `/p/${TOKEN}`);
  assert.equal(parseScan(`${o}/p/${TOKEN}`, o), `/p/${TOKEN}`);
  assert.equal(parseScan(`/p/${TOKEN}`, o), `/p/${TOKEN}`);
  assert.equal(parseScan(`  /p/${TOKEN}\n`, o), `/p/${TOKEN}`);
  for (const bad of [
    `https://evil.example/p/${TOKEN}`, `https://crocoai.perpetuummobile.tech.evil.example/p/${TOKEN}`,
    `http://crocoai.perpetuummobile.tech/p/${TOKEN}`, `https://crocoai.perpetuummobile.tech/p/${TOKEN}?x=1`,
    `https://crocoai.perpetuummobile.tech/admin`, `https://crocoai.perpetuummobile.tech/p/short`,
    `https://crocoai.perpetuummobile.tech/p/${TOKEN}/extra`, `//evil.example/p/${TOKEN}`,
    "https://user@crocoai.perpetuummobile.tech/p/" + TOKEN, "javascript:alert(1)", "hello", "", null, undefined,
  ]) assert.equal(parseScan(bad, o), null, String(bad));
});

test("Scanează prezența: no menu entry (2026-12-19), a button on Prezență and on Acasă; /scaneaza serves the shell (login redirect when logged out)", async () => {
  const S = await load("sections.js");
  assert.ok(!S.SECTIONS.some((x) => x.key === "scaneaza"));
  assert.equal(S.sectionForPath("/scaneaza"), "sedinte");
  for (const f of ["prezenta.js", "acasa.js"]) assert.match(fs.readFileSync(path.join(__dirname, "../public/js/pages", f), "utf8"), /href="\/scaneaza"/);
  const res = await fetch(`${BASE}/scaneaza`, { redirect: "manual" });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), `/login?next=${encodeURIComponent("/scaneaza")}`);
});

test("jsQR is vendored with its license header and served statically, not precached", async () => {
  const res = await fetch(`${BASE}/vendor/jsQR.js`);
  assert.equal(res.status, 200);
  assert.match((await res.text()).slice(0, 200), /jsQR 1\.4\.0/);
  assert.ok(!require("../src/pwa").precacheList().some((u) => u.startsWith("/vendor")));
});
