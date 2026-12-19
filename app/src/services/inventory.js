// Inventar (docs/design-inventar.md): catalog, stock (every quantity change logged), robot BOM, „De cumpărat”.
// Routes (routes/inventory.js), AI tools (ai/tools-inventory.js), Acasă (home.js) and the photo drafts
// (inventory-photo.js) all go through here with `actor`; permissions only via policy.js.
const sharp = require("sharp");
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const inv = require("../domain/inventory");
const { fold } = require("./resources");

const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const CURRENCIES = ["USD", "RON", "EUR"];
const PHOTO_MAX_BYTES = 15 * 1024 * 1024;

// ─── validation ───────────────────────────────────────────────────────────────────────────────
function text(v, { field, max = 200, required = false } = {}) {
  const s = String(v == null ? "" : v).trim();
  if (!s) {
    if (required) throw new DomainError("INVALID", `${field} este obligatoriu.`);
    return null;
  }
  if (s.length > max) throw new DomainError("INVALID", `${field} poate avea maxim ${max} de caractere.`);
  return s;
}
function oneOf(v, list, field) {
  if (!inv.keys(list).includes(v)) throw new DomainError("INVALID", `${field} invalid(ă).`);
  return v;
}
function intIn(v, { field, min = 0, max = inv.MAX_QUANTITY }) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new DomainError("INVALID", `${field} trebuie să fie un număr întreg între ${min} și ${max}.`);
  return n;
}
function price(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1e6) throw new DomainError("INVALID", "Preț invalid.");
  return inv.round2(n);
}
function currency(v) {
  const c = String(v || "USD").trim().toUpperCase();
  if (!CURRENCIES.includes(c)) throw new DomainError("INVALID", `Moneda trebuie să fie una din: ${CURRENCIES.join(", ")}.`);
  return c;
}
function url(v) {
  const s = text(v, { field: "Linkul", max: 2000 });
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { throw new DomainError("INVALID", "Link invalid (trebuie să înceapă cu http:// sau https://)."); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new DomainError("INVALID", "Link invalid (trebuie să înceapă cu http:// sau https://).");
  return s;
}
function robotName(v) {
  const s = text(v, { field: "Versiunea robotului", max: 40 }) || inv.DEFAULT_ROBOT;
  if (!/^[\p{L}\p{N} ._-]+$/u.test(s)) throw new DomainError("INVALID", "Versiunea robotului poate conține doar litere, cifre, spațiu, punct, - și _.");
  return s;
}

// ─── rows ─────────────────────────────────────────────────────────────────────────────────────
function itemRow(id) {
  const r = db.prepare("SELECT * FROM inventory_items WHERE id = ?").get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Piesă negăsită în catalog.");
  return r;
}
function stockRow(id) {
  const r = db.prepare("SELECT * FROM inventory_stock WHERE id = ?").get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Intrare de stoc negăsită.");
  return r;
}

function presentItem(r) {
  return {
    id: r.id, key: r.key, sku: r.sku, name: r.name, vendor: r.vendor, category: r.category, source: r.source,
    material: r.material, pack_size: r.pack_size, price: r.price, currency: r.currency, url: r.url, notes: r.notes,
    has_photo: !!r.photo_mime, updated_at: r.updated_at,
  };
}

function stockByItem() {
  const map = {};
  for (const s of db.prepare("SELECT * FROM inventory_stock ORDER BY id").all()) (map[s.item_id] = map[s.item_id] || []).push(s);
  return map;
}
const usableOf = (entries) => (entries || []).filter((s) => inv.USABLE_CONDITIONS.includes(s.condition)).reduce((n, s) => n + s.quantity, 0);
const totalOf = (entries) => (entries || []).reduce((n, s) => n + s.quantity, 0);

function log({ actor, itemId, stockId, delta, after, reason, source = "manual" }) {
  if (!delta) return;
  db.prepare("INSERT INTO inventory_log (item_id, stock_id, actor_id, delta, quantity_after, reason, source) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(itemId, stockId || null, actor ? actor.id : null, delta, after == null ? null : after, reason || null, source);
}

// ─── catalog + stock ──────────────────────────────────────────────────────────────────────────
function meta() {
  return {
    default_robot: inv.DEFAULT_ROBOT, categories: inv.CATEGORIES, sources: inv.SOURCES, conditions: inv.CONDITIONS,
    fab_statuses: inv.FAB_STATUSES, order_statuses: inv.ORDER_STATUSES, currencies: CURRENCIES,
  };
}

function rights(actor) {
  return { can_edit: can(actor, "inventory.edit"), can_order: can(actor, "inventory.order"), can_draft: can(actor, "inventory.draft") };
}

// Every word must appear in name / SKU / vendor / notes / category label (no case, no diacritics).
function matches(item, words) {
  if (!words.length) return true;
  const hay = fold(`${item.name} ${item.sku || ""} ${item.vendor || ""} ${item.notes || ""} ${item.key || ""} ${inv.labelOf(inv.CATEGORIES, item.category)}`);
  return words.every((w) => hay.includes(w));
}

function list(actor, { q, category, in_stock } = {}) {
  assertCan(actor, "inventory.view");
  const stock = stockByItem();
  const words = fold(q).split(/\s+/).filter(Boolean);
  const order = (c) => inv.keys(inv.CATEGORIES).indexOf(c);
  return db.prepare("SELECT * FROM inventory_items").all()
    .filter((r) => (!category || r.category === category) && matches(r, words))
    .map((r) => ({ ...presentItem(r), stock: stock[r.id] || [], total: totalOf(stock[r.id]), usable: usableOf(stock[r.id]) }))
    .filter((r) => !in_stock || r.total > 0)
    .sort((a, b) => order(a.category) - order(b.category) || fold(a.name).localeCompare(fold(b.name)));
}

function getItem(actor, id) {
  assertCan(actor, "inventory.view");
  const r = itemRow(id);
  const stock = db.prepare("SELECT * FROM inventory_stock WHERE item_id = ? ORDER BY id").all(r.id);
  return { ...presentItem(r), stock, total: totalOf(stock), usable: usableOf(stock) };
}

function itemFields(body, current = {}) {
  const v = { ...current, ...body };
  return {
    sku: text(v.sku, { field: "SKU-ul", max: 60 }),
    name: text(v.name, { field: "Numele", max: 200, required: true }),
    vendor: text(v.vendor, { field: "Furnizorul", max: 80 }),
    category: oneOf(v.category || "altele", inv.CATEGORIES, "Categoria"),
    source: oneOf(v.source || "cumparat", inv.SOURCES, "Tipul piesei"),
    material: text(v.material, { field: "Materialul", max: 80 }),
    pack_size: intIn(v.pack_size == null || v.pack_size === "" ? 1 : v.pack_size, { field: "Bucăți pe pachet", min: 1, max: 10000 }),
    price: price(v.price),
    currency: currency(v.currency),
    url: url(v.url),
    notes: text(v.notes, { field: "Notele", max: 2000 }),
  };
}

function createItem(actor, body = {}) {
  assertCan(actor, "inventory.edit");
  const f = itemFields(body);
  const id = db.prepare(`INSERT INTO inventory_items (sku, name, vendor, category, source, material, pack_size, price, currency, url, notes, created_by)
    VALUES (@sku, @name, @vendor, @category, @source, @material, @pack_size, @price, @currency, @url, @notes, @created_by)`)
    .run({ ...f, created_by: actor.id }).lastInsertRowid;
  return getItem(actor, id);
}

function updateItem(actor, id, patch = {}) {
  assertCan(actor, "inventory.edit");
  const r = itemRow(id);
  const allowed = ["sku", "name", "vendor", "category", "source", "material", "pack_size", "price", "currency", "url", "notes"];
  const body = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k)));
  const f = itemFields(body, r);
  db.prepare(`UPDATE inventory_items SET sku=@sku, name=@name, vendor=@vendor, category=@category, source=@source, material=@material,
    pack_size=@pack_size, price=@price, currency=@currency, url=@url, notes=@notes, updated_at=${stamp} WHERE id=@id`).run({ ...f, id: r.id });
  // A part that stops being bought keeps its BOM line, now tracked by fabrication status (and the other way round).
  db.prepare(`UPDATE inventory_bom SET fab_status = CASE WHEN ? = 'cumparat' THEN NULL ELSE COALESCE(fab_status, 'de_fabricat') END WHERE item_id = ?`)
    .run(f.source, r.id);
  return getItem(actor, r.id);
}

