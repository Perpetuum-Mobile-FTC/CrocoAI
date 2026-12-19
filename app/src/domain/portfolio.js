// Portofoliu (docs/design-portofoliu.md §2): FTC judged awards, their categories and criteria (Competition Manual
// 2026-27, §6.1 and §6.3), page statuses, and the pure award-coverage summary. No DB, no imports of services.

// §6.1: three judged-award categories; Inspire needs a strong contender in each (§6.3.1, Required 2).
const CATEGORIES = [
  { key: "machine", label: "Machine, Creativity & Innovation", awards: ["innovate", "control", "design"] },
  { key: "team", label: "Team Attributes", awards: ["connect", "reach", "sustain"] },
  { key: "think", label: "Think", awards: ["think"] },
];

// Criteria summarised from §6.3 tables (R = Required, E = Encouraged). Shown in the UI and given to the AI judge.
const AWARDS = [
  { key: "inspire", label: "Inspire", section: "6.3.1", portfolio_required: true, criteria: [
    "R: portofoliu depus",
    "R: candidat puternic în fiecare categorie: Machine (Innovate/Control/Design), Team (Connect/Reach/Sustain) și Think",
    "R: echipă pozitivă și incluzivă, fiecare membru contribuie",
    "R: echipa își poate împărtăși experiența și cunoștințele jurilor",
  ] },
  { key: "think", label: "Think", section: "6.3.2", portfolio_required: true, criteria: [
    "R: portofoliul arată cel puțin una: procesul de inginerie, lecții învățate și aplicate, comparații între variante (de ce una și nu alta), decizii bazate pe calcule",
    "E: informația din portofoliu e ușor de citit și de găsit",
  ] },
  { key: "connect", label: "Connect", section: "6.3.3", portfolio_required: false, criteria: [
    "R: planul de dezvoltare a membrilor: obiective de învățare + pașii făcuți sau planificați",
    "E: relații durabile cu profesioniști STEM (fizic sau online)",
    "E: colaborare cu comunitatea de inginerie: mentorat, schimb de cunoștințe, ghidaj tehnic",
  ] },
  { key: "reach", label: "Reach", section: "6.3.4", portfolio_required: false, criteria: [
    "R: obiectivele outreach-ului, strategia din spatele activităților și cum cresc comunitatea FIRST",
    "R: recrutări reale: echipe, antrenori, mentori sau voluntari noi în FIRST",
    "E: ambasador FIRST, crește vizibilitatea programelor",
    "E: materiale de promovare creative, îmbunătățite continuu",
  ] },
  { key: "sustain", label: "Sustain", section: "6.3.5", portfolio_required: false, criteria: [
    "R: planuri de sustenabilitate: financiar, planificarea sezonului și/sau obiective pe termen lung",
    "R: cum măsoară, revizuiește și urmărește progresul față de plan",
    "E: roluri clare și un proces intenționat de pregătire a viitorilor lideri",
    "E: riscuri identificate, măsuri de atenuare, planuri adaptate",
  ] },
  { key: "innovate", label: "Innovate", section: "6.3.6", portfolio_required: false, criteria: [
    "R: exemple de muncă de inginerie care explică cum s-a dezvoltat designul",
    "R: designul robotului sau al unui mecanism e creativ, unic sau ambele",
    "R: designul creativ e stabil și fiabil, ajută echipa să-și atingă obiectivele de joc în majoritatea meciurilor",
    "E: riscurile designului și cum au fost reduse",
  ] },
  { key: "control", label: "Control", section: "6.3.7", portfolio_required: true, criteria: [
    "R: portofoliul descrie componentele de control (hardware/software), problema rezolvată de fiecare și funcția fiecăreia",
    "R: cel puțin o soluție care folosește feedback extern (senzori) ca să controleze robotul",
    "E: funcționează consecvent în majoritatea meciurilor; echipa știe cât de fiabilă e",
    "E: ce s-a învățat prin procesul de inginerie (senzori, hardware, algoritmi)",
  ] },
  { key: "design", label: "Design", section: "6.3.8", portfolio_required: false, criteria: [
    "R: robot elegant, eficient (simplu de construit și operat) și/sau ușor de întreținut",
    "R: se ia în considerare designul întregului robot sau procesul detaliat, nu o singură componentă",
    "E: robotul iese în evidență prin aspect și funcționare",
    "E: motivele alegerilor de design (inspirație, funcție) sunt clare",
    "E: designul funcționează consecvent și se aliniază cu strategia de joc",
  ] },
];
const AWARD_KEYS = AWARDS.map((a) => a.key);

const STATUSES = [
  { key: "neinceput", label: "Neînceput" },
  { key: "ciorna", label: "Ciornă" },
  { key: "review", label: "Review" },
  { key: "gata", label: "Gata" },
];
const STATUS_KEYS = STATUSES.map((s) => s.key);

function award(key) {
  return AWARDS.find((a) => a.key === String(key || "").toLowerCase()) || null;
}

// Coverage of the content pages (the cover is never evaluated, A201): per award pages tagged / done, per category
// covered / done, and the Inspire warnings (a category without pages or without a finished page).
function coverage(pages) {
  const content = (pages || []).filter((p) => !p.is_cover);
  const awards = AWARDS.map((a) => {
    const tagged = content.filter((p) => (p.awards || []).includes(a.key));
    return { key: a.key, label: a.label, pages: tagged.length, done: tagged.filter((p) => p.status === "gata").length,
      page_numbers: tagged.map((p) => p.position) };
  });
  const categories = CATEGORIES.map((c) => {
    const tagged = content.filter((p) => (p.awards || []).some((k) => c.awards.includes(k)));
    const done = tagged.filter((p) => p.status === "gata").length;
    return { key: c.key, label: c.label, awards: c.awards, pages: tagged.length, done };
  });
  const warnings = [];
  for (const c of categories) {
    if (!c.pages) warnings.push(`Inspire: nicio pagină pentru categoria ${c.label} — Inspire cere un candidat puternic în toate trei categoriile (6.3.1).`);
    else if (!c.done) warnings.push(`Inspire: categoria ${c.label} are ${c.pages} pagini, dar niciuna gata.`);
  }
  return {
    awards,
    categories,
    inspire_ready: categories.every((c) => c.done > 0),
    warnings,
    pages_total: content.length,
    pages_done: content.filter((p) => p.status === "gata").length,
  };
}

module.exports = { AWARDS, AWARD_KEYS, CATEGORIES, STATUSES, STATUS_KEYS, award, coverage };
