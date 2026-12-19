// Caiet via AI (docs/design-caiet-outreach.md §2): "jurnal: …" -> propune_intrare_caiet drafts (validated like the
// route) -> pending "DA" -> saved by the same service; cancel; WhatsApp photo attached on DA; cauta_caiet == route.
// The model is mocked: runAgent calls the tool like the model would (the SDK never runs in tests).
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("caiet_ai");
const JURNAL_DIR = path.join(__dirname, "._caiet_ai_jurnal");
process.env.JURNAL_DIR = JURNAL_DIR;
fs.rmSync(JURNAL_DIR, { recursive: true, force: true });

const agent = require("../src/ai/agent");
const { buildToolList, WRITE_TOOLS } = require("../src/ai/tools");
const DRAFT = { subsistem: "intake", tip: "test", titlu: "Test intake", metoda_test: "10 lansări", rezultat_test: "9 din 10 bile", valoare: 90, unitate: "%", premii: ["think"] };
let draftArgs = DRAFT;
agent.runAgent = async ({ actor, channel, chatId }) => {
  const tools = await buildToolList({ actor, channel, chatId });
  const out = await tools.find((t) => t.name === "propune_intrare_caiet").handler(draftArgs, {});
  return { reply: out.content[0].text };
};

const { server } = require("../server");
const db = require("../src/db");
const pending = require("../src/ai/pending");
const conversation = require("../src/services/conversation");

let BASE, M, PNG, cookie;
before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [{ key: "m", role: "member", department: "tehnic" }, { key: "paused", role: "member", status: "pauza" }]);
  cookie = await login(BASE, M.m.phone);
  PNG = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#123" } }).png().toBuffer();
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  env.cleanup();
  fs.rmSync(JURNAL_DIR, { recursive: true, force: true });
});

const entries = () => db.prepare("SELECT * FROM notebook_entries ORDER BY id").all();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function web(text) {
  const res = await fetch(`${BASE}/api/ai/web-chat`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ message: text }) });
  return res.json();
}
const waPost = (p, body) => fetch(`${BASE}${p}`, { method: "POST", headers: { "Content-Type": "application/json", "x-wa-secret": "test-wa-secret" }, body: JSON.stringify(body) });

test("web chat: „jurnal: …” -> draft + DA prompt; DA saves it through notebook.create (source chat); nothing saved before", async () => {
  const before = entries().length;
  const r = await web("jurnal: am testat intake-ul, 9 din 10 bile");
  assert.match(r.reply, /Ciornă pentru caiet/);
  assert.match(r.reply, /Rezultatul: 9 din 10 bile \(90 %\)/);
  assert.match(r.reply, /Răspunde DA/);
  assert.match(r.pending_confirmation.summary, /Salvează în caiet: „Test intake”/);
  assert.equal(entries().length, before, "a draft is not an entry");
  const ok = await web("DA");
  assert.match(ok.reply, /Am salvat în caiet: „Test intake” \(#\d+\)/);
  assert.equal(ok.pending_confirmation, null);
  const saved = entries().at(-1);
  assert.equal(saved.source, "chat");
  assert.equal(saved.test_value, 90);
  assert.equal(saved.created_by, M.m.id);
  assert.deepEqual(db.prepare("SELECT member_id FROM notebook_authors WHERE entry_id = ?").all(saved.id).map((x) => x.member_id), [M.m.id]);
});

test("anything but DA cancels the draft", async () => {
  const before = entries().length;
  await web("jurnal: încă un test");
  assert.equal((await web("nu, stai")).reply, "Am anulat intrarea în caiet (nu ai confirmat cu DA).");
  assert.equal(entries().length, before);
});

test("an invalid draft is refused with the route's message and leaves no pending action", async () => {
  const tools = await buildToolList({ actor: M.m, channel: "web", chatId: "web:invalid" });
  const out = await tools.find((t) => t.name === "propune_intrare_caiet").handler({ subsistem: "intake", tip: "test", titlu: "Fără rezultat", metoda_test: "x" }, {});
  assert.equal(out.isError, true);
  const route = await fetch(`${BASE}/api/caiet`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ subsystem: "intake", type: "test", title: "Fără rezultat", test_method: "x" }) }).then((x) => x.json());
  assert.equal(out.content[0].text, route.error);
  assert.equal(pending.findActive(M.m.id, "web:invalid"), null);
  const paused = await buildToolList({ actor: M.paused, channel: "web", chatId: "web:p" });
  assert.match((await paused.find((t) => t.name === "propune_intrare_caiet").handler(DRAFT, {})).content[0].text, /membrii activi/);
});

test("WhatsApp: „croco jurnal” + photo asks for the media, the photo waits unattached, DA attaches it (source whatsapp)", async () => {
  const res = await waPost("/wa/incoming", { msgId: "cj-1", from: M.m.phone, pushName: "M", text: "croco jurnal: am testat intake-ul", hasMedia: true, mediaType: "image" });
  assert.equal((await res.json()).want_media, true);
  // (another member: a second message from the same one would cancel the pending draft, like any non-DA reply)
  const plain = await waPost("/wa/incoming", { msgId: "cj-2", from: M.paused.phone, pushName: "P", text: "uite o poză", hasMedia: true, mediaType: "image" });
  assert.equal((await plain.json()).want_media, undefined, "only notebook messages ask for private media");
  const media = await waPost("/wa/media", { msgId: "cj-1", from: M.m.phone, mediaType: "image", mimetype: "image/png", filename: "intake.png", data: PNG.toString("base64") });
  assert.equal((await media.json()).stored, true);
  for (let i = 0; i < 50 && !pending.findActive(M.m.id, M.m.phone); i++) await wait(10);
  assert.ok(pending.findActive(M.m.id, M.m.phone), "the draft is pending in the WhatsApp chat");
  const { reply } = await conversation.answer({ actor: M.m, channel: "wa", chatId: M.m.phone, text: "DA" });
  assert.match(reply, /cu o poză/);
  const saved = entries().at(-1);
  assert.equal(saved.source, "whatsapp");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM notebook_files WHERE entry_id = ?").get(saved.id).c, 1);
});

test("tools: propune_intrare_caiet is a write tool, both are private (not in WhatsApp groups)", async () => {
  assert.ok(WRITE_TOOLS.has("propune_intrare_caiet"));
  const group = (await buildToolList({ actor: M.m, channel: "wa", chatId: "g", isGroup: true })).map((t) => t.name);
  assert.ok(!group.includes("propune_intrare_caiet") && !group.includes("cauta_caiet"));
});

test("cauta_caiet == GET /api/caiet (filters + text) and sees the saved entries", async () => {
  const tools = await buildToolList({ actor: M.m, channel: "web", chatId: "web:x" });
  const cauta = tools.find((t) => t.name === "cauta_caiet");
  const { formatEntries } = require("../src/ai/tools-caiet");
  for (const [args, qs] of [[{ subsistem: "intake" }, "subsystem=intake"], [{ text: "bile" }, "q=bile"], [{ premiu: "reach" }, "award=reach"]]) {
    const route = await fetch(`${BASE}/api/caiet?${qs}`, { headers: { Cookie: cookie } }).then((x) => x.json());
    assert.equal((await cauta.handler(args, {})).content[0].text, formatEntries(route.entries));
  }
  assert.match((await cauta.handler({ subsistem: "intake" }, {})).content[0].text, /Test intake: 9 din 10 bile/);
});
