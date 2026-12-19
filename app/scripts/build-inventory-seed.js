#!/usr/bin/env node
// Builds app/knowledge/inventar/seed-v6.1.json (docs/design-inventar.md §8) from the robot CAD project
// (project.json placements + parts/<part>/meta.json) plus the hand-copied PLEX invoice stock and consumables below.
// Run locally, then commit the JSON:   node scripts/build-inventory-seed.js ~/Claude/proiecte-3d/robot-ftc-2026-v5
const fs = require("fs");
const path = require("path");

const ROBOT = "v6.1";
const cadDir = process.argv[2];
if (!cadDir) { console.error("usage: build-inventory-seed.js <robot-ftc-2026-v5 dir>"); process.exit(1); }
const OUT = path.join(__dirname, "..", "knowledge", "inventar", `seed-${ROBOT}.json`);

const IGNORE = new Set(["bila-polen"]); // game element, not part of the robot

function categoryOf(key) {
  if (/^gb-motor-|^gb-axon/.test(key)) return "motoare";
  if (/^gb-(bevel|pinion|fulie|hyper-hub|rulment|ax-rex)/.test(key)) return "transmisie";
  if (/^am-|^gb-(mecanum|gecko)/.test(key)) return "roti";
  if (/^gb-(bloc|distantier)/.test(key)) return "structura";
  if (/^gb-(pinpoint|odometrie)|^rev-color/.test(key)) return "senzori";
  if (/^gb-(baterie|floodgate|pdb|servo-injector|led)|^rev-/.test(key)) return "electronica";
  if (/^curea-/.test(key)) return "curele";
  if (/^(cnc|p)-/.test(key)) return "fabricate";
  return "altele";
}

// Shafts the CAD marks as cut from bars already in stock: fabricated, never bought. (72 / 52 mm exist as such.)
const CUT_FROM_STOCK = new Set(["gb-ax-rex-104", "gb-ax-rex-116", "gb-ax-rex-83"]);

// Display names for parts whose meta name is just the file key.
const NAMES = {
  "cnc-placa-exterioara": "Placă exterioară",
  "cnc-placa-jos": "Placă de jos",
  "cnc-placa-laterala": "Placă laterală",
  "cnc-traversa": "Traversă",
  "p-magazie": "Magazie bile",
};

// Corrections to meta.json (per-set prices, the right SKU to buy).
const OVERRIDES = {
  "gb-mecanum-104": { pack_size: 4, price: 189.99, notes: "Set de 4 roți = 189.99 USD (BOM-ul numără roțile)." },
  "gb-odometrie-swingarm": {
    sku: "3110-0001-0001", name: "Swingarm Odometry Pod (8mm REX)", price: 99.99, pack_size: 1,
    notes: "Pod individual. Pachetul 3203-3110-0001 (2 pod-uri + Pinpoint, 279.99) aduce un Pinpoint de care nu e nevoie.",
  },
  "am-stealth-4": { price: null },
};

// Not on the PLEX invoice: flagged „de verificat” instead of silently bought or omitted.
const NEEDS_CHECK = {
  "rev-control-hub": "Nu apare pe factura PLEX — de verificat dacă echipa are deja un Control Hub.",
  "rev-expansion-hub": "Nu apare pe factura PLEX — de verificat dacă echipa are deja un Expansion Hub.",
};

