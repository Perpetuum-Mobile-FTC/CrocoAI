// AI tools for the engineering notebook (docs/design-caiet-outreach.md §2). Thin wrappers over services/notebook.js:
// the draft tool only validates + creates a pending "DA" action (ai/pending.js), the save happens on "DA".
const notebookSvc = require("../services/notebook");
const pending = require("./pending");
const rules = require("../domain/rules");

const MAX = 10;
const label = (list, key) => (list.find((x) => x.key === key) || {}).label || key;
const fmtDate = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

function formatDraft(d) {
  const lines = [`*${d.title}* — ${fmtDate(d.entry_date)}`, `Subsistem: ${label(rules.NOTEBOOK_SUBSYSTEMS, d.subsystem)} · Tip: ${label(rules.NOTEBOOK_TYPES, d.type)}`];
  for (const [k, l] of Object.entries(rules.NOTEBOOK_FIELD_LABELS)) {
    if (d[k]) lines.push(`- ${l}: ${d[k]}${k === "test_result" && d.test_value !== null ? ` (${d.test_value}${d.test_unit ? ` ${d.test_unit}` : ""})` : ""}`);
  }
  if (d.awards.length) lines.push(`Premii: ${d.awards.map((a) => label(rules.PORTFOLIO_AWARDS, a)).join(", ")}`);
  return lines.join("\n");
}

function formatEntries(list) {
  if (!list.length) return "Nicio intrare în caiet pentru căutarea asta.";
  const lines = list.slice(0, MAX).map((e) => {
    const main = e.test_result || e.decision || e.lesson || e.work_done || "";
    return `- #${e.id} ${fmtDate(e.entry_date)} [${e.subsystem_label}, ${e.type_label}] ${e.title}${main ? `: ${main.slice(0, 160)}` : ""}`;
  });
  if (list.length > MAX) lines.push(`(+${list.length - MAX} intrări; restrânge căutarea)`);
  return lines.join("\n");
}

const keys = (list) => list.map((x) => x.key);

function build({ tool, z, safe, actor, channel, chatId }) {
  return [
    tool(
      "propune_intrare_caiet",
      "Pregătește o intrare în caietul de inginerie din ce a scris membrul (mesaje care încep cu „jurnal” / „caiet”, sau când " +
        "cere explicit să noteze ceva în caiet). NU salvează: arată ciorna și cere confirmare cu „DA” în 10 minute. Completezi " +
        "doar ce reiese din mesaj; NU inventezi cifre, nume sau rezultate. Tipuri și câmpuri obligatorii: lucru/problema/idee → " +
        "ce_s_a_facut; decizie → decizie + motiv (și variante dacă sunt); test → metoda_test + rezultat_test (+ valoare numerică " +
        "dacă există, ex. 9 din 10 → valoare 90, unitate „%”); lectie → lectie. Premii: think (proces, lecții, comparații, calcule), " +
        "control (senzori, software, fiabilitate), innovate, design, connect (profesioniști STEM), reach (outreach, recrutare), " +
        "sustain (bani, planificare, roluri).",
      {
        subsistem: z.enum(keys(rules.NOTEBOOK_SUBSYSTEMS)),
        tip: z.enum(keys(rules.NOTEBOOK_TYPES)),
        titlu: z.string().min(1).describe("Titlu scurt, max 120 de caractere"),
        data: z.string().optional().describe("YYYY-MM-DD; implicit azi"),
        ce_s_a_facut: z.string().optional(),
        decizie: z.string().optional(),
        variante: z.string().optional().describe("Variantele comparate"),
        motiv: z.string().optional().describe("De ce s-a ales varianta"),
        metoda_test: z.string().optional(),
        rezultat_test: z.string().optional(),
        valoare: z.number().optional().describe("Rezultatul numeric al testului, dacă există"),
        unitate: z.string().optional(),
        lectie: z.string().optional(),
        pasi_urmatori: z.string().optional(),
        premii: z.array(z.enum(keys(rules.PORTFOLIO_AWARDS))).optional(),
      },
      safe((a) => {
        const data = notebookSvc.validateDraft(actor, {
          subsystem: a.subsistem, type: a.tip, title: a.titlu, entry_date: a.data, work_done: a.ce_s_a_facut, decision: a.decizie,
          options_compared: a.variante, decision_reason: a.motiv, test_method: a.metoda_test, test_result: a.rezultat_test,
          test_value: a.valoare, test_unit: a.unitate, lesson: a.lectie, next_steps: a.pasi_urmatori, awards: a.premii || [],
        });
        pending.create(actor, chatId || `${channel || "web"}:${actor.id}`, { kind: "caiet", data, source: channel === "wa" ? "whatsapp" : "chat" });
        return `Ciornă pentru caiet:\n${formatDraft(data)}\n\nO salvez? Răspunde DA în 10 minute (orice alt mesaj o anulează).`;
      })
    ),

    tool(
      "cauta_caiet",
      "Caută în caietul de inginerie al echipei (intrări cu dată, subsistem, tip, ce s-a făcut, decizii, teste, lecții). " +
        "Toate câmpurile sunt opționale; fără ele dă cele mai noi intrări.",
      {
        subsistem: z.enum(keys(rules.NOTEBOOK_SUBSYSTEMS)).optional(),
        premiu: z.enum(keys(rules.PORTFOLIO_AWARDS)).optional(),
        tip: z.enum(keys(rules.NOTEBOOK_TYPES)).optional(),
        text: z.string().optional(),
      },
      safe(({ subsistem, premiu, tip, text }) => formatEntries(notebookSvc.list(actor, { subsystem: subsistem, award: premiu, type: tip, q: text })))
    ),
  ];
}

module.exports = { build, formatDraft, formatEntries };
