// Caiet list model (public/js/caiet-model.js): active filter count, clearing, what an address means.
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { pathToFileURL } = require("url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "public", "js", "caiet-model.js")).href);

test("activeCount ignores the search text; clearedFilters keeps it", async () => {
  const M = await load();
  const s = { subsystem: "intake", award: "", type: "test", author_id: "", from: "2026-11-01", to: "", q: "senzor" };
  assert.equal(M.activeCount(s), 3);
  assert.equal(M.activeCount({ ...s, q: "" }), 3);
  const c = M.clearedFilters(s);
  assert.equal(M.activeCount(c), 0);
  assert.equal(c.q, "senzor");
  assert.equal(M.filtersLabel(0), "Filtre");
  assert.equal(M.filtersLabel(3), "Filtre (3)");
});

test("caietLocation: /caiet/:id is the entry popup, the list addresses are the list, other pages are not Caiet's", async () => {
  const M = await load();
  assert.deepEqual(M.caietLocation("/caiet/12"), { entryId: "12" });
  assert.deepEqual(M.caietLocation("/caiet/12/"), { entryId: "12" });
  assert.deepEqual(M.caietLocation("/caiet"), { list: true });
  assert.deepEqual(M.caietLocation("/portofoliu", "?tab=caiet"), { list: true });
  assert.deepEqual(M.caietLocation("/portofoliu", ""), { list: true });
  assert.equal(M.caietLocation("/portofoliu", "?tab=planificare"), null);
  assert.equal(M.caietLocation("/teme"), null);
  assert.equal(M.LIST_URL, "/portofoliu?tab=caiet");
});
