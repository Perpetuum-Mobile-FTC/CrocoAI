// Admin „De aprobat”: what waits for THIS person's decision, as groups with counts. Pure - no imports, no DOM - so the node
// tests can run it. The three sources are what the server already returns for the viewer (nothing is decided here):
//   roles  = GET /api/admin/role-requests   (null: the viewer decides none / could not load)
//   wa     = proposals of the nightly WhatsApp reading, items with `can_decide` (null: not the viewer's)
//   review = GET /api/home/review `items`  ({ key, label, count, link }: predări, motivări, cereri de înscriere, ...)
// A role request that is decided inline (roles != null) is not repeated as a link row from `review`.

export function buildPending({ roles = null, wa = null, review = [] } = {}) {
  const groups = [];
  if (roles && roles.length) groups.push({ key: "roluri", label: "Cereri de rol", count: roles.length, inline: true });
  if (wa && wa.length) groups.push({ key: "wa", label: "Propuneri din grupurile WhatsApp", count: wa.length, inline: true });
  for (const it of review || []) {
    if (!it.count) continue;
    if (it.key === "roluri" && roles) continue;
    groups.push({ key: it.key, label: it.label, count: it.count, link: it.link, inline: false });
  }
  return { groups, total: groups.reduce((n, g) => n + g.count, 0) };
}

// Items of the night reading that are NOT waiting for a decision (those are shown under „De aprobat”): added automatically,
// cancelled, kept, approved, dismissed.
export const decidedWaItems = (items) => items.filter((i) => !i.can_decide);
export const proposedWaItems = (items) => items.filter((i) => i.can_decide);

// "3 cereri de înscriere" (the server's label is already singular/plural for the count).
export const countText = (g) => `${g.count} ${g.label}`;
