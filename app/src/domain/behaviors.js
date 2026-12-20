// The ONLY catalog of behaviours (positive / negative) a leader can record for a member: general ones plus the
// ones specific to robotics. Pure data. They are feedback, NOT sanctions (those are `warnings`, Art. 29-30).
// `icon` = icon name from public/js/icons.js (no emojis in the UI). Rows store the key: never delete or reuse a key, set `retired: true` to take it out of the form.
const TYPES = { pozitiv: "Pozitiv", negativ: "Negativ" };
const GROUPS = { general: "Generale", robotica: "Robotică" };
const NOTE_MAX = 500;
// Art. 29.4: every N negative behaviours in a season, the member makes a TikTok for the team.
const TIKTOK_EVERY = 5;
// Art. 29.5-29.10 (regulament v1.2) apply from this day; before it, recording works as it did.
const RULES_FROM = "2027-01-16";
// Art. 29.6, negatives in a season: a talk with the department head, a verbal warning, a written one to analyse.
const TALK_AT = 3;
const TALK_DAYS = 7;
const VERBAL_AT = 10;
const REMEDY_DAYS = 30;
const WRITTEN_AT = 15;
const CONTEST_WORKDAYS = 5; // Art. 29.9
// contest_status of a row that does not count: being analysed, or cancelled.
const NOT_COUNTED = ["deschisa", "la_mentor", "admisa"];

const CATALOG = [
  { key: "participa_activ", type: "pozitiv", group: "general", icon: "hand", label: "Participă activ la ședințe" },
  { key: "ajuta_colegii", type: "pozitiv", group: "general", icon: "handshake", label: "Își ajută colegii" },
  { key: "initiativa", type: "pozitiv", group: "general", icon: "lightbulb", label: "Are inițiativă și vine cu idei" },
  { key: "respecta_termene", type: "pozitiv", group: "general", icon: "clock", label: "Își termină sarcinile la timp" },
  { key: "respect", type: "pozitiv", group: "general", icon: "heart", label: "Respect și fairplay față de colegi", article: "Art. 24.1" },
  { key: "progres", type: "pozitiv", group: "general", icon: "trending-up", label: "Progres vizibil" },
  { key: "altul_pozitiv", type: "pozitiv", group: "general", icon: "star", label: "Altceva pozitiv", needs_note: true },

  { key: "rob_solutie", type: "pozitiv", group: "robotica", icon: "bot", label: "Soluție tehnică bună pentru robot" },
  { key: "rob_depanare", type: "pozitiv", group: "robotica", icon: "wrench", label: "A depanat o problemă la robot" },
  { key: "rob_cod", type: "pozitiv", group: "robotica", icon: "code", label: "Cod bun, testat pe robot" },
  { key: "rob_documentare", type: "pozitiv", group: "robotica", icon: "notebook", label: "Documentează munca pentru Engineering Portfolio" },
  { key: "rob_siguranta", type: "pozitiv", group: "robotica", icon: "shield", label: "Lucrează în siguranță în laborator", article: "Art. 36.2" },
  { key: "rob_ordine", type: "pozitiv", group: "robotica", icon: "toolbox", label: "Lasă laboratorul curat și ordonat", article: "Art. 28.4" },
  { key: "rob_outreach", type: "pozitiv", group: "robotica", icon: "megaphone", label: "Contribuie la outreach sau sponsorizări" },
  { key: "rob_gp", type: "pozitiv", group: "robotica", icon: "trophy", label: "Gracious Professionalism la competiție", article: "Art. 25.2" },

  { key: "intarzie", type: "negativ", group: "general", icon: "hourglass", label: "Întârzie la ședințe" },
  { key: "neatent", type: "negativ", group: "general", icon: "smartphone", label: "Nu este atent sau stă pe telefon" },
  { key: "deranjeaza", type: "negativ", group: "general", icon: "volume", label: "Deranjează activitatea" },
  { key: "sarcini_nefacute", type: "negativ", group: "general", icon: "clipboard", label: "Nu își face sarcinile la timp" },
  { key: "limbaj", type: "negativ", group: "general", icon: "message-x", label: "Limbaj sau atitudine nepotrivită", article: "Art. 24.2" },
  { key: "nu_colaboreaza", type: "negativ", group: "general", icon: "construction", label: "Nu colaborează cu echipa" },
  { key: "comentariu_decizie", type: "negativ", group: "general", icon: "megaphone", label: "Comentează pe grup o decizie finală", article: "Art. 29.8", from_rules: true },
  { key: "altul_negativ", type: "negativ", group: "general", icon: "alert-circle", label: "Altceva de îmbunătățit", needs_note: true },

  { key: "rob_fara_protectie", type: "negativ", group: "robotica", icon: "shield-off", label: "Fără echipament de protecție", article: "Art. 36.2" },
  { key: "rob_unelte", type: "negativ", group: "robotica", icon: "alert-triangle", label: "Folosește uneltele fără aprobare sau nesigur", article: "Art. 36.1" },
  { key: "rob_dezordine", type: "negativ", group: "robotica", icon: "brush", label: "Lasă laboratorul în dezordine", article: "Art. 28.4" },
  { key: "rob_neraportat", type: "negativ", group: "robotica", icon: "bolt", label: "Nu raportează o defecțiune", article: "Art. 28.2" },
  { key: "rob_modificare", type: "negativ", group: "robotica", icon: "hammer", label: "Modifică robotul sau codul fără să anunțe" },
  { key: "rob_nedocumentat", type: "negativ", group: "robotica", icon: "notebook-x", label: "Nu își documentează munca tehnică" },
  { key: "rob_competitie", type: "negativ", group: "robotica", icon: "flag", label: "Comportament nepotrivit la competiție", article: "Art. 25.3" },
];

const BY_KEY = new Map(CATALOG.map((b) => [b.key, b]));

module.exports = {
  TYPES, GROUPS, NOTE_MAX, TIKTOK_EVERY, RULES_FROM, TALK_AT, TALK_DAYS, VERBAL_AT, REMEDY_DAYS, WRITTEN_AT, CONTEST_WORKDAYS, NOT_COUNTED,
  CATALOG, get: (key) => BY_KEY.get(key) || null,
  // day = "YYYY-MM-DD" in Romania. Reads the exported value, so the tests can move it.
  rulesActive: (day) => day >= module.exports.RULES_FROM,
};