// Catalog items that exist only in stock (not in the CAD).
const EXTRA_ITEMS = [
  { key: "inv-miter-30", sku: "2315-4008-0030", name: "Miter Gear MOD 1 (8mm REX, 30T)", vendor: "goBILDA", category: "transmisie" },
  { key: "inv-servo-gear-20", name: "Pinion MOD 0.8 pentru servo (25T spline), 20T", vendor: "goBILDA", category: "transmisie" },
  { key: "inv-servo-gear-30", name: "Pinion MOD 0.8 pentru servo (25T spline), 30T", vendor: "goBILDA", category: "transmisie" },
  { key: "inv-servo-gear-40", name: "Pinion MOD 0.8 pentru servo (25T spline), 40T", vendor: "goBILDA", category: "transmisie" },
  { key: "inv-hub-gear-48", name: "Roată dințată MOD 0.8 48T cu hub (14 mm)", vendor: "goBILDA", category: "transmisie" },
  { key: "inv-ax-rex-312", name: "Ax 8mm REX cu e-clip, 312 mm", vendor: "goBILDA", category: "transmisie", notes: "Din el se taie axele de 108 și 116 mm." },
  { key: "inv-ax-rex-240", name: "Ax 8mm REX cu e-clip, 240 mm", vendor: "goBILDA", category: "transmisie" },
  { key: "inv-ax-rex-168", name: "Ax 8mm REX cu e-clip, 168 mm", vendor: "goBILDA", category: "transmisie", notes: "2 bucăți se taie în două pentru axele roților (83 mm)." },
  { key: "inv-ax-al-26", name: "Ax aluminiu 26 mm", vendor: "goBILDA", category: "transmisie" },
  { key: "inv-intake-roller-16", name: "Roată intake 16 mm, 30A (pachet de 8)", vendor: "goBILDA", category: "roti", pack_size: 8 },
  { key: "inv-omni-32", name: "Roată omni 32 mm", vendor: "goBILDA", category: "roti" },
  { key: "inv-stealth-3", sku: "am-4716", name: "AndyMark Stealth Wheel 3 in, 35A", vendor: "AndyMark", category: "roti" },
  { key: "inv-distantier-03", name: "Distanțier M4 6 mm OD, 3 mm", vendor: "goBILDA", category: "structura" },
  { key: "inv-distantier-40", name: "Distanțier M4 6 mm OD, 40 mm", vendor: "goBILDA", category: "structura" },
  { key: "inv-distantier-42", name: "Distanțier M4 6 mm OD, 42 mm", vendor: "goBILDA", category: "structura" },
  { key: "inv-distantier-rex-16", name: "Distanțier 8mm REX, 16 mm", vendor: "goBILDA", category: "structura" },
  { key: "inv-distantier-rex-43", name: "Distanțier 8mm REX, 43 mm", vendor: "goBILDA", category: "structura" },
  { key: "inv-distantier-otel-95", name: "Distanțier oțel hex M4, 95 mm", vendor: "goBILDA", category: "structura" },
  { key: "inv-gusset-2-1", name: "Gusseted Angle (2-1)", vendor: "goBILDA", category: "structura" },
  { key: "inv-quad-block-43-2", name: "Quad Block Pattern Mount (43-2)", vendor: "goBILDA", category: "structura" },
  { key: "inv-blinkin", name: "REV Blinkin LED Driver", vendor: "REV Robotics", category: "electronica" },
  { key: "inv-led-strip", name: "Bandă LED 12 V, 5 m", vendor: "generic", category: "electronica" },
];

const INVOICE = "Factura PLEX-20260384 din 13.02.2026 (cantitate cumpărată, neverificată).";
// [item key, quantity in pieces, note?]
const STOCK = [
  ["gb-motor-1620", 2], ["gb-motor-6000", 2], ["gb-motor-1150", 4],
  ["gb-bevel-2-1", 4], ["inv-miter-30", 2],
  ["gb-pinion-08-20", 4], ["gb-pinion-08-30", 6], ["gb-pinion-08-40", 1],
  ["inv-servo-gear-20", 2], ["inv-servo-gear-30", 2], ["inv-servo-gear-40", 1], ["inv-hub-gear-48", 1],
  ["inv-ax-rex-312", 4], ["inv-ax-rex-240", 1], ["inv-ax-rex-168", 2], ["gb-ax-rex-72", 4], ["gb-ax-rex-52", 6], ["inv-ax-al-26", 4],
  ["gb-hyper-hub", 1, "Sonic Hub 8mm REX, socotit ca Hyper Hub — DE VERIFICAT tiparul de 16 mm."],
  ["gb-gecko-48", 22], ["inv-intake-roller-16", 128, "16 pachete × 8."], ["inv-omni-32", 1],
  ["am-stealth-4", 2], ["inv-stealth-3", 2],
  ["inv-distantier-03", 4], ["gb-distantier-20", 8], ["gb-distantier-32", 24], ["inv-distantier-40", 4], ["inv-distantier-42", 4],
  ["inv-distantier-rex-16", 4], ["inv-distantier-rex-43", 4], ["gb-distantier-rex-88", 8], ["inv-distantier-otel-95", 10],
  ["gb-bloc-1-2", 36, "Pe factură: „Dual block mount 2-1”."], ["gb-bloc-1-1", 24], ["inv-gusset-2-1", 10], ["inv-quad-block-43-2", 2],
  ["gb-pinpoint-v2", 1], ["gb-baterie", 6], ["gb-led-rgb", 2], ["inv-blinkin", 1], ["inv-led-strip", 1], ["rev-color-v3", 3],
  ["gb-servo-injector", 1], ["gb-pdb-xt30", 1],
];
const OTHER_STOCK = [
  ["gb-axon-max", 3, "Axon Mk1 (nu MAX MK2) — 3 servouri confirmate de Luca, nu sunt pe factura PLEX.", "la Luca"],
];