function deleteItem(actor, id) {
  assertCan(actor, "inventory.edit");
  const r = itemRow(id);
  const used = db.prepare(`SELECT (SELECT COUNT(*) FROM inventory_stock WHERE item_id = ?) + (SELECT COUNT(*) FROM inventory_bom WHERE item_id = ?)
    + (SELECT COUNT(*) FROM inventory_orders WHERE item_id = ?) AS n`).get(r.id, r.id, r.id).n;
  if (used) throw new DomainError("CONFLICT", "Piesa are stoc, e în necesarul unui robot sau într-o comandă — șterge-le întâi.");
  db.prepare("DELETE FROM inventory_items WHERE id = ?").run(r.id);
}

// Small JPEG kept in the DB (part of the DB backup, no extra directory to back up).
async function setPhoto(actor, id, file) {
  assertCan(actor, "inventory.edit");
  const r = itemRow(id);
  if (!file || !file.buffer) throw new DomainError("INVALID", "Alege o poză.");
  if (file.size > PHOTO_MAX_BYTES) throw new DomainError("INVALID", "Poza depășește 15 MB.");
  let jpeg;
  try {
    jpeg = await sharp(file.buffer).rotate().resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer();
  } catch {
    throw new DomainError("INVALID", "Fișierul nu e o imagine (JPG, PNG sau WebP).");
  }
  db.prepare(`UPDATE inventory_items SET photo = ?, photo_mime = 'image/jpeg', updated_at = ${stamp} WHERE id = ?`).run(jpeg, r.id);
  return getItem(actor, r.id);
}

