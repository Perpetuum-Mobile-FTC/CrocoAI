const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { initEnv, makeMembers } = require("./_assign-env");
const env = initEnv("wa_burst");
process.env.OWNER_PHONE = "40700000000";
const { server } = require("../server");
const db = require("../src/db");
const agent = require("../src/ai/agent");
const gateway = require("../src/services/wa-gateway");
const waContext = require("../src/services/wa-context");
const delivery = require("../src/services/delivery");

let base, M, turns, acks, sends, n = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body) => (await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", "x-wa-secret": "test-wa-secret" }, body: JSON.stringify(body) })).json();
const write = (m, text, extra = {}) => post("/wa/incoming", { msgId: `m${++n}`, from: m.phone, pushName: "X", text, isGroup: false, ...extra });

before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [{ key: "a", role: "member" }, { key: "b", role: "member" }]);
  db.prepare("INSERT INTO wa_groups (group_id, name, tracked) VALUES ('g1@g.us', 'G', 1)").run();
});
after(() => { delete process.env.WA_BURST_MS; server.close(); db.close(); env.cleanup(); });

function mock(t, { slow = 0 } = {}) {
  turns = []; acks = []; sends = [];
  process.env.WA_BURST_MS = "60";
  t.mock.method(agent, "runAgent", async (a) => { turns.push(a); if (slow) await sleep(slow); return { reply: `R${turns.length}` }; });
  t.mock.method(gateway, "ack", async (id, on) => { acks.push([id, on]); });
  t.mock.method(gateway, "sendWhatsApp", async (to, text, o) => { sends.push([to, text, o && o.quotedMsgId]); return true; });
}

test("messages written one after another get one answer, and each reaction is removed", async (t) => {
  mock(t);
  for (const x of ["Croco", "Fii atent", "Ce ai trimis?"]) await write(M.a, x);
  await sleep(200);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].text, "Croco\nFii atent\nCe ai trimis?");
  assert.ok(!turns[0].history.some((h) => h.body === "Croco"));
  assert.equal(sends.length, 1);
  assert.equal(acks.filter((x) => x[1]).length, 3);
  assert.equal(acks.filter((x) => !x[1]).length, 3);
});

test("what comes while the answer is written waits, and sees that answer", async (t) => {
  mock(t, { slow: 150 });
  await write(M.a, "prima");
  await sleep(100);
  await write(M.a, "a doua");
  await sleep(500);
  assert.deepEqual(turns.map((x) => x.text), ["prima", "a doua"]);
  assert.equal(turns[1].history.at(-1).body, "R1");
});

test("group: the rest of the burst needs no tag, others' messages are not taken in, the answer quotes", async (t) => {
  mock(t);
  const g = { isGroup: true, groupId: "g1@g.us", groupName: "G" };
  await write(M.a, "lucid", g);
  await write(M.b, "eu merg acasă", g);
  await write(M.a, "când e ședința?", g);
  await sleep(200);
  assert.deepEqual(turns.map((x) => x.text), ["lucid\ncând e ședința?"]);
  assert.equal(sends[0][2], `m${n}`);
  await write(M.a, "mersi", g);
  await sleep(120);
  assert.equal(turns.length, 1);
});

test("the AI knows what else the person got from the number; codes and the owner's chat are never kept", async (t) => {
  mock(t);
  assert.deepEqual(await post("/wa/sent", { to: M.b.phone, text: "Uite ghidul", filename: "Ghid.pdf" }), { noted: true });
  assert.deepEqual(await post("/wa/sent", { to: "40799999999", text: "cineva din afara echipei" }), { noted: false });
  assert.equal(waContext.note("40700000000", "personal"), false);
  await delivery.deliver(M.b.id, { type: "reminder", title: "T", body: "B", whatsappText: "Reminder: afișe", waVia: "direct" }, { sendWhatsApp: async () => true });
  await delivery.deliver(M.b.id, { type: "ai_crisis", title: "T", body: "B", whatsappText: "semnal", waVia: "direct" }, { sendWhatsApp: async () => true });
  await write(M.b, "ce ai trimis?");
  await sleep(150);
  const bodies = turns[0].history.map((h) => h.body).join("\n");
  assert.match(bodies, /\[fișier: Ghid\.pdf\] Uite ghidul/);
  assert.match(bodies, /Reminder: afișe/);
  assert.doesNotMatch(bodies, /semnal/);
  db.prepare("UPDATE wa_sent_context SET created_at = '2020-01-01T00:00:00.000Z'").run();
  assert.equal(waContext.recent(M.b.phone, 5).length, 0);
});
