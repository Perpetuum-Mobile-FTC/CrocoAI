// Caiet list model: which filters count as "active", what the address means. Pure - no imports, no DOM - so the node tests
// can run it. The search box is not a filter (it stays visible); the rest sit behind the „Filtre” button.
export const FILTER_KEYS = ["subsystem", "award", "type", "author_id", "from", "to"];
export const LIST_URL = "/portofoliu?tab=caiet";

export const activeCount = (state) => FILTER_KEYS.filter((k) => state[k]).length;

// All filters cleared, the search text kept.
export function clearedFilters(state) {
  const out = { ...state };
  for (const k of FILTER_KEYS) out[k] = "";
  return out;
}

export const filtersLabel = (n) => (n ? `Filtre (${n})` : "Filtre");

// -> { entryId } for /caiet/:id (the entry popup), { list: true } for the list addresses (/caiet, /portofoliu?tab=caiet or no
// tab), null for any other page (the router mounts it).
export function caietLocation(pathname, search = "") {
  const m = pathname.match(/^\/caiet\/([^/]+)\/?$/);
  if (m) return { entryId: decodeURIComponent(m[1]) };
  if (pathname === "/caiet" || pathname === "/caiet/") return { list: true };
  if (pathname === "/portofoliu" || pathname === "/portofoliu/") {
    const tab = new URLSearchParams(search).get("tab");
    if (!tab || tab === "caiet") return { list: true };
  }
  return null;
}
