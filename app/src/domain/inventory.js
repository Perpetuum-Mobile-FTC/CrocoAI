// Inventar (docs/design-inventar.md): catalog constants and the pure „De cumpărat” calculation.
// No DB, no imports - services/inventory.js feeds it rows; test/inventory.test.js checks it directly.

const DEFAULT_ROBOT = "v6.1";

const CATEGORIES = [
  { key: "motoare", label: "Motoare & servo" },
  { key: "transmisie", label: "Transmisie" },
  { key: "roti", label: "Roți" },
  { key: "structura", label: "Structură" },
  { key: "electronica", label: "Electronică" },
  { key: "senzori", label: "Senzori" },
  { key: "curele", label: "Curele" },
  { key: "consumabile", label: "Consumabile" },
  { key: "fabricate", label: "Piese fabricate" },
  { key: "altele", label: "Altele" },
];

// How a part reaches the robot. Only `cumparat` is ever bought; the rest are tracked with FAB_STATUSES.
const SOURCES = [
  { key: "cumparat", label: "Cumpărată" },
  { key: "cnc", label: "CNC (aluminiu)" },
  { key: "printat", label: "Printată 3D" },
  { key: "din_stoc", label: "Din stoc (tăiată)" },
];

const CONDITIONS = [
  { key: "ok", label: "OK" },
  { key: "neverificat", label: "Neverificat" },
  { key: "defect", label: "Defect" },
];
// Stock that counts as available for the robot: unchecked parts too (decision in design-inventar.md §2).
const USABLE_CONDITIONS = ["ok", "neverificat"];

const FAB_STATUSES = [
  { key: "de_fabricat", label: "De fabricat" },
  { key: "fabricat", label: "Fabricat" },
  { key: "montat", label: "Montat" },
];

const ORDER_STATUSES = [
  { key: "de_comandat", label: "De comandat" },
  { key: "comandat", label: "Comandat" },
  { key: "primit", label: "Primit" },
];
// Allowed status changes; „primit” is final (it already added the parts to stock).
const ORDER_TRANSITIONS = {
  de_comandat: ["comandat", "primit"],
  comandat: ["de_comandat", "primit"],
  primit: [],
};

const MAX_QUANTITY = 100000;
const keys = (list) => list.map((x) => x.key);
const labelOf = (list, key) => (list.find((x) => x.key === key) || {}).label || key;

function packsFor(units, packSize) {
  const p = Math.max(1, Number(packSize) || 1);
  return Math.ceil(Math.max(0, units) / p);
}

const round2 = (n) => Math.round(n * 100) / 100;

function addTotal(totals, currency, amount) {
  totals[currency] = round2((totals[currency] || 0) + amount);
}

// bom: [{ id, item, quantity, needs_check, check_note }] with item = { id, source, pack_size, price, currency, ... }
// usableByItem: { item_id: units }, onOrderByItem: { item_id: units still coming (orders not yet received) }
// -> { lines, to_verify } — one entry per bought BOM item still missing something.
function shoppingLines(bom, usableByItem, onOrderByItem) {
  const lines = [];
  const toVerify = [];
  for (const b of bom) {
    const it = b.item;
    if (!it || it.source !== "cumparat") continue;
    const usable = usableByItem[it.id] || 0;
    const onOrder = onOrderByItem[it.id] || 0;
    const missing = Math.max(0, b.quantity - usable - onOrder);
    if (!missing) continue;
    const packs = packsFor(missing, it.pack_size);
    const cost = it.price == null ? null : round2(packs * it.price);
    const line = {
      kind: "calculat", bom_id: b.id, item_id: it.id, item: it, needed: b.quantity, usable, on_order: onOrder,
      missing, pack_size: Math.max(1, it.pack_size || 1), packs, unit_price: it.price, currency: it.currency, cost,
      status: "de_comandat",
    };
    if (b.needs_check) toVerify.push({ ...line, check_note: b.check_note || null });
    else lines.push(line);
  }
  return { lines, to_verify: toVerify };
}

// Totals per currency of lines that carry a cost; `unpriced` = lines without a price.
function totalsOf(lines) {
  const totals = {};
  let unpriced = 0;
  for (const l of lines) {
    if (l.cost == null) unpriced++;
    else addTotal(totals, l.currency || "USD", l.cost);
  }
  return { totals, unpriced };
}

module.exports = {
  DEFAULT_ROBOT, CATEGORIES, SOURCES, CONDITIONS, USABLE_CONDITIONS, FAB_STATUSES, ORDER_STATUSES, ORDER_TRANSITIONS,
  MAX_QUANTITY, keys, labelOf, packsFor, shoppingLines, totalsOf, round2,
};