function getPhoto(actor, id) {
  assertCan(actor, "inventory.view");
  const r = itemRow(id);
  if (!r.photo) throw new DomainError("NOT_FOUND", "Piesa nu are poză.");
  return { data: r.photo, mime: r.photo_mime || "image/jpeg" };
}

function stockFields(body, current = {}) {
  const v = { ...current, ...body };
  return {
    quantity: intIn(v.quantity, { field: "Cantitatea" }),
    location: text(v.location, { field: "Locația", max: 120 }),
    condition: oneOf(v.condition || "neverificat", inv.CONDITIONS, "Starea"),
    notes: text(v.notes, { field: "Notele", max: 1000 }),
  };
}

// `source`: manual | primit | poza (logged). Returns the new stock row.
function addStock(actor, itemId, body = {}, { source = "manual" } = {}) {
  assertCan(actor, "inventory.edit");
  const it = itemRow(itemId);
  const f = stockFields(body);
  if (!f.quantity) throw new DomainError("INVALID", "Cantitatea trebuie să fie cel puțin 1.");
  const reason = text(body.reason, { field: "Motivul", max: 300 }) || "Adăugat în stoc";
  return db.transaction(() => {
    const id = db.prepare("INSERT INTO inventory_stock (item_id, quantity, location, condition, notes) VALUES (?, ?, ?, ?, ?)")
      .run(it.id, f.quantity, f.location, f.condition, f.notes).lastInsertRowid;
    log({ actor, itemId: it.id, stockId: id, delta: f.quantity, after: f.quantity, reason, source });
    return stockRow(id);
  })();
}

function updateStock(actor, id, patch = {}) {
  assertCan(actor, "inventory.edit");
  const s = stockRow(id);
  const allowed = ["quantity", "location", "condition", "notes"];
  const f = stockFields(Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k))), s);
  const reason = text(patch.reason, { field: "Motivul", max: 300 }) || "Corectare cantitate";
  return db.transaction(() => {
    db.prepare(`UPDATE inventory_stock SET quantity=?, location=?, condition=?, notes=?, updated_at=${stamp} WHERE id=?`)
      .run(f.quantity, f.location, f.condition, f.notes, s.id);
    log({ actor, itemId: s.item_id, stockId: s.id, delta: f.quantity - s.quantity, after: f.quantity, reason });
    return stockRow(s.id);
  })();
}

function deleteStock(actor, id, { reason } = {}) {
  assertCan(actor, "inventory.edit");
  const s = stockRow(id);
  db.transaction(() => {
    db.prepare("DELETE FROM inventory_stock WHERE id = ?").run(s.id);
    log({ actor, itemId: s.item_id, stockId: s.id, delta: -s.quantity, after: 0, reason: text(reason, { field: "Motivul", max: 300 }) || "Intrare ștearsă" });
  })();
}

function itemLog(actor, id, { limit } = {}) {
  assertCan(actor, "inventory.view");
  const r = itemRow(id);
  const n = Math.min(Math.max(Number(limit) || 100, 1), 500);
  return db.prepare(`SELECT l.id, l.stock_id, l.delta, l.quantity_after, l.reason, l.source, l.created_at, m.full_name AS actor_name
    FROM inventory_log l LEFT JOIN members m ON m.id = l.actor_id WHERE l.item_id = ? ORDER BY l.id DESC LIMIT ?`).all(r.id, n);
}

