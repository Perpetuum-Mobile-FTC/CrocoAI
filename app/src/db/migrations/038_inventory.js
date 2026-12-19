// Inventar (docs/design-inventar.md §1): catalog, stock, quantity log, robot BOM, shopping orders, photo drafts.
// Then the initial data (knowledge/inventar/seed-v6.1.json, §8). The idempotent import lives here because a .js
// migration may require only node builtins (test/f2-migrations.test.js); scripts/import-inventory-seed.js reuses it.
// It never overwrites what the team changed later: catalog rows are matched by `key` and left alone if present,
// BOM by (robot, item), initial stock only for items without a previous `seed` log row, manual lines by `seed_key`.
const fs = require("fs");
const path = require("path");

const SCHEMA = `
CREATE TABLE inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT UNIQUE,
  sku TEXT,
  name TEXT NOT NULL,
  vendor TEXT,
  category TEXT NOT NULL DEFAULT 'altele',
  source TEXT NOT NULL DEFAULT 'cumparat' CHECK (source IN ('cumparat','cnc','printat','din_stoc')),
  material TEXT,
  pack_size INTEGER NOT NULL DEFAULT 1 CHECK (pack_size >= 1),
  price REAL,
  currency TEXT NOT NULL DEFAULT 'USD',
  url TEXT,
  notes TEXT,
  photo BLOB,
  photo_mime TEXT,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_inventory_items_sku ON inventory_items(sku);

CREATE TABLE inventory_stock (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  location TEXT,
  condition TEXT NOT NULL DEFAULT 'neverificat' CHECK (condition IN ('ok','defect','neverificat')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_inventory_stock_item ON inventory_stock(item_id);

-- Every quantity change (who, when, delta, why). stock_id is kept as a plain number: the entry may be deleted later.
CREATE TABLE inventory_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  stock_id INTEGER,
  actor_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  delta INTEGER NOT NULL,
  quantity_after INTEGER,
  reason TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','primit','poza','seed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_inventory_log_item ON inventory_log(item_id, id);

CREATE TABLE inventory_bom (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  robot TEXT NOT NULL,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  fab_status TEXT CHECK (fab_status IS NULL OR fab_status IN ('de_fabricat','fabricat','montat')),
  needs_check INTEGER NOT NULL DEFAULT 0,
  check_note TEXT,
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (robot, item_id)
);

CREATE TABLE inventory_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seed_key TEXT UNIQUE,
  robot TEXT,
  item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  quantity REAL,
  unit TEXT,
  price REAL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'de_comandat' CHECK (status IN ('de_comandat','comandat','primit')),
  notes TEXT,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  ordered_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  ordered_at TEXT,
  received_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  received_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_inventory_orders_status ON inventory_orders(status);

-- AI photo drafts: the proposed lines only (the photo itself is not kept).
CREATE TABLE inventory_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_by INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'web',
  status TEXT NOT NULL DEFAULT 'ciorna' CHECK (status IN ('ciorna','confirmata','anulata')),
  location TEXT,
  lines_json TEXT NOT NULL,
  model TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decided_at TEXT
);
CREATE INDEX idx_inventory_drafts_owner ON inventory_drafts(created_by, status);
`;

const SEED_FILE = path.join(__dirname, "..", "..", "..", "knowledge", "inventar", "seed-v6.1.json");

function loadSeed(file = SEED_FILE) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function applySeed(db, data) {
  const counts = { items: 0, bom: 0, stock: 0, orders: 0 };
  const idOf = (key) => {
    const r = db.prepare("SELECT id FROM inventory_items WHERE key = ?").get(key);
    if (!r) throw new Error(`inventory seed: unknown item ${key}`);
    return r.id;
  };
  const insItem = db.prepare(`INSERT OR IGNORE INTO inventory_items
    (key, sku, name, vendor, category, source, material, pack_size, price, currency, url, notes)
    VALUES (@key, @sku, @name, @vendor, @category, @source, @material, @pack_size, @price, @currency, @url, @notes)`);
  for (const it of data.items || []) {
    counts.items += insItem.run({ sku: null, vendor: null, material: null, pack_size: 1, price: null, currency: "USD", url: null, notes: null, ...it }).changes;
  }

  const insBom = db.prepare(`INSERT OR IGNORE INTO inventory_bom (robot, item_id, quantity, fab_status, needs_check, check_note, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  for (const b of data.bom || []) {
    const id = idOf(b.item);
    const source = db.prepare("SELECT source FROM inventory_items WHERE id = ?").get(id).source;
    counts.bom += insBom.run(b.robot || data.robot, id, b.quantity, source === "cumparat" ? null : "de_fabricat",
      b.needs_check ? 1 : 0, b.check_note || null, b.notes || null).changes;
  }

  const seeded = (id) => !!db.prepare("SELECT 1 FROM inventory_log WHERE item_id = ? AND source = 'seed'").get(id);
  const done = new Set();
  for (const s of data.stock || []) {
    const id = idOf(s.item);
    if (!done.has(id) && seeded(id)) continue; // imported before: the team owns these quantities now
    done.add(id);
    const stockId = db.prepare("INSERT INTO inventory_stock (item_id, quantity, location, condition, notes) VALUES (?, ?, ?, ?, ?)")
      .run(id, s.quantity, s.location || null, s.condition || "neverificat", s.notes || null).lastInsertRowid;
    db.prepare("INSERT INTO inventory_log (item_id, stock_id, actor_id, delta, quantity_after, reason, source) VALUES (?, ?, NULL, ?, ?, ?, 'seed')")
      .run(id, stockId, s.quantity, s.quantity, "Inventar inițial (import)");
    counts.stock++;
  }

  const insOrder = db.prepare(`INSERT OR IGNORE INTO inventory_orders (seed_key, robot, item_id, description, quantity, unit, price, currency, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const o of data.orders || []) {
    counts.orders += insOrder.run(o.seed_key, o.robot || data.robot, o.item ? idOf(o.item) : null, o.description,
      o.quantity == null ? null : o.quantity, o.unit || null, o.price == null ? null : o.price, o.currency || "USD", o.notes || null).changes;
  }
  return counts;
}

function up(db) {
  db.exec(SCHEMA);
  applySeed(db, loadSeed());
}

module.exports = { up, loadSeed, applySeed, SEED_FILE };
