// Admin „De aprobat” model (public/js/admin-model.js): groups, counts, no duplicates.
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { pathToFileURL } = require("url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "public", "js", "admin-model.js")).href);

test("buildPending: role requests and WhatsApp proposals inline, the other decisions as link rows, total = sum", async () => {
  const M = await load();
  const p = M.buildPending({
    roles: [{ id: 1 }, { id: 2 }],
    wa: [{ id: 5, can_decide: true }],
    review: [
      { key: "roluri", label: "cereri de rol", count: 2, link: "/admin?tab=cereri-rol" },
      { key: "inscrieri", label: "cerere de înscriere", count: 1, link: "/echipa?tab=cereri" },
      { key: "motivari", label: "cereri de motivare", count: 3, link: "/sedinte?tab=prezenta" },
      { key: "predari", label: "predări de verificat", count: 0, link: "/teme" },
    ],
  });
  assert.deepEqual(p.groups.map((g) => [g.key, g.count, g.inline]), [["roluri", 2, true], ["wa", 1, true], ["inscrieri", 1, false], ["motivari", 3, false]]);
  assert.equal(p.total, 7);
  assert.equal(p.groups.find((g) => g.key === "inscrieri").link, "/echipa?tab=cereri");
  assert.equal(M.countText(p.groups[3]), "3 cereri de motivare");
});

test("buildPending: no duplicate of the role requests; if they could not be loaded the server's link row stands in", async () => {
  const M = await load();
  const review = [{ key: "roluri", label: "cereri de rol", count: 2, link: "/admin?tab=cereri-rol" }];
  assert.deepEqual(M.buildPending({ roles: [{}, {}], review }).groups.map((g) => g.key), ["roluri"]);
  assert.equal(M.buildPending({ roles: [{}, {}], review }).groups[0].inline, true);
  const fallback = M.buildPending({ roles: null, review }).groups;
  assert.deepEqual(fallback.map((g) => [g.key, g.inline]), [["roluri", false]]);
});

test("buildPending: nothing waiting -> no groups, total 0 (the page shows one short line)", async () => {
  const M = await load();
  assert.deepEqual(M.buildPending({}), { groups: [], total: 0 });
  assert.deepEqual(M.buildPending({ roles: [], wa: [], review: [] }), { groups: [], total: 0 });
});

test("night reading list keeps only what is decided; proposals live under De aprobat", async () => {
  const M = await load();
  const items = [{ id: 1, can_decide: true }, { id: 2, can_decide: false }, { id: 3, can_decide: false, can_undo: true }];
  assert.deepEqual(M.decidedWaItems(items).map((i) => i.id), [2, 3]);
  assert.deepEqual(M.proposedWaItems(items).map((i) => i.id), [1]);
});
