// Inventar (docs/design-inventar.md): domain calc, seed sanity, policy by department, stock log, shopping flow,
// Acasă card, AI tool parity (stoc_inventar, de_cumparat), photo drafts (web + WhatsApp „DA”), Claude-only vision.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const sharp = require("sharp");
const { initEnv, makeMembers, login } = require("./_assign-env");
const env = initEnv("inventory");
const { server } = require("../server");
const db = require("../src/db");
const { can } = require("../src/domain/policy");
const inv = require("../src/domain/inventory");
const inventory = require("../src/services/inventory");
const photos = require("../src/services/inventory-photo");
const complete = require("../src/ai/complete");
const providers = require("../src/ai/providers");
const agent = require("../src/ai/agent");
const migration = require("../src/db/migrations/038_inventory");
const { buildToolList } = require("../src/ai/tools");
const { formatStock, formatShopping } = require("../src/ai/tools-inventory");
const { clearAiProviderEnv } = require("./_ai-env");

let M, BASE, PNG;
const cookies = {};
async function api(who, method, url, body) {
  const headers = { Cookie: cookies[who] };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const r = await fetch(`${BASE}${url}`, { method, headers, body: payload });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, body: ct.includes("json") ? await r.json() : null };
}
const fresh = (k) => db.prepare("SELECT * FROM members WHERE id = ?").get(M[k].id);
const item = (key) => db.prepare("SELECT * FROM inventory_items WHERE key = ?").get(key);
const line = (s, key) => s.lines.find((l) => l.item && l.item.key === key);
const tools = async (k) => Object.fromEntries((await buildToolList({ actor: fresh(k), channel: "web", chatId: `web:${M[k].id}` })).map((t) => [t.name, t]));
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 20)); } };
const visionReply = (obj) => async () => ({ text: JSON.stringify(obj), model: "mock-vision" });

