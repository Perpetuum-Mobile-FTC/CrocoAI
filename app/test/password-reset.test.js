// „Am uitat parola”: WhatsApp code → new password; generic answer for unknown accounts; limits; old sessions end.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { initEnv, makeMembers } = require("./_assign-env");
const env = initEnv("pw_reset");
const { server } = require("../server");
const db = require("../src/db");

let BASE, M, ipN = 0;
const nextIp = () => { ipN++; return `10.88.${Math.floor(ipN / 250)}.${ipN % 250}`; };
const post = (url, body, ip, cookie) => fetch(`${BASE}/api/auth${url}`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Forwarded-For": ip || nextIp(), ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify(body),
});
const codeFor = (phone) => {
  const msg = [...env.waSent].reverse().find((m) => m.to === phone);
  return msg && (msg.text.match(/\b(\d{6})\b/) || [])[1];
};
const cookieOf = (res) => (res.headers.get("set-cookie") || "").split(";")[0];

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [{ key: "a", role: "member" }, { key: "b", role: "member" }, { key: "c", role: "member" }, { key: "old", role: "member", status: "retras" }]);
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

test("forgot → WhatsApp code → new password logs in, clears must_change and ends old sessions", async () => {
  db.prepare("UPDATE members SET must_change_password = 1 WHERE id = ?").run(M.a.id);
  const login = await post("/login", { phone: M.a.phone, password: "test1234" });
  const oldCookie = cookieOf(login);
  const r1 = await post("/forgot-password", { identifier: M.a.phone });
  assert.equal(r1.status, 200, await r1.clone().text());
  const { reset_id } = await r1.json();
  const code = codeFor(M.a.phone);
  assert.ok(code, "code sent on WhatsApp");
  assert.match(env.waSent.at(-1).text, /resetarea parolei/);
  const r2 = await post("/reset-password", { reset_id, code, new_password: "parolaNoua1" });
  assert.equal(r2.status, 200, await r2.clone().text());
  assert.ok(cookieOf(r2), "logged in after reset");
  const m = db.prepare("SELECT * FROM members WHERE id = ?").get(M.a.id);
  assert.equal(m.must_change_password, 0);
  assert.equal((await post("/login", { phone: M.a.phone, password: "parolaNoua1" })).status, 200);
  assert.equal((await post("/login", { phone: M.a.phone, password: "test1234" })).status, 401);
  const me = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: oldCookie } });
  assert.equal(me.status, 401, "old session ended");
  // The code is single-use.
  assert.equal((await post("/reset-password", { reset_id, code, new_password: "altaParola2" })).status, 400);
});

test("unknown or inactive account: same answer, no message sent, reset_id never verifies", async () => {
  const before = env.waSent.length;
  for (const identifier of ["40799999999", "nimeni", M.old.phone]) {
    const r = await post("/forgot-password", { identifier });
    assert.equal(r.status, 200);
    const data = await r.json();
    assert.ok(data.reset_id);
    assert.equal((await post("/reset-password", { reset_id: data.reset_id, code: "123456", new_password: "parolaNoua1" })).status, 400);
  }
  assert.equal(env.waSent.length, before);
});

test("works with the username too; wrong code counts attempts; bad password costs no attempt", async () => {
  const r1 = await post("/forgot-password", { identifier: M.b.username });
  const { reset_id } = await r1.json();
  const code = codeFor(M.b.phone);
  const wrong = code === "000000" ? "111111" : "000000";
  const bad = await post("/reset-password", { reset_id, code: wrong, new_password: "parolaNoua1" });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /Mai ai 4 încercări/);
  const short = await post("/reset-password", { reset_id, code, new_password: "scurt" });
  assert.equal(short.status, 400);
  assert.equal(db.prepare("SELECT attempts FROM password_resets WHERE id = ?").get(reset_id).attempts, 1);
  assert.equal((await post("/reset-password", { reset_id, code, new_password: "parolaNoua1" })).status, 200);
});

test("per-phone code limit (shared with registration) applies", async () => {
  let last;
  for (let i = 0; i < 4; i++) last = await post("/forgot-password", { identifier: M.c.phone });
  assert.equal(last.status, 429);
});

test("expired code is refused", async () => {
  const r1 = await post("/forgot-password", { identifier: M.b.phone });
  const { reset_id } = await r1.json();
  db.prepare("UPDATE password_resets SET code_expires_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), reset_id);
  assert.equal((await post("/reset-password", { reset_id, code: codeFor(M.b.phone), new_password: "parolaNoua1" })).status, 400);
});
