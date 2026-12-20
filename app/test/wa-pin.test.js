const test = require("node:test");
const assert = require("node:assert/strict");
const gateway = require("../src/services/wa-gateway");
const pin = require("../src/services/wa-pin");

test("pin requests are recognised, with period and „mesajul cu …”", () => {
  for (const t of ["lucid dă pin la mesaj", "Lucid, da pin", "lucid poți să dai pin la mesajul ăsta?", "lucid pune pin la mesaj te rog", "dă-i pin lucid",
    "lucid fixează mesajul", "lucid pinuiește asta", "@40700000000 dă pin", "Lucid pin", "lucid vreau să dea pin la mesaj"]) {
    assert.deepEqual(pin.parse(t), { unpin: false, days: null, query: "" }, t);
  }
  assert.equal(pin.parse("lucid dă pin la mesaj pentru o zi").days, 1);
  assert.equal(pin.parse("lucid dă pin pentru 30 de zile").days, 30);
  assert.equal(pin.parse("lucid dă pin la mesaj pentru o săptămână").days, 7);
  for (const t of ["lucid dă pin forever", "lucid dă pin la mesaj permanent", "lucid dă pin pentru totdeauna la mesaj", "lucid pune pin la mesaj pe veci"]) assert.equal(pin.parse(t)?.days, 0, t);
  assert.deepEqual(pin.parse("lucid dă pin la mesajul cu ghidul permanent"), { unpin: false, days: 0, query: "ghidul" });
  assert.equal(pin.parse("lucid, dă pin la mesajul cu ghidul de marketing te rog").query, "ghidul de marketing");
  for (const t of ["lucid scoate pinul", "lucid scoate pin-ul de la mesaj", "lucid unpin", "scoate pinul de la mesajul cu varianta 2"]) assert.equal(pin.parse(t)?.unpin, true, t);
});

test("robot pins and complaints are not pin requests", () => {
  for (const t of ["lucid ce pin folosim la servo?", "lucid pe ce pin pun encoderul", "lucid pune pinul 3 pe servo", "da, pin 5 e bun", "lucid tot nu dă pin la mesaj",
    "lucid când e ședința?", "scoate pinul 2 din conector", "", null]) assert.equal(pin.parse(t), null, String(t));
});

test("target: the quoted message, else search/previous; every outcome is told as it was", async (t) => {
  const calls = [];
  let answer = { ok: true, status: 200, body: "Ședință\nvineri" };
  t.mock.method(gateway, "pinMessage", async (p) => { calls.push(p); return answer; });
  const run = (text, quotedMsgId) => pin.run({ chatId: "1@g.us", from: "407", request: pin.parse(text), msgId: "M2", quotedMsgId });
  assert.equal(await run("lucid dă pin pentru 7 zile", "M1"), "Am fixat pentru 7 zile: „Ședință vineri”");
  assert.equal(await run("lucid dă pin permanent"), "Am fixat permanent: „Ședință vineri”");
  assert.equal(await run("lucid scoate pinul", "M1"), "Am scos pinul: „Ședință vineri”");
  assert.deepEqual(calls, [{ to: "1@g.us", msgId: "M1", days: 7 }, { to: "1@g.us", query: "", beforeId: "M2", days: 0 }, { to: "1@g.us", msgId: "M1", unpin: true }]);
  for (const [status, re] of [[404, /Nu am găsit/], [409, /admin/], [422, /30 de zile/], [0, /Nu am reușit/]]) {
    answer = { ok: false, status };
    assert.match(await run("lucid dă pin o zi la mesaj pentru o zi"), re);
  }
});

test("without a period it asks, and only the same person's period in the same chat answers, within 10 minutes", async (t) => {
  const calls = [];
  t.mock.method(gateway, "pinMessage", async (p) => { calls.push(p); return { ok: true, status: 200, body: "x" }; });
  const ask = (now) => pin.run({ chatId: "1@g.us", from: "407", request: pin.parse("lucid dă pin"), msgId: "M2", quotedMsgId: "M1" }, now);
  assert.equal(await ask(0), pin.ASK_DAYS);
  assert.equal(calls.length, 0);
  assert.equal(pin.takeAnswer("1@g.us", "408", "permanent", 1000), null);
  assert.equal(pin.takeAnswer("2@g.us", "407", "permanent", 1000), null);
  assert.equal(pin.takeAnswer("1@g.us", "407", "ok stai", 1000), null);
  await pin.run(pin.takeAnswer("1@g.us", "407", "permanent", 1000));
  assert.deepEqual(calls, [{ to: "1@g.us", msgId: "M1", days: 0 }]);
  assert.equal(pin.takeAnswer("1@g.us", "407", "o zi", 1000), null); // answered once
  await ask(0);
  assert.equal(pin.takeAnswer("1@g.us", "407", "o zi", 11 * 60 * 1000), null);
});
