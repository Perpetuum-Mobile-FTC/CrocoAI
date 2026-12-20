// Echipă list model (docs/design-echipa-documente.md): search, filters, sort and document state of the people list.
// Pure - no imports, no DOM - so the node tests can run it. Every field is optional: a filter or sort exists only
// when the viewer's rows carry the data behind it (the page asks `availableSorts` / `has*`, never a role list).

// "Ștefan Țicu" -> "stefan ticu": diacritics and case do not matter in search.
export const fold = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const DEPT_ORDER = ["tehnic", "non-tehnic", "ambele"];

// Counts of a member's documents by state. `state` = what needs attention first (same order as the server's
// services/documents.js summarize): respins > lipsa > de_verificat > complet.
export function docCounts(statuses) {
  const c = { total: statuses.length, lipsa: 0, de_verificat: 0, aprobat: 0, respins: 0 };
  for (const s of statuses) {
    if (s === "lipsa") c.lipsa++; else if (s === "incarcat") c.de_verificat++; else if (s === "aprobat") c.aprobat++; else if (s === "respins") c.respins++;
  }
  c.state = c.respins ? "respins" : c.lipsa ? "lipsa" : c.de_verificat ? "de_verificat" : "complet";
  return c;
}
// From GET /api/documents/me (the viewer's own required documents).
export const docCountsOfMine = (docs) => docCounts(docs.map((d) => (d.document ? d.document.status : "lipsa")));

export const DOC_STATE_LABELS = { lipsa: "Lipsă", de_verificat: "De verificat", respins: "Respinse", complet: "Complete" };

// Pill text of one row: the most urgent thing first, with the number.
export function docPill(c) {
  if (!c || !c.total) return null;
  if (c.state === "respins") return { cls: "badge-danger", text: `${c.respins} ${c.respins === 1 ? "respins" : "respinse"}` };
  if (c.state === "lipsa") return { cls: "badge-warn", text: `${c.lipsa} lipsă` };
  if (c.state === "de_verificat") return { cls: "", text: `${c.de_verificat} de verificat` };
  return { cls: "badge-ok", text: "Complete" };
}
export const docBreakdown = (c) => `${c.aprobat} aprobate din ${c.total}${c.lipsa ? `, ${c.lipsa} lipsă` : ""}${c.de_verificat ? `, ${c.de_verificat} de verificat` : ""}${c.respins ? `, ${c.respins} respinse` : ""}`;

function matchesDocs(c, want) {
  if (!c || !c.total) return false;
  if (want === "complet") return c.state === "complet";
  return c[want] > 0; // lipsa | de_verificat | respins
}

// A term of 2+ digits (optionally with +) is a phone fragment: +40 / a leading 0 do not matter, so 0744555xxx
// finds the stored 40744555xxx.
function phoneNeedle(term) {
  if (!/^\+?[\d.-]{2,}$/.test(term)) return null;
  const d = term.replace(/\D/g, "");
  return term.startsWith("+") ? d.replace(/^40/, "") : d.replace(/^0/, "");
}

// Search over name + (when the row has them) username, class and phone. Every word must match something.
export function matchesQuery(p, q) {
  const terms = fold(q).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const text = [p.name, p.username, p.class].map(fold).filter(Boolean);
  const phone = String(p.phone || "").replace(/\D/g, "");
  return terms.every((t) => {
    if (text.some((h) => h.includes(t))) return true;
    const needle = phoneNeedle(t);
    return needle !== null && !!phone && phone.includes(needle);
  });
}

// Default view hides the ones who left; "toate" shows everybody.
export function matchesStatus(p, status) {
  if (!status) return p.status !== "iesit";
  if (status === "toate") return true;
  return p.status === status;
}

export function filterPeople(people, f) {
  return people.filter((p) =>
    matchesQuery(p, f.q || "") &&
    (!f.dept || p.department === f.dept) &&
    (!f.nt || (f.nt === "_none" ? !p.nt : !!p.nt && p.nt.team_key === f.nt)) &&
    (!f.role || p.role === f.role) &&
    matchesStatus(p, f.status || "") &&
    (!f.docs || matchesDocs(p.docs, f.docs)));
}

const byName = (a, b) => String(a.name).localeCompare(String(b.name), "ro");
const idx = (list, v) => { const i = list.indexOf(v); return i < 0 ? list.length : i; };
const SORTS = {
  nume: byName,
  departament: (a, b) => idx(DEPT_ORDER, a.department) - idx(DEPT_ORDER, b.department) || byName(a, b),
  echipa: (a, b) => (a.nt ? 0 : 1) - (b.nt ? 0 : 1) || String(a.nt ? a.nt.team_label : "").localeCompare(String(b.nt ? b.nt.team_label : ""), "ro") || byName(a, b),
  rol: (a, b, order) => idx(order, a.role) - idx(order, b.role) || byName(a, b),
  activitate: (a, b) => String(b.last_seen_at || "").localeCompare(String(a.last_seen_at || "")) || byName(a, b), // most recent first, never seen last
  documente: (a, b) => ratio(a.docs) - ratio(b.docs) || byName(a, b), // least complete first
  comportamente: (a, b) => (b.bh ? b.bh.negativ : -1) - (a.bh ? a.bh.negativ : -1) || (b.bh ? b.bh.pozitiv : 0) - (a.bh ? a.bh.pozitiv : 0) || byName(a, b),
};
const ratio = (c) => (c && c.total ? c.aprobat / c.total : 2); // no data: after everybody
// `roleOrder`: role keys in display order (the page passes the keys of ROLE_NAMES - no second role list here).
export function sortPeople(people, key, roleOrder = []) {
  const cmp = SORTS[key] || byName;
  return [...people].sort((a, b) => cmp(a, b, roleOrder));
}

// Sort options this viewer can use: only those whose data is in the rows.
export function availableSorts(people) {
  const some = (fn) => people.some(fn);
  const out = [["nume", "Nume (A–Z)"], ["departament", "Departament"]];
  if (some((p) => p.nt)) out.push(["echipa", "Echipa Non-Tehnic"]);
  out.push(["rol", "Rol"]);
  if (some((p) => "last_seen_at" in p)) out.push(["activitate", "Ultima activitate"]);
  if (some((p) => p.docs)) out.push(["documente", "Documente (cele mai incomplete întâi)"]);
  if (some((p) => p.bh)) out.push(["comportamente", "Comportamente (negative întâi)"]);
  return out;
}

export const STATUS_OPTIONS = [
  ["", "Toți, fără cei ieșiți"], ["activ", "Activ"], ["pauza", "În pauză"], ["alumni", "Alumni"], ["iesit", "Ieșit"], ["toate", "Toți, inclusiv ieșiții"],
];

export const countLabel = (n) => (n === 1 ? "1 persoană" : `${n} persoane`);
