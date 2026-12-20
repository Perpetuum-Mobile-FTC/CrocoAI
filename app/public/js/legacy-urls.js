// Old Echipă / Documente URLs -> the one-page design (docs/design-echipa-documente.md). Pure: no imports, no DOM.
// Every link ever sent (notifications, WhatsApp, Acasă, bookmarks) keeps working; the page rewrites the address bar
// to the canonical form with history.replaceState.

// Member card sections (popup on /membri/:id?sectiune=...).
export const MEMBER_SECTIONS = ["profil", "rol", "grupuri", "documente", "comportamente", "actiuni"];
// Old profile tabs (/membri/:id?tab=...) -> section.
const MEMBER_TAB_SECTION = {
  info: "profil", parinti: "profil", prezenta: "profil", taskuri: "profil",
  integrare: "rol", documente: "documente", comportamente: "comportamente", avertismente: "comportamente",
};
// Full-width panels on /echipa?panou=...
export const PANELS = ["grupuri", "roluri"];
export const DOC_FILTER_VALUES = ["lipsa", "de_verificat", "respins", "complet"];

// -> { memberId, section, panel, select, cereri, docs, canonical } for an Echipă location, or null when the path is not
// Echipă's. `canonical` is the address the page should show (null = already canonical).
export function echipaState(pathname, search = "", hash = "") {
  const q = new URLSearchParams(search);
  const m = pathname.match(/^\/membri\/([^/]+)\/?$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const wanted = q.get("sectiune") || MEMBER_TAB_SECTION[q.get("tab")] || "";
    const section = MEMBER_SECTIONS.includes(wanted) ? wanted : "";
    const canonical = `/membri/${encodeURIComponent(id)}${section ? `?sectiune=${section}` : ""}`;
    return { memberId: id, section, panel: "", select: false, cereri: false, docs: "", canonical: canonical === pathname + search ? null : canonical };
  }
  if (pathname !== "/echipa" && pathname !== "/echipa/") return null;
  const tab = q.get("tab") || "";
  let panel = PANELS.includes(q.get("panou")) ? q.get("panou") : "";
  if (!panel) panel = tab === "grupuri" ? "grupuri" : tab === "roluri" || tab === "rolul-meu" ? "roluri" : "";
  const select = tab === "comportamente" || q.get("selectie") === "comportamente";
  const cereri = tab === "cereri" || hash === "#cereri";
  const docs = DOC_FILTER_VALUES.includes(q.get("documente")) ? q.get("documente") : "";
  let canonical = "/echipa";
  const params = new URLSearchParams();
  if (panel) params.set("panou", panel);
  if (select && !panel) params.set("selectie", "comportamente");
  if (docs) params.set("documente", docs);
  if (params.toString()) canonical += `?${params}`;
  if (cereri && !params.toString()) canonical += "#cereri";
  return { memberId: "", section: "", panel, select: select && !panel, cereri, docs, canonical: canonical === pathname + search + hash ? null : canonical };
}

// Old Documente tabs (/documente?tab=...) -> where they live now. `redirect` is a full in-app address (query and #fragment
// kept, so /documente?tab=regulament&q=art#art-5 -> /documente/regulament?q=art#art-5); `scroll` = id of a block on /documente.
export function documenteTarget(search = "", hash = "") {
  const q = new URLSearchParams(search);
  const tab = q.get("tab");
  q.delete("tab");
  const rest = q.toString() ? `?${q}` : "";
  if (tab === "regulament") return { redirect: `/documente/regulament${rest}${hash}`, scroll: "" };
  if (tab === "matrice") return { redirect: "/echipa?documente=de_verificat", scroll: "" };
  if (tab === "resurse") return { redirect: "", scroll: "resurse" };
  if (hash === "#resurse") return { redirect: "", scroll: "resurse" };
  return { redirect: "", scroll: "" };
}

// „De făcut” (/teme, docs/design-de-facut.md): one list; a row's popup is part of the address.
//   /teme/:id (temă)  ·  /teme?task=ID  ·  /teme?grup=BATCH_ID (reminder de grup)
// Old links: /teme?tab=taskuri|teme, /taskuri, /remindere, /teme?filtru=de-verificat -> a type / status filter of the list.
// -> { assignmentId, taskId, batchId, type, status, canonical } or null when the path is not this page's.
// `canonical` = the address to show (null = already canonical).
export function deFacutState(pathname, search = "") {
  const q = new URLSearchParams(search);
  const m = pathname.match(/^\/teme\/([^/]+)\/?$/);
  const legacyPath = pathname === "/taskuri" || pathname === "/remindere";
  if (!m && !legacyPath && pathname !== "/teme" && pathname !== "/teme/") return null;
  const tab = legacyPath ? "taskuri" : q.get("tab");
  const type = tab === "taskuri" ? "taskuri" : tab === "teme" ? "teme" : "";
  const status = q.get("filtru") === "de-verificat" ? "de_verificat" : "";
  const num = (v) => (/^\d+$/.test(v || "") ? v : "");
  const assignmentId = m ? decodeURIComponent(m[1]) : "";
  const taskId = assignmentId ? "" : num(q.get("task"));
  const batchId = assignmentId || taskId ? "" : num(q.get("grup"));
  const canonical = assignmentId ? `/teme/${encodeURIComponent(assignmentId)}` : taskId ? `/teme?task=${taskId}` : batchId ? `/teme?grup=${batchId}` : "/teme";
  return { assignmentId, taskId, batchId, type, status, canonical: canonical === pathname + search ? null : canonical };
}
