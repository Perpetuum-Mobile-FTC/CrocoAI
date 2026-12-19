#!/usr/bin/env node
// Re-imports knowledge/inventar/seed-v6.1.json into the app DB (docs/design-inventar.md §8). Idempotent: adds only
// what is missing (new catalog items, BOM lines, manual lines; initial stock only for never-seeded items).
// Migration 038 already runs it once. Usage (container): node scripts/import-inventory-seed.js [seed.json]
const db = require("../src/db");
const seed = require("../src/db/migrations/038_inventory"); // the import lives in the migration (builtins only)

const data = seed.loadSeed(process.argv[2] || undefined);
const counts = db.transaction(() => seed.applySeed(db, data))();
console.log(`[inventar] import: ${JSON.stringify(counts)}`);