// ─── BOM (necesar robot) ──────────────────────────────────────────────────────────────────────
function robots() {
  const list = db.prepare("SELECT DISTINCT robot FROM inventory_bom ORDER BY robot").all().map((r) => r.robot);
  return list.includes(inv.DEFAULT_ROBOT) ? list : [inv.DEFAULT_ROBOT, ...list];
}

function bomRows(robot) {
  return db.prepare(`SELECT b.*, i.id AS i_id FROM inventory_bom b JOIN inventory_items i ON i.id = b.item_id WHERE b.robot = ?`).all(robot)
    .map((b) => ({ ...b, item: presentItem(itemRow(b.item_id)) }));
}

function presentBom(b, stock) {
  const usable = usableOf(stock[b.item_id]);
  return {
    id: b.id, robot: b.robot, item: b.item, quantity: b.quantity, fab_status: b.fab_status, needs_check: !!b.needs_check,
    check_note: b.check_note, notes: b.notes, usable, total: totalOf(stock[b.item_id]), missing: Math.max(0, b.quantity - usable),
  };
}

function bom(actor, { robot } = {}) {
  assertCan(actor, "inventory.view");
  const r = robotName(robot);
  const stock = stockByItem();
  const rows = bomRows(r).map((b) => presentBom(b, stock)).sort((a, b) => fold(a.item.name).localeCompare(fold(b.item.name)));
  return {
    robots: robots(), robot: r,
    bought: rows.filter((b) => b.item.source === "cumparat"),
    fabricated: rows.filter((b) => b.item.source !== "cumparat"),
  };
}

function bomRow(id) {
  const b = db.prepare("SELECT * FROM inventory_bom WHERE id = ?").get(Number(id));
  if (!b) throw new DomainError("NOT_FOUND", "Linie de necesar negăsită.");
  return b;
}

function presentOneBom(id) {
  const b = bomRow(id);
  return presentBom({ ...b, item: presentItem(itemRow(b.item_id)) }, stockByItem());
}

// Adds a part to a robot's BOM, or sets its quantity if it is already there.
function setBom(actor, { robot, item_id, quantity, notes } = {}) {
  assertCan(actor, "inventory.edit");
  const r = robotName(robot);
  const it = itemRow(item_id);
  const q = intIn(quantity, { field: "Cantitatea necesară", min: 1 });
  db.prepare(`INSERT INTO inventory_bom (robot, item_id, quantity, fab_status, notes) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(robot, item_id) DO UPDATE SET quantity = excluded.quantity, notes = COALESCE(excluded.notes, inventory_bom.notes), updated_at = ${stamp}`)
    .run(r, it.id, q, it.source === "cumparat" ? null : "de_fabricat", text(notes, { field: "Notele", max: 1000 }));
  return presentOneBom(db.prepare("SELECT id FROM inventory_bom WHERE robot = ? AND item_id = ?").get(r, it.id).id);
}

function updateBom(actor, id, patch = {}) {
  assertCan(actor, "inventory.edit");
  const b = bomRow(id);
  const it = itemRow(b.item_id);
  const v = {
    quantity: patch.quantity === undefined ? b.quantity : intIn(patch.quantity, { field: "Cantitatea necesară", min: 1 }),
    fab_status: b.fab_status,
    needs_check: patch.needs_check === undefined ? b.needs_check : (patch.needs_check ? 1 : 0),
    check_note: patch.check_note === undefined ? b.check_note : text(patch.check_note, { field: "Nota", max: 500 }),
    notes: patch.notes === undefined ? b.notes : text(patch.notes, { field: "Notele", max: 1000 }),
  };
  if (patch.fab_status !== undefined) {
    if (it.source === "cumparat") throw new DomainError("INVALID", "Piesele cumpărate nu au stare de fabricare.");
    v.fab_status = oneOf(patch.fab_status, inv.FAB_STATUSES, "Starea de fabricare");
  }
  db.prepare(`UPDATE inventory_bom SET quantity=@quantity, fab_status=@fab_status, needs_check=@needs_check, check_note=@check_note, notes=@notes,
    updated_at=${stamp} WHERE id=@id`).run({ ...v, id: b.id });
  return presentOneBom(b.id);
}

function deleteBom(actor, id) {
  assertCan(actor, "inventory.edit");
  db.prepare("DELETE FROM inventory_bom WHERE id = ?").run(bomRow(id).id);
}

