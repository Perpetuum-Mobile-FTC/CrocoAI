// The ONLY catalog of the Non-Tehnic department's teams and roles (docs/design-roluri-nontehnic.md, reorganizarea
// din 19.12.2026). Pure data. Rows store the keys: never delete or reuse a key, set `retired: true` instead.
// `awards`: the FTC judged awards the role feeds (shown to the members as „Premiu”).
const TEAMS = [
  {
    key: "parteneriate", label: "Parteneriate & Finanțare", about: "Fundraising: sponsori, parteneri, mentori.",
    roles: [
      { key: "coord_parteneriate", label: "Coordonator parteneriate", does: "Ține lista de sponsori, ofertele și contractele (v2).",
        deliverable: "Tabelul sponsorilor la zi + bugetul sezonului", awards: ["Sustain"] },
      { key: "prospectare", label: "Prospectare & contact", does: "Caută firme, trimite emailuri, sună și stabilește întâlniri.",
        deliverable: "Minimum 10 firme contactate pe săptămână", awards: ["Sustain"] },
      { key: "relatia_parteneri", label: "Relația cu partenerii", does: "Mulțumiri, plachete, postări și raportul de final pentru parteneri.",
        deliverable: "Pachetul de beneficii livrat fiecărui partener", awards: ["Sustain"] },
      { key: "mentori_stem", label: "Mentori & experți STEM", does: "Găsește ingineri, profesori și firme tehnice; organizează vizite și sesiuni.",
        deliverable: "Lista contactelor STEM + ce am învățat de la ei", awards: ["Connect"] },
    ],
  },
  {
    key: "media", label: "Media & Brand", about: "Imaginea echipei: social media, foto-video, design.",
    roles: [
      { key: "social_media", label: "Social media", does: "Face calendarul de postări pe Instagram, TikTok și Facebook.",
        deliverable: "3 postări pe săptămână", awards: ["Reach"] },
      { key: "foto_video", label: "Foto-video", does: "Filmează și fotografiază construcția, testele și evenimentele.",
        deliverable: "Arhivă de poze datate + videoclipul Compass de 60 s", awards: ["Reach", "Compass"] },
      { key: "design_grafic", label: "Design grafic", does: "Brandul echipei, bannerul din pit, flyere, layoutul portofoliului.",
        deliverable: "Șablonul de pagină al portofoliului", awards: ["Think"] },
    ],
  },
  {
    key: "documentare", label: "Documentare & Portofoliu", about: "Portofoliul de inginerie și pregătirea pentru juriu.",
    roles: [
      { key: "editor_portofoliu", label: "Editor portofoliu", does: "Coordonează portofoliul: termene, versiuni, regulile A201.",
        deliverable: "Cele 15 pagini ale portofoliului", awards: ["Think", "Inspire"] },
      { key: "redactor_tehnic", label: "Redactor tehnic", does: "Face interviuri cu Tehnicul și transformă CAD-ul, simulările și codul în pagini.",
        deliverable: "Paginile tehnice ale portofoliului", awards: ["Design", "Innovate", "Control"] },
      { key: "caiet_inginerie", label: "Caiet de inginerie & dovezi", does: "Ține jurnalul zilnic al echipei, cu poze și date.",
        deliverable: "Jurnalul zilnic, la zi", awards: ["Think"] },
      { key: "pregatire_interviu", label: "Pregătire interviu", does: "Organizează repetiții cronometrate pentru interviul cu juriul.",
        deliverable: "3 repetiții înainte de Regională", awards: ["Toate premiile"] },
    ],
  },
  {
    key: "outreach", label: "Outreach & Comunitate", about: "Impactul echipei în comunitate.",
    roles: [
      { key: "coord_outreach", label: "Coordonator outreach", does: "Face planul de outreach: obiective și strategie.",
        deliverable: "Planul de outreach", awards: ["Reach (criteriul 1)"] },
      { key: "organizator_evenimente", label: "Organizator evenimente", does: "Demo-uri, ateliere, mentorat pentru echipa FLL Crocorobo.",
        deliverable: "Minimum 2 evenimente până la Regională", awards: ["Reach"] },
      { key: "metrici_recrutare", label: "Metrici & recrutare", does: "Numără oamenii ajunși și echipele, voluntarii și mentorii noi.",
        deliverable: "Tabelul de impact", awards: ["Reach (criteriul 2)"] },
    ],
  },
];

// Area leads („Responsabil …”): appointed by the head inside a team; they organize the team's members on that area
// (★ in the team's group -> teme; tasks for the team's members). Add an area here to offer it; keys stay forever.
const AREAS = [
  { key: "tiktok", team: "media", label: "Responsabil TikTok" },
  { key: "instagram", team: "media", label: "Responsabil Instagram" },
  { key: "facebook_youtube", team: "media", label: "Responsabil Facebook/YouTube" },
  { key: "caiete_tehnice", team: "documentare", label: "Responsabil caiete tehnice" },
  { key: "portofoliu", team: "documentare", label: "Responsabil portofoliu" },
];

const TEAM_BY_KEY = new Map(TEAMS.map((t) => [t.key, t]));
const ROLE_BY_KEY = new Map(TEAMS.flatMap((t) => t.roles.map((r) => [r.key, { ...r, team_key: t.key, team_label: t.label }])));

const team = (key) => TEAM_BY_KEY.get(key) || null;
const role = (key) => ROLE_BY_KEY.get(key) || null;
const area = (key) => AREAS.find((a) => a.key === key && !a.retired) || null;
const areasOf = (teamKey) => AREAS.filter((a) => a.team === teamKey && !a.retired);

// Catalog for the form: retired teams / roles left out.
function activeCatalog() {
  return TEAMS.filter((t) => !t.retired).map((t) => ({ ...t, roles: t.roles.filter((r) => !r.retired) }));
}

// Rules of a choice: the team exists, the primary role belongs to it, the optional secondary role is any other
// role (any team). -> { error } | { team_key, primary_role, secondary_role }
function validateChoice(data) {
  const d = data || {};
  const t = team(d.team);
  if (!t || t.retired) return { error: "Alege una dintre cele 4 echipe." };
  const p = role(d.primary_role);
  if (!p || p.retired || p.team_key !== t.key) return { error: `Alege rolul principal din echipa ${t.label}.` };
  const secondary = d.secondary_role ? String(d.secondary_role) : null;
  if (secondary) {
    const s = role(secondary);
    if (!s || s.retired) return { error: "Rolul secundar nu există." };
    if (s.key === p.key) return { error: "Rolul secundar trebuie să fie diferit de cel principal." };
  }
  return { team_key: t.key, primary_role: p.key, secondary_role: secondary };
}

module.exports = { TEAMS, AREAS, team, role, area, areasOf, activeCatalog, validateChoice };
