// Menu model (docs/design-meniu-v2.md §1): sections, their tabs and who sees them. Pure - no imports, no
// DOM - so the node tests can check it per role. No role lists: `user` is GET /api/auth/me, whose
// `permissions` (policy.UI_ACTIONS) and `meetings_section` come from policy.js; the server re-checks everything.
const all = () => true;
const may = (action) => (u) => !!(u.permissions && u.permissions[action]);
const leaders = may("members.manage"); // Admin, Cereri de rol
const managers = may("deadlines.manage"); // Admin → Termene
const meetings = (u) => !!u.meetings_section;

// `also`: other path prefixes that belong to the section (deep links kept from before).
export const SECTIONS = [
  { key: "acasa", label: "Acasă", path: "/", icon: "acasa", show: all },
  { key: "sedinte", label: "Ședințe", path: "/sedinte", icon: "sedinte", show: meetings, also: ["/prezenta/", "/scaneaza"],
    tabs: [{ key: "sedinte", label: "Ședințe", show: meetings }, { key: "prezenta", label: "Prezență", show: all }] },
  { key: "teme", label: "Teme", path: "/teme", icon: "teme", show: all,
    tabs: [{ key: "teme", label: "Teme", show: all }, { key: "taskuri", label: "Taskuri", show: all }] },
  { key: "calendar", label: "Calendar", path: "/calendar", icon: "calendar", show: all,
    tabs: [{ key: "calendar", label: "Calendar", show: all }, { key: "laborator", label: "Laborator", show: may("lab.view") }],
    moved: { postari: "/outreach?tab=postari" } }, // Postări -> Outreach (2026-12-19)
  { key: "echipa", label: "Echipă", path: "/echipa", icon: "membri", show: all, also: ["/membri/"],
    // Merged 2026-12-19: Cereri de înscriere sit on top of Membri (leaders, only when pending); Rolul meu + Roluri Non-Tehnic = Roluri.
    tabs: [{ key: "membri", label: "Membri", show: all }, { key: "grupuri", label: "Grupuri", show: all },
      { key: "roluri", label: "Roluri", show: (u) => may("nontech_roles.choose")(u) || may("nontech_roles.manage")(u) },
      { key: "comportamente", label: "Comportamente", show: may("behaviors.view_team") }],
    aliases: { cereri: "membri", "rolul-meu": "roluri" } },
  // Caiet de inginerie + Outreach (docs/design-caiet-outreach.md).
  { key: "outreach", label: "Outreach", path: "/outreach", icon: "outreach", show: all,
    tabs: [{ key: "evenimente", label: "Evenimente", show: all }, { key: "contacte", label: "Contacte STEM", show: all }, { key: "sponsori", label: "Sponsori", show: may("sponsors.view") },
      { key: "postari", label: "Postări", show: may("posts.view") }, { key: "poze", label: "Poze", show: all }] }, // Postări + Poze moved here (2026-12-19)
  { key: "documente", label: "Documente", path: "/documente", icon: "documente", show: all,
    tabs: [{ key: "documente", label: "Documente", show: all }, { key: "resurse", label: "Resurse", show: all }, { key: "regulament", label: "Regulament", show: all }],
    moved: { poze: "/outreach?tab=poze" } },
  { key: "inventar", label: "Inventar", path: "/inventar", icon: "inventar", show: may("inventory.view"), // docs/design-inventar.md
    tabs: [{ key: "stoc", label: "Stoc", show: all }, { key: "de-cumparat", label: "De cumpărat", show: all },
      { key: "din-poza", label: "Adaugă din poză", show: may("inventory.edit"), hidden: true }], // hidden: opened from the Stoc button
    aliases: { necesar: "de-cumparat" } },
  // Caiet de inginerie joined Portofoliu (2026-12-19): both are what the judges read.
  { key: "portofoliu", label: "Caiet & Portofoliu", path: "/portofoliu", icon: "portofoliu", show: all, also: ["/caiet"],
    tabs: [{ key: "caiet", label: "Caiet", show: all }, { key: "planificare", label: "Planificare", show: may("portfolio.view") },
      { key: "versiuni", label: "Versiuni", show: may("portfolio.view") }, { key: "interviu", label: "Interviu", show: may("portfolio.view") }] },
  { key: "buget", label: "Buget", path: "/buget", icon: "buget", show: may("budget.view") }, // docs/design-buget.md
  { key: "tehnic", label: "Tehnic", path: "/tehnic", icon: "tehnic", show: may("tech.view"), // docs/design-tehnic-3d.md
    tabs: [{ key: "robot", label: "Robot 3D", show: may("tech.view") }, { key: "simulari", label: "Simulări", show: may("tech.view") }] },
  { key: "chat", label: "Chat AI", path: "/chat", icon: "chat", show: all },
  { key: "admin", label: "Admin", path: "/admin", icon: "admin", show: managers, also: ["/statistici"],
    // Merged 2026-12-19: Admin = admin + Cereri de rol (leaders) + Termene (managers) on one page; Statistici moved here from the menu.
    tabs: [{ key: "admin", label: "Admin", show: managers }, { key: "statistici", label: "Statistici", show: may("stats.view") }],
    aliases: { "cereri-rol": "admin", termene: "admin" } },
];

export function visibleSections(user) {
  return SECTIONS.filter((s) => s.show(user));
}

// Tabs drawn in the tab bar (a `hidden` tab is reachable by its ?tab= link only).
export function visibleTabs(section, user) {
  return (section.tabs || []).filter((t) => t.show(user) && !t.hidden);
}

// The requested ?tab= (old keys go through `aliases`) if the user may see it, otherwise the first visible tab (null if none).
export function activeTab(section, user, requested) {
  const key = (section.aliases && section.aliases[requested]) || requested;
  const hit = (section.tabs || []).find((t) => t.key === key && t.show(user));
  const tabs = visibleTabs(section, user);
  return hit ? hit.key : (tabs[0] ? tabs[0].key : null);
}

// Phone bottom bar (4 items + „Mai mult”): leadership (those who see Ședințe) vs. members.
export function bottomKeys(user) {
  return meetings(user) ? ["acasa", "sedinte", "teme", "chat"] : ["acasa", "teme", "calendar", "chat"];
}

// Which section a path belongs to (nav highlighting).
export function sectionForPath(path) {
  if (path === "/" || path === "/anunturi") return "acasa";
  const s = SECTIONS.find((x) => x.path !== "/" && (path === x.path || path.startsWith(x.path + "/") || (x.also || []).some((p) => path.startsWith(p))));
  return s ? s.key : null;
}