before(async () => {
  await new Promise((r) => server.listen(0, r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  M = makeMembers(db, [
    { key: "tl", role: "team_leader" }, { key: "hn", role: "head_nontech" }, { key: "mentor", role: "mentor" },
    { key: "tech", role: "member", department: "tehnic" }, { key: "both", role: "volunteer", department: "ambele" },
    { key: "nontech", role: "member", department: "non-tehnic" }, { key: "paused", role: "member", department: "tehnic", status: "pauza" },
  ]);
  for (const k of ["tl", "tech", "nontech", "paused", "mentor"]) cookies[k] = await login(BASE, M[k].phone);
  PNG = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#888" } }).png().toBuffer();
  agent.callModel = async () => { throw new Error("the agent must not run in inventory tests"); };
});
after(async () => { await new Promise((r) => server.close(r)); db.close(); env.cleanup(); });

// ─── domain ───────────────────────────────────────────────────────────────────────────────────
test("domain: packs, shopping lines, totals", () => {
  assert.equal(inv.packsFor(23, 2), 12);
  assert.equal(inv.packsFor(0, 4), 0);
  assert.equal(inv.packsFor(5, null), 5);
  const it = (id, extra) => ({ id, source: "cumparat", pack_size: 4, price: 5.09, currency: "USD", ...extra });
  const { lines, to_verify } = inv.shoppingLines([
    { id: 1, item: it(1), quantity: 20 },
    { id: 2, item: it(2), quantity: 10 }, // covered by stock + order
    { id: 3, item: it(3, { source: "printat" }), quantity: 5 }, // never bought
    { id: 4, item: it(4, { price: null, pack_size: 1 }), quantity: 2, needs_check: 1, check_note: "?" },
  ], { 1: 3, 2: 6 }, { 2: 4 });
  assert.deepEqual(lines.map((l) => [l.item_id, l.missing, l.packs, l.cost]), [[1, 17, 5, 25.45]]);
  assert.deepEqual(to_verify.map((l) => [l.item_id, l.check_note]), [[4, "?"]]);
  assert.deepEqual(inv.totalsOf([{ cost: 1.1, currency: "USD" }, { cost: 2.2, currency: "USD" }, { cost: null }, { cost: 3, currency: "RON" }]),
    { totals: { USD: 3.3, RON: 3 }, unpriced: 1 });
});

// ─── seed ─────────────────────────────────────────────────────────────────────────────────────
test("seed: the computed shopping list on a fresh DB matches the expected robot v6.1 order (731.06 USD)", () => {
  const s = inventory.shopping(fresh("tl"), {});
  assert.equal(s.robot, "v6.1");
  const expected = {
    "gb-mecanum-104": 1, "gb-odometrie-swingarm": 2, "gb-rulment-8rex": 12, "gb-hyper-hub": 7, "am-volant-4": 2, "gb-floodgate": 1,
    "gb-ax-rex-432": 2, "gb-distantier-44": 5, "gb-distantier-60": 4, "gb-distantier-06": 4, "gb-fulie-gt2-20": 3, "gb-pinion-08-40": 1,
    "curea-rotunda-canal": 2, "curea-gt2-lift-curba": 1, "curea-gt2-intake": 1, "curea-gt2-intake-motor": 1, "curea-gt2-lift-motor": 1,
  };
  const computed = s.lines.filter((l) => l.kind === "calculat");
  assert.deepEqual(Object.fromEntries(computed.map((l) => [l.item.key, l.packs])), expected);
  assert.equal(line(s, "gb-odometrie-swingarm").item.sku, "3110-0001-0001");
  assert.deepEqual(s.totals, { USD: 731.06 });
  assert.deepEqual(s.to_verify.map((l) => l.item.key).sort(), ["rev-control-hub", "rev-expansion-hub"]);
  const manual = s.lines.filter((l) => l.kind === "comanda").map((l) => l.description);
  assert.equal(manual.length, 10);
  for (const w of ["UHMW", "PETG", "TPU 95A", "PLA-CF", "roșu", "6061", "M4", "M3", "am-5851", "am-5852"]) assert.ok(manual.some((d) => d.includes(w)), w);
  assert.equal(s.count, 27);
  // nothing fabricated is ever on the list; cut shafts are fabricated from stock
  assert.equal(item("gb-ax-rex-104").source, "din_stoc");
  assert.ok(!db.prepare("SELECT 1 FROM inventory_items WHERE key = 'bila-polen'").get());
  const stock = db.prepare("SELECT DISTINCT condition FROM inventory_stock").all().map((r) => r.condition);
  assert.deepEqual(stock, ["neverificat"]);
});

test("seed: re-import is idempotent and keeps the team's changes", () => {
  const gecko = item("gb-gecko-48");
  const entry = db.prepare("SELECT * FROM inventory_stock WHERE item_id = ?").get(gecko.id);
  inventory.updateStock(fresh("tl"), entry.id, { quantity: 5, reason: "numărat" });
  const before = db.prepare("SELECT COUNT(*) n FROM inventory_stock").get().n;
  const counts = db.transaction(() => migration.applySeed(db, migration.loadSeed()))();
  assert.deepEqual(counts, { items: 0, bom: 0, stock: 0, orders: 0 });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM inventory_stock").get().n, before);
  assert.equal(db.prepare("SELECT quantity FROM inventory_stock WHERE id = ?").get(entry.id).quantity, 5);
});

// ─── policy ───────────────────────────────────────────────────────────────────────────────────
test("policy: view = active accounts; edit/order = leadership + tehnic/ambele members", () => {
  for (const k of ["tl", "hn", "mentor", "tech", "both", "nontech"]) assert.equal(can(fresh(k), "inventory.view"), true, k);
  assert.equal(can(fresh("paused"), "inventory.view"), false);
  for (const a of ["inventory.edit", "inventory.order", "inventory.draft"]) {
    for (const k of ["tl", "hn", "tech", "both"]) assert.equal(can(fresh(k), a), true, `${a} ${k}`);
    for (const k of ["nontech", "mentor", "paused"]) assert.equal(can(fresh(k), a), false, `${a} ${k}`);
  }
  assert.equal(can(fresh("tech"), "inventory.draft", { created_by: M.tech.id }), true);
  assert.equal(can(fresh("tech"), "inventory.draft", { created_by: M.both.id }), false);
  assert.equal(can(fresh("hn"), "inventory.draft", { created_by: M.both.id }), true);
});

// ─── catalog + stock ──────────────────────────────────────────────────────────────────────────
test("routes: catalog and stock rights, every quantity change logged", async () => {
  assert.equal((await api("nontech", "GET", "/api/inventory?q=hyper")).status, 200);
  assert.equal((await api("nontech", "POST", "/api/inventory/items", { name: "X" })).status, 403);
  assert.equal((await api("paused", "GET", "/api/inventory")).status, 403);
  const bad = await api("tech", "POST", "/api/inventory/items", { name: "Șurub", category: "nope" });
  assert.equal(bad.status, 400);
  const created = await api("tech", "POST", "/api/inventory/items", { name: "Șurub M4x10", sku: "M4-10", category: "consumabile", pack_size: 100, price: "3.5" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.item.id;
  const add = await api("tech", "POST", `/api/inventory/items/${id}/stock`, { quantity: 40, location: "cutia 3", condition: "ok", reason: "găsite" });
  assert.equal(add.status, 201);
  const sid = add.body.stock.id;
  assert.equal((await api("tech", "PUT", `/api/inventory/stock/${sid}`, { quantity: 35, reason: "folosite 5" })).status, 200);
  assert.equal((await api("tech", "PUT", `/api/inventory/stock/${sid}`, { quantity: -1 })).status, 400);
  assert.equal((await api("tech", "DELETE", `/api/inventory/stock/${sid}`, { reason: "mutat" })).status, 200);
  const log = (await api("nontech", "GET", `/api/inventory/items/${id}/log`)).body.log;
  assert.deepEqual(log.map((l) => [l.delta, l.reason, l.actor_name]).reverse(),
    [[40, "găsite", "Test tech"], [-5, "folosite 5", "Test tech"], [-35, "mutat", "Test tech"]]);
  const list = (await api("tech", "GET", "/api/inventory?q=surub m4")).body; // no diacritics needed
  assert.deepEqual(list.items.map((i) => i.id), [id]);
  assert.equal(list.can_edit, true);
  assert.equal((await api("tech", "DELETE", `/api/inventory/items/${id}`)).status, 200);
  assert.equal((await api("tech", "DELETE", `/api/inventory/items/${item("gb-gecko-48").id}`)).status, 409); // has stock
});

// ─── BOM + shopping ───────────────────────────────────────────────────────────────────────────
test("shopping: comandat removes the line, primit adds pack × size pieces (logged), defect stock does not count", async () => {
  const hub = item("gb-hyper-hub");
  let s = (await api("tech", "GET", "/api/inventory/shopping")).body;
  assert.equal(line(s, "gb-hyper-hub").packs, 7);
  assert.equal((await api("nontech", "POST", "/api/inventory/orders", { item_id: hub.id, quantity: 7, status: "comandat" })).status, 403);
  const o = await api("tech", "POST", "/api/inventory/orders", { robot: "v6.1", item_id: hub.id, quantity: 7, status: "comandat" });
  assert.equal(o.status, 201, JSON.stringify(o.body));
  assert.equal(o.body.order.cost, 55.93);
  s = (await api("tech", "GET", "/api/inventory/shopping")).body;
  assert.equal(line(s, "gb-hyper-hub"), undefined);
  assert.deepEqual(s.ordered.map((x) => x.id), [o.body.order.id]);
  assert.deepEqual(s.ordered_totals, { USD: 55.93 });
  assert.equal((await api("tech", "PUT", `/api/inventory/orders/${o.body.order.id}`, { status: "primit", location: "raft 2" })).status, 200);
  const st = inventory.getItem(fresh("tl"), hub.id);
  assert.equal(st.usable, 8);
  assert.ok(st.stock.some((e) => e.quantity === 7 && e.location === "raft 2" && e.condition === "ok"));
  assert.equal(inventory.itemLog(fresh("tl"), hub.id)[0].source, "primit");
  assert.equal((await api("tech", "PUT", `/api/inventory/orders/${o.body.order.id}`, { status: "comandat" })).status, 409);

  // bearings: 2-pack -> rounding up; a defect entry does not reduce the need
  const bearing = item("gb-rulment-8rex");
  inventory.addStock(fresh("tl"), bearing.id, { quantity: 10, condition: "defect" });
  inventory.addStock(fresh("tl"), bearing.id, { quantity: 4, condition: "ok" });
  s = inventory.shopping(fresh("tl"), {});
  assert.equal(line(s, "gb-rulment-8rex").missing, 19);
  assert.equal(line(s, "gb-rulment-8rex").packs, 10);
});

test("BOM: quantity, fabrication status, „de verificat” and a second robot version", async () => {
  const b = inventory.bom(fresh("tech"), {});
  assert.equal(b.robot, "v6.1");
  const plate = b.fabricated.find((x) => x.item.key === "cnc-shooter-placa");
  assert.equal(plate.quantity, 4);
  assert.equal(plate.fab_status, "de_fabricat");
  assert.equal((await api("nontech", "PUT", `/api/inventory/bom/${plate.id}`, { fab_status: "fabricat" })).status, 403);
  assert.equal((await api("tech", "PUT", `/api/inventory/bom/${plate.id}`, { fab_status: "fabricat" })).body.line.fab_status, "fabricat");
  const hubLine = b.bought.find((x) => x.item.key === "rev-control-hub");
  assert.equal(hubLine.needs_check, true);
  assert.equal((await api("tech", "PUT", `/api/inventory/bom/${hubLine.id}`, { fab_status: "fabricat" })).status, 400);
  await api("tech", "PUT", `/api/inventory/bom/${hubLine.id}`, { needs_check: false });
  const s = inventory.shopping(fresh("tl"), {});
  assert.equal(line(s, "rev-control-hub").cost, 375);
  assert.deepEqual(s.to_verify.map((l) => l.item.key), ["rev-expansion-hub"]);
  await api("tech", "PUT", `/api/inventory/bom/${hubLine.id}`, { needs_check: true });

  const added = await api("tech", "POST", "/api/inventory/bom", { robot: "v7", item_id: item("gb-floodgate").id, quantity: 2 });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const v7 = (await api("nontech", "GET", "/api/inventory/shopping?robot=v7")).body;
  assert.deepEqual(v7.robots, ["v6.1", "v7"]);
  assert.deepEqual(v7.lines.filter((l) => l.kind === "calculat").map((l) => [l.item.key, l.packs]), [["gb-floodgate", 2]]);
  assert.equal((await api("tech", "POST", "/api/inventory/bom", { robot: "<script>", item_id: 1, quantity: 1 })).status, 400);
});

test("manual lines: create, edit, statuses; primit without a part only closes the line", async () => {
  const r = await api("tech", "POST", "/api/inventory/orders", { description: "Bandă dublu adezivă", quantity: 2, unit: "role", price: 12.5, currency: "RON" });
  assert.equal(r.status, 201);
  const id = r.body.order.id;
  assert.equal(r.body.order.status, "de_comandat");
  let s = inventory.shopping(fresh("tl"), {});
  assert.equal(s.totals.RON, 25);
  assert.equal((await api("tech", "PUT", `/api/inventory/orders/${id}`, { status: "nope" })).status, 400);
  assert.equal((await api("tech", "PUT", `/api/inventory/orders/${id}`, { status: "comandat" })).status, 200);
  assert.equal((await api("tech", "PUT", `/api/inventory/orders/${id}`, { status: "primit" })).body.order.status, "primit");
  s = inventory.shopping(fresh("tl"), {});
  assert.ok(s.received.some((o) => o.id === id));
  assert.equal(s.totals.RON, undefined);
  assert.equal((await api("tech", "DELETE", `/api/inventory/orders/${id}`)).status, 409);
});

// ─── Acasă + AI tools ─────────────────────────────────────────────────────────────────────────
test("Acasă: „De cumpărat” card for active accounts", async () => {
  const h = (await api("nontech", "GET", "/api/home")).body.inventory;
  const s = inventory.shopping(fresh("tl"), {});
  assert.equal(h.count, s.count);
  assert.deepEqual(h.totals, s.totals);
  assert.equal(h.top.length, 5);
  assert.equal(h.top[0].name, s.lines[0].item.name);
  assert.equal(h.to_verify, 2);
  assert.equal(h.link, "/inventar?tab=de-cumparat");
  assert.equal(require("../src/services/home").summary(fresh("paused")).inventory, null);
});

test("AI tools stoc_inventar / de_cumparat == GET /api/inventory / GET /api/inventory/shopping (parity)", async () => {
  const t = await tools("nontech");
  const route = (await api("nontech", "GET", "/api/inventory?q=gecko&category=roti")).body;
  assert.equal((await t.stoc_inventar.handler({ cautare: "gecko", categorie: "roti" }, {})).content[0].text, formatStock(route.items));
  assert.match(formatStock(route.items), /Gecko.*: 5 buc\./);
  const shop = (await api("nontech", "GET", "/api/inventory/shopping?robot=v6.1")).body;
  const out = (await t.de_cumparat.handler({ robot: "v6.1" }, {})).content[0].text;
  assert.equal(out, formatShopping(shop));
  assert.match(out, /De verificat \(nu sunt în totaluri\): REV (Control|Expansion) Hub/);
  const paused = (await buildToolList({ actor: fresh("paused"), channel: "web", chatId: "x" })).find((x) => x.name === "de_cumparat");
  const refused = await paused.handler({}, {});
  assert.equal(refused.isError, true);
});

// ─── photo drafts ─────────────────────────────────────────────────────────────────────────────
test("vision: Claude only - no Claude provider -> no_vision, never Qwen/Groq", async () => {
  const realVision = complete.claudeVision;
  let calls = 0;
  complete.claudeVision = async () => { calls++; return { text: '{"items":[]}', usage: { input_tokens: 10, output_tokens: 5 }, cost: 0.01 }; };
  try {
    process.env.QWEN_BASE_URL = "http://qwen.invalid"; process.env.QWEN_API_KEY = "x";
    assert.deepEqual(await complete.completeVision({ system: "s", prompt: "p", image: { mime: "image/jpeg", base64: "" } }), { text: null, reason: "no_vision" });
    assert.equal(calls, 0);
    process.env.ANTHROPIC_API_KEY = "test-key";
    providers._reset();
    const before = db.prepare("SELECT COUNT(*) n FROM ai_usage WHERE member_id = ?").get(M.tech.id).n;
    const r = await complete.completeVision({ system: "s", prompt: "p", image: { mime: "image/jpeg", base64: "" }, member: fresh("tech"), channel: "web" });
    assert.equal(r.text, '{"items":[]}');
    assert.equal(calls, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM ai_usage WHERE member_id = ?").get(M.tech.id).n, before + 1);
  } finally {
    complete.claudeVision = realVision;
    clearAiProviderEnv();
    providers._reset();
  }
});

test("web draft: AI lines matched by id / SKU, invented ids dropped, nothing in stock until confirm", async () => {
  const realVision = complete.completeVision;
  process.env.ANTHROPIC_API_KEY = "test-key";
  const gecko = item("gb-gecko-48");
  const bevel = item("gb-bevel-2-1");
  try {
    complete.completeVision = visionReply({ items: [
      { catalog_id: gecko.id, name: "roți gecko", quantity: 6, confidence: 0.92 },
      { catalog_id: 99999, sku: "3204-0002-0002", name: "set bevel", quantity: 2, confidence: 0.7 },
      { catalog_id: 88888, name: "ceva ciudat", quantity: 3.4, confidence: 0.2 },
    ] });
    const stockBefore = db.prepare("SELECT COUNT(*) n FROM inventory_stock").get().n;
    const fd = new FormData();
    fd.append("photo", new Blob([PNG], { type: "image/png" }), "masa.png");
    fd.append("location", "cutia 7");
    const r = await api("tech", "POST", "/api/inventory/drafts", fd);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const d = r.body.draft;
    assert.deepEqual(d.lines.map((l) => [l.item_id, l.quantity]), [[gecko.id, 6], [bevel.id, 2], [null, 3]]);
    assert.equal(d.location, "cutia 7");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM inventory_stock").get().n, stockBefore, "draft writes nothing to stock");
    assert.equal((await api("nontech", "GET", "/api/inventory/drafts")).status, 403);
    assert.deepEqual((await api("tech", "GET", "/api/inventory/drafts")).body.drafts.map((x) => x.id), [d.id]);

    // the user corrects: gecko 5, bevel unticked, the unknown one becomes a new catalog part
    const c = await api("tech", "POST", `/api/inventory/drafts/${d.id}/confirm`, { location: "cutia 7", condition: "ok", lines: [
      { item_id: gecko.id, quantity: 5, include: true }, { item_id: bevel.id, quantity: 2, include: false },
      { item_id: null, new_name: "Cuplaj necunoscut", quantity: 3, include: true },
    ] });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.deepEqual(c.body.added.map((a) => [a.name, a.quantity]), [[gecko.name, 5], ["Cuplaj necunoscut", 3]]);
    assert.ok(inventory.getItem(fresh("tl"), gecko.id).stock.some((s) => s.quantity === 5 && s.location === "cutia 7" && s.condition === "ok"));
    assert.equal(inventory.itemLog(fresh("tl"), gecko.id)[0].source, "poza");
    assert.equal((await api("tech", "POST", `/api/inventory/drafts/${d.id}/confirm`, { lines: [] })).status, 409);

    // not an image / vision unavailable / AI limit
    const junk = new FormData();
    junk.append("photo", new Blob(["nu e poză"], { type: "image/png" }), "x.png");
    assert.equal((await api("tech", "POST", "/api/inventory/drafts", junk)).status, 400);
    complete.completeVision = async () => ({ text: null, reason: "no_vision" });
    const again = new FormData();
    again.append("photo", new Blob([PNG], { type: "image/png" }), "masa.png");
    const un = await api("tech", "POST", "/api/inventory/drafts", again);
    assert.equal(un.status, 503);
    assert.equal(un.body.error, photos.TEXT.unavailable);
    const ins = db.prepare("INSERT INTO ai_usage (member_id, channel, model) VALUES (?, 'web', 'x')");
    for (let i = 0; i < 20; i++) ins.run(M.both.id);
    await assert.rejects(photos.createDraft(fresh("both"), { buffer: PNG }), { code: "LIMIT" });
  } finally {
    complete.completeVision = realVision;
    clearAiProviderEnv();
  }
});

test("parseReply: tolerates text around the JSON, rejects garbage", () => {
  const items = [{ id: 5, sku: "ABC", name: "Piesa" }];
  assert.deepEqual(photos.parseReply('Iată:\n{"items":[{"sku":"abc","quantity":"2"}]}\n', items).map((l) => [l.item_id, l.quantity, l.name]), [[5, 2, "Piesa"]]);
  assert.throws(() => photos.parseReply("nu știu", items), { code: "UNAVAILABLE" });
  assert.equal(photos.isInventoryCaption("Inventar cutia 3"), true);
  assert.equal(photos.isInventoryCaption("croco inventar"), true);
  assert.equal(photos.isInventoryCaption("inventarul e mare"), false);
  assert.equal(photos.locationFromCaption("inventar: cutia 3"), "cutia 3");
  assert.equal(photos.locationFromCaption("inventar"), null);
});

test("WhatsApp: private „inventar” photo -> want_media -> draft -> „DA” adds to stock; others get a refusal", async () => {
  const realVision = complete.completeVision;
  process.env.ANTHROPIC_API_KEY = "test-key";
  const hdr = { "Content-Type": "application/json", "x-wa-secret": "test-wa-secret" };
  const post = (url, body) => fetch(`${BASE}${url}`, { method: "POST", headers: hdr, body: JSON.stringify(body) }).then((r) => r.json());
  const motor = item("gb-motor-1150");
  try {
    complete.completeVision = visionReply({ items: [{ catalog_id: motor.id, name: "motor galben", quantity: 2, confidence: 0.8 }, { name: "cablu", quantity: 1 }] });
    // no rights: refused, the photo is not requested
    env.waSent.length = 0;
    const no = await post("/wa/incoming", { msgId: "inv-1", from: M.nontech.phone, text: "inventar", hasMedia: true, mediaType: "image", caption: "inventar" });
    assert.equal(no.want_media, undefined);
    await until(() => env.waSent.some((m) => m.to === M.nontech.phone));
    assert.equal(env.waSent.find((m) => m.to === M.nontech.phone).text, photos.TEXT.waForbidden);

    // tech member: media requested + ack, then the gateway pushes the photo (no groupId)
    const yes = await post("/wa/incoming", { msgId: "inv-2", from: M.tech.phone, text: "inventar cutia 9", hasMedia: true, mediaType: "image", caption: "inventar cutia 9" });
    assert.equal(yes.want_media, true);
    await until(() => env.waSent.some((m) => m.to === M.tech.phone && m.text === photos.TEXT.waAck));
    const media = await post("/wa/media", { msgId: "inv-2", from: M.tech.phone, groupId: null, mediaType: "image", mimetype: "image/png", caption: "inventar cutia 9", data: PNG.toString("base64") });
    assert.deepEqual(media, { ok: true, inventory: true });
    await until(() => env.waSent.some((m) => m.to === M.tech.phone && /Răspunde DA/.test(m.text)));
    const msg = env.waSent.find((m) => m.to === M.tech.phone && /Răspunde DA/.test(m.text)).text;
    assert.match(msg, /locație: cutia 9/);
    assert.match(msg, /2 × .*1150 RPM/);
    assert.match(msg, /nerecunoscută în catalog: cablu/);
    const before = inventory.getItem(fresh("tl"), motor.id).total;

    await post("/wa/incoming", { msgId: "inv-3", from: M.tech.phone, text: "DA" });
    await until(() => env.waSent.some((m) => m.to === M.tech.phone && /^Am adăugat în stoc/.test(m.text)));
    const after = inventory.getItem(fresh("tl"), motor.id);
    assert.equal(after.total, before + 2);
    assert.ok(after.stock.some((s) => s.quantity === 2 && s.location === "cutia 9" && s.condition === "neverificat"));
    assert.equal(db.prepare("SELECT status FROM inventory_drafts ORDER BY id DESC LIMIT 1").get().status, "confirmata");
  } finally {
    complete.completeVision = realVision;
    clearAiProviderEnv();
  }
});
