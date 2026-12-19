const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { initEnv } = require("./_assign-env");
const env = initEnv("app-release");
const apkDir = fs.mkdtempSync(path.join(os.tmpdir(), "apk-"));
process.env.APK_DIR = apkDir;
const { server } = require("../server");
const db = require("../src/db");

let BASE;
before(async () => { await new Promise((r) => server.listen(0, r)); BASE = `http://127.0.0.1:${server.address().port}`; });
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); fs.rmSync(apkDir, { recursive: true, force: true }); });

const writeLatest = (o) => fs.writeFileSync(path.join(apkDir, "latest.json"), typeof o === "string" ? o : JSON.stringify(o));
const clear = () => { for (const f of fs.readdirSync(apkDir)) fs.rmSync(path.join(apkDir, f), { force: true }); };

test("absent latest.json -> 404 on both routes", async () => {
  clear();
  assert.equal((await fetch(`${BASE}/api/app/android`)).status, 404);
  assert.equal((await fetch(`${BASE}/api/app/android/download`)).status, 404);
});

test("present -> JSON (public) and APK bytes with headers", async () => {
  clear();
  const bytes = Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3, 250, 251]);
  fs.writeFileSync(path.join(apkDir, "crocoai-1.2.3.apk"), bytes);
  writeLatest({ version_code: 7, version_name: "1.2.3", notes: "Fix" });
  const r = await fetch(`${BASE}/api/app/android`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { version_code: 7, version_name: "1.2.3", notes: "Fix", url: "/api/app/android/download" });
  const d = await fetch(`${BASE}/api/app/android/download`);
  assert.equal(d.status, 200);
  assert.equal(d.headers.get("content-type"), "application/vnd.android.package-archive");
  assert.match(d.headers.get("content-disposition"), /^attachment/);
  assert.ok(Buffer.from(await d.arrayBuffer()).equals(bytes));
});

test("latest.json present but APK file missing -> download 404", async () => {
  clear();
  writeLatest({ version_code: 8, version_name: "1.2.4", notes: "" });
  assert.equal((await fetch(`${BASE}/api/app/android`)).status, 200);
  assert.equal((await fetch(`${BASE}/api/app/android/download`)).status, 404);
});

test("path traversal / bad version_name or json -> 404, nothing outside the dir is served", async () => {
  clear();
  fs.writeFileSync(path.join(apkDir, "..", "secret.apk"), "SECRET");
  for (const bad of [
    { version_code: 1, version_name: "../secret", notes: "" },
    { version_code: 1, version_name: "1.0.0/../../x", notes: "" },
    { version_code: 1, version_name: "1.0", notes: "" },
    { version_code: "1", version_name: "1.0.0", notes: "" },
    "{not json",
  ]) {
    writeLatest(bad);
    assert.equal((await fetch(`${BASE}/api/app/android`)).status, 404, JSON.stringify(bad));
    assert.equal((await fetch(`${BASE}/api/app/android/download`)).status, 404, JSON.stringify(bad));
  }
  fs.rmSync(path.join(apkDir, "..", "secret.apk"), { force: true });
});
