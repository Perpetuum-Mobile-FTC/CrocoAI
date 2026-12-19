// AI tools for Inventar (docs/design-inventar.md §7): read-only wrappers over services/inventory with `actor` bound.
// Adding parts from a photo is not a tool: the image arrives through /wa/media (services/inventory-photo.js).
const inventory = require("../services/inventory");
const inv = require("../domain/inventory");

const MAX = 25;
const money = (totals) => Object.entries(totals).map(([c, v]) => `${v.toFixed(2)} ${c}`).join(" + ") || "0";
const cond = (k) => inv.labelOf(inv.CONDITIONS, k).toLowerCase();

// Same text for the tool and for the parity test (test/inventory.test.js builds it from GET /api/inventory).
function formatStock(items) {
  if (!items.length) return "Nu am găsit nicio piesă pentru cererea asta în inventar.";
  const lines = items.slice(0, MAX).map((i) => {
    const where = i.stock.map((s) => `${s.quantity} ${cond(s.condition)}${s.location ? ` @ ${s.location}` : ""}`).join("; ");
    return `- ${i.name}${i.sku ? ` (${i.sku})` : ""}: ${i.total} buc.${where ? ` [${where}]` : ""}`;
  });
  if (items.length > MAX) lines.push(`(+${items.length - MAX} piese; restrânge căutarea)`);
  return lines.join("\n");
}

function formatShopping(s) {
  const head = `De cumpărat pentru robotul ${s.robot}: ${s.count} poziții · ~${money(s.totals)}${s.unpriced ? ` (+${s.unpriced} fără preț)` : ""}.`;
  const lines = s.lines.slice(0, MAX).map((l) => (l.kind === "calculat"
    ? `- ${l.item.name}${l.item.sku ? ` (${l.item.sku})` : ""}: ${l.packs} ${l.pack_size > 1 ? `${l.packs === 1 ? "pachet" : "pachete"} × ${l.pack_size}` : "buc."} (lipsesc ${l.missing})${l.cost != null ? ` ≈ ${l.cost.toFixed(2)} ${l.currency}` : ""}`
    : `- ${l.description}${l.quantity != null ? `: ${l.quantity}${l.unit ? ` ${l.unit}` : ""}` : ""}${l.cost != null ? ` ≈ ${l.cost.toFixed(2)} ${l.currency}` : ""}`));
  const verify = s.to_verify.length ? [`De verificat (nu sunt în totaluri): ${s.to_verify.map((l) => l.item.name).join(", ")}.`] : [];
  const ordered = s.ordered.length ? [`Comandate, încă neprimite: ${s.ordered.map((o) => o.description).join(", ")}.`] : [];
  return [head, ...lines, ...verify, ...ordered].join("\n");
}

function build({ tool, z, safe, actor }) {
  return [
    tool(
      "stoc_inventar",
      "Caută în inventarul de piese al echipei (goBILDA, REV etc.): câte bucăți avem, unde sunt și în ce stare. " +
        `Ambele câmpuri sunt opționale. Categorii: ${inv.CATEGORIES.map((c) => `${c.key} (${c.label})`).join(", ")}.`,
      { cautare: z.string().optional(), categorie: z.string().optional() },
      safe(({ cautare, categorie }) => formatStock(inventory.list(actor, { q: cautare, category: categorie })))
    ),
    tool(
      "de_cumparat",
      "Lista „De cumpărat” pentru robot: ce piese lipsesc față de necesar (rotunjit la pachete), costul estimat și consumabilele. " +
        `robot = versiunea (implicit ${inv.DEFAULT_ROBOT}).`,
      { robot: z.string().optional() },
      safe(({ robot }) => formatShopping(inventory.shopping(actor, { robot })))
    ),
  ];
}

module.exports = { build, formatStock, formatShopping };