// ─── De cumpărat ──────────────────────────────────────────────────────────────────────────────
function orderRow(id) {
  const o = db.prepare("SELECT * FROM inventory_orders WHERE id = ?").get(Number(id));
  if (!o) throw new DomainError("NOT_FOUND", "Linie de cumpărături negăsită.");
  return o;
}

function presentOrder(o, items) {
  const it = o.item_id ? items[o.item_id] : null;
  const units = it && o.quantity != null ? o.quantity * it.pack_size : null;
  return {
    id: o.id, kind: "comanda", robot: o.robot, item_id: o.item_id, item: it || null, description: o.description,
    quantity: o.quantity, unit: o.unit || (it ? (it.pack_size > 1 ? "pachete" : "buc.") : null), units,
    unit_price: o.price, currency: o.currency, cost: o.price == null || o.quantity == null ? null : inv.round2(o.price * o.quantity),
    status: o.status, notes: o.notes, ordered_at: o.ordered_at, received_at: o.received_at, created_at: o.created_at,
  };
}

function shopping(actor, { robot } = {}) {
  assertCan(actor, "inventory.view");
  const r = robotName(robot);
  const stock = stockByItem();
  const items = Object.fromEntries(db.prepare("SELECT * FROM inventory_items").all().map((i) => [i.id, presentItem(i)]));
  const orders = db.prepare("SELECT * FROM inventory_orders WHERE robot = ? OR robot IS NULL ORDER BY id").all(r);
  const usable = {};
  for (const id of Object.keys(stock)) usable[id] = usableOf(stock[id]);
  // Units still coming: every order of a catalog part not received yet, whichever robot it was for.
  const onOrder = {};
  for (const o of db.prepare("SELECT * FROM inventory_orders WHERE status != 'primit' AND item_id IS NOT NULL").all()) {
    onOrder[o.item_id] = (onOrder[o.item_id] || 0) + Math.round((o.quantity || 0) * (items[o.item_id] ? items[o.item_id].pack_size : 1));
  }
  const { lines: computed, to_verify } = inv.shoppingLines(bomRows(r).map((b) => ({ ...b, item: items[b.item_id] })), usable, onOrder);
  const shown = orders.map((o) => presentOrder(o, items));
  const lines = [...computed.sort((a, b) => (b.cost || 0) - (a.cost || 0)), ...shown.filter((o) => o.status === "de_comandat")];
  const ordered = shown.filter((o) => o.status === "comandat");
  const received = shown.filter((o) => o.status === "primit").reverse();
  const { totals, unpriced } = inv.totalsOf(lines);
  return {
    robot: r, robots: robots(), ...rights(actor),
    lines, to_verify, ordered, received, count: lines.length, totals, unpriced,
    ordered_totals: inv.totalsOf(ordered).totals,
  };
}

function orderFields(body, current = {}) {
  const v = { ...current, ...body };
  return {
    description: text(v.description, { field: "Descrierea", max: 300, required: true }),
    quantity: v.quantity === null || v.quantity === undefined || v.quantity === "" ? null
      : (() => { const n = Number(v.quantity); if (!Number.isFinite(n) || n <= 0 || n > inv.MAX_QUANTITY) throw new DomainError("INVALID", "Cantitate invalidă."); return n; })(),
    unit: text(v.unit, { field: "Unitatea", max: 30 }),
    price: price(v.price),
    currency: currency(v.currency),
    notes: text(v.notes, { field: "Notele", max: 1000 }),
  };
}

// Manual line (consumables, or a catalog part by hand), or „comandat” on a computed line: { item_id, quantity (packs), status }.
function createOrder(actor, body = {}) {
  assertCan(actor, "inventory.order");
  const robot = robotName(body.robot);
  const it = body.item_id ? itemRow(body.item_id) : null;
  if (it && body.quantity != null) intIn(body.quantity, { field: "Numărul de pachete", min: 1 });
  const f = orderFields({
    description: it ? it.name : body.description, quantity: body.quantity, unit: it ? null : body.unit,
    price: it && (body.price === undefined || body.price === "") ? it.price : body.price,
    currency: it && !body.currency ? it.currency : body.currency, notes: body.notes,
  });
  if (it && f.quantity == null) throw new DomainError("INVALID", "Spune câte pachete comanzi.");
  const status = body.status === undefined ? "de_comandat" : oneOf(body.status, inv.ORDER_STATUSES, "Starea");
  if (status === "primit") throw new DomainError("INVALID", "O linie nouă nu poate fi direct „primită”.");
  const id = db.prepare(`INSERT INTO inventory_orders (robot, item_id, description, quantity, unit, price, currency, status, notes, created_by, ordered_by, ordered_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${status === "comandat" ? stamp : "NULL"})`)
    .run(robot, it ? it.id : null, f.description, f.quantity, f.unit, f.price, f.currency, status, f.notes, actor.id, status === "comandat" ? actor.id : null)
    .lastInsertRowid;
  return getOrder(id);
}