const CONSUMABLES = [
  ["uhmw", "Bandă UHMW-PE autoadezivă (obligatorie)", "Pe rampele intake (stânga/dreapta): fața de sus și peretele."],
  ["petg", "Filament PETG", "Majoritatea pieselor printate: suporturi, ghidaje, rampe, magazie, tub lift."],
  ["tpu", "Filament TPU 95A", "Paletele elicoidale ale intake-ului (stânga/dreapta)."],
  ["placf", "Filament PLA-CF", "Fuliile GT2 printate (4 pereți, umplere 100%) și bucșele REX → hex."],
  ["pla", "Filament PLA roșu, albastru și alb", "Plăcuțele cu numărul echipei: 2 roșii + 2 albastre, cifre albe."],
  ["al6061", "Aluminiu 6061, tablă 5 mm", "Pentru cele 19 plăci CNC ale robotului."],
  ["m4", "Șuruburi M4 + piulițe autoblocante M4", null],
  ["m3", "Șuruburi M3", "Plăcuțele cu numărul echipei."],
  ["pollen", "Bile de joc POLLEN (AndyMark am-5851)", "Pentru teste."],
  ["nectar", "Bile de joc NECTAR (AndyMark am-5852)", "Pentru teste."],
];

function main() {
  const project = JSON.parse(fs.readFileSync(path.join(cadDir, "project.json"), "utf8"));
  const counts = {};
  for (const p of project.placements) counts[p.part] = (counts[p.part] || 0) + 1;

  const items = [];
  const bom = [];
  for (const key of fs.readdirSync(path.join(cadDir, "parts")).sort()) {
    if (IGNORE.has(key)) continue;
    const metaPath = path.join(cadDir, "parts", key, "meta.json");
    if (!fs.existsSync(metaPath)) continue;
    const m = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    const source = CUT_FROM_STOCK.has(key) ? "din_stoc" : { bought: "cumparat", cnc: "cnc", printed: "printat" }[m.kind] || "cumparat";
    const pack = /(\d+)\s*Pack/i.exec(m.name || "");
    const item = {
      key, sku: m.sku || null, name: NAMES[key] || m.name || key, vendor: m.vendor || null, category: categoryOf(key), source,
      material: m.material || null, pack_size: pack ? Number(pack[1]) : 1,
      price: source === "cumparat" && m.price ? m.price : null, currency: m.currency || "USD",
      notes: [m.note, source === "cnc" && !m.note ? "Al 6061 5 mm" : null].filter(Boolean).join(" ") || null,
      ...(OVERRIDES[key] || {}),
    };
    items.push(item);
    if (counts[key]) {
      bom.push({ item: key, quantity: counts[key], ...(NEEDS_CHECK[key] ? { needs_check: true, check_note: NEEDS_CHECK[key] } : {}) });
    }
  }
  for (const e of EXTRA_ITEMS) items.push({ sku: null, vendor: null, source: "cumparat", material: null, pack_size: 1, price: null, currency: "USD", notes: null, ...e });

  const known = new Set(items.map((i) => i.key));
  const stock = [
    ...STOCK.map(([item, quantity, note]) => ({ item, quantity, condition: "neverificat", location: null, notes: [note, INVOICE].filter(Boolean).join(" ") })),
    ...OTHER_STOCK.map(([item, quantity, notes, location]) => ({ item, quantity, condition: "neverificat", location, notes })),
  ];
  for (const s of stock) if (!known.has(s.item)) throw new Error(`stock for unknown item ${s.item}`);

  const orders = CONSUMABLES.map(([k, description, notes]) => ({ seed_key: `${ROBOT}-consumabil-${k}`, robot: ROBOT, description, notes }));

  const out = {
    robot: ROBOT,
    sources: [
      `CAD: ${project.name} (project.json, ${project.placements.length} plasări) + parts/*/meta.json`,
      "Stoc: factura PLEX Robotics PLEX-20260384 din 13.02.2026 (robot-ftc-2026/memory/inventar-sezon-trecut.md)",
    ],
    items, bom, stock, orders,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
  console.log(`wrote ${OUT}: ${items.length} items, ${bom.length} BOM lines, ${stock.length} stock entries, ${orders.length} manual lines`);
}

main();