function getOrder(id) {
  const o = orderRow(id);
  const items = o.item_id ? { [o.item_id]: presentItem(itemRow(o.item_id)) } : {};
  return presentOrder(o, items);
}

// patch: { status?, quantity?, price?, currency?, description?, unit?, notes?, location?, condition? }.
// „primit” on a catalog part adds quantity × pack_size pieces to stock (logged, source „primit”).
function updateOrder(actor, id, patch = {}) {
  assertCan(actor, "inventory.order");
  const o = orderRow(id);
  if (o.status === "primit") throw new DomainError("CONFLICT", "Linia e deja primită; corectează stocul din tab-ul Stoc.");
  const allowed = ["quantity", "price", "currency", "notes", ...(o.item_id ? [] : ["description", "unit"])];
  const f = orderFields(Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k))), o);
  if (o.item_id && f.quantity != null) intIn(f.quantity, { field: "Numărul de pachete", min: 1 });
  const next = patch.status === undefined ? o.status : oneOf(patch.status, inv.ORDER_STATUSES, "Starea");
  if (next !== o.status && !inv.ORDER_TRANSITIONS[o.status].includes(next)) throw new DomainError("INVALID", "Schimbare de stare nepermisă.");
  db.transaction(() => {
    db.prepare(`UPDATE inventory_orders SET description=?, quantity=?, unit=?, price=?, currency=?, notes=?, status=?, updated_at=${stamp} WHERE id=?`)
      .run(f.description, f.quantity, f.unit, f.price, f.currency, f.notes, next, o.id);
    if (next === "comandat" && o.status !== "comandat") {
      db.prepare(`UPDATE inventory_orders SET ordered_by = ?, ordered_at = ${stamp} WHERE id = ?`).run(actor.id, o.id);
    }
    if (next === "primit") {
      db.prepare(`UPDATE inventory_orders SET received_by = ?, received_at = ${stamp} WHERE id = ?`).run(actor.id, o.id);
      if (o.item_id) {
        if (f.quantity == null) throw new DomainError("INVALID", "Linia nu are cantitate — completeaz-o înainte de „Primit”.");
        const it = itemRow(o.item_id);
        addStock(actor, it.id, {
          quantity: Math.round(f.quantity * it.pack_size), location: patch.location, condition: patch.condition || "ok",
          reason: `Primit din comanda #${o.id}`,
        }, { source: "primit" });
      }
    }
  })();
  return getOrder(o.id);
}

function deleteOrder(actor, id) {
  assertCan(actor, "inventory.order");
  const o = orderRow(id);
  if (o.status === "primit") throw new DomainError("CONFLICT", "O linie primită rămâne în istoric.");
  db.prepare("DELETE FROM inventory_orders WHERE id = ?").run(o.id);
}

// ─── Acasă ────────────────────────────────────────────────────────────────────────────────────
function homeCard(actor) {
  const s = shopping(actor, {});
  const top = s.lines.slice(0, 5).map((l) => ({
    name: l.item ? l.item.name : l.description, packs: l.kind === "calculat" ? l.packs : l.quantity,
    unit: l.kind === "calculat" ? (l.pack_size > 1 ? (l.packs === 1 ? "pachet" : "pachete") : "buc.") : l.unit, cost: l.cost, currency: l.currency,
  }));
  return { robot: s.robot, count: s.count, totals: s.totals, unpriced: s.unpriced, to_verify: s.to_verify.length, ordered: s.ordered.length, top, link: "/inventar?tab=de-cumparat" };
}

module.exports = {
  meta, rights, list, getItem, createItem, updateItem, deleteItem, setPhoto, getPhoto, addStock, updateStock, deleteStock, itemLog,
  robots, bom, setBom, updateBom, deleteBom, shopping, createOrder, updateOrder, deleteOrder, getOrder, homeCard, itemRow, presentItem,
};
