// AI tools for Portofoliu (docs/design-portofoliu.md §7): wrappers over services/portfolio + services/interview with
// `actor` bound. porneste_interviu_simulat only changes the state of a rehearsal (not a WRITE_TOOLS action: repeating
// it on another provider just restarts the exercise).
const portfolio = require("../services/portfolio");
const interview = require("../services/interview");

const MAX_QUESTIONS = 15;

function formatPlan(o) {
  const awardLabel = Object.fromEntries(o.awards.map((a) => [a.key, a.label]));
  const lines = o.pages.map((p) => {
    const head = p.is_cover ? "Copertă" : `${p.number}.`;
    const tags = p.awards.length ? ` [${p.awards.map((k) => awardLabel[k] || k).join(", ")}]` : "";
    const owners = p.owners.length ? ` — ${p.owners.map((x) => x.name).join(", ")}` : " — fără responsabil";
    return `- ${head} ${p.title}${tags}: ${p.status_label}${p.due_date ? `, termen ${p.due_date}` : ""}${owners}`;
  });
  const c = o.coverage;
  lines.push(`Gata: ${c.pages_done}/${c.pages_total} pagini de conținut (max ${o.max_content_pages}).`);
  lines.push(`Acoperire: ${c.awards.filter((a) => a.key !== "inspire").map((a) => `${a.label} ${a.done}/${a.pages}`).join(", ")}.`);
  for (const w of c.warnings) lines.push(`Atenție: ${w}`);
  return lines.join("\n");
}

function formatQuestions(r) {
  if (!r.questions.length) return "Nicio întrebare pentru acest premiu.";
  const lines = r.questions.slice(0, MAX_QUESTIONS).map((q) => `- [${q.award_label}] ${q.ro} (EN: ${q.en})`);
  if (r.questions.length > MAX_QUESTIONS) lines.push(`(+${r.questions.length - MAX_QUESTIONS} întrebări; alege un premiu)`);
  lines.push(`Sursa: ${r.source.title}, rev. ${r.source.revision}.`);
  return lines.join("\n");
}

function build({ tool, z, safe, actor, channel, chatId }) {
  return [
    tool(
      "portofoliu_plan",
      "Planul portofoliului echipei (copertă + max 15 pagini): titlu, premii vizate, status, termen, responsabili, plus acoperirea premiilor " +
        "(câte pagini/gata pe premiu) și avertismentele pentru Inspire. Folosește-l la întrebări despre portofoliu, pagini sau premii acoperite.",
      {},
      safe(() => formatPlan(portfolio.overview(actor)))
    ),
    tool(
      "intrebari_interviu",
      "Banca oficială de întrebări pentru interviul cu jurații FTC (FIRST Judging Question Bank), pe premiu. " +
        "premiu: think, connect, reach, sustain, innovate, control, design, judges choice (opțional; fără = toate).",
      { premiu: z.string().optional() },
      safe(({ premiu }) => formatQuestions(interview.questions(actor, { award: premiu })))
    ),
    tool(
      "porneste_interviu_simulat",
      "Pornește o simulare de interviu cu un jurat FTC în conversația curentă: întoarce introducerea și prima întrebare, pe care le " +
        "redai utilizatorului exact. Răspunsurile următoare primesc feedback automat. premiu opțional (ex. control, reach, inspire).",
      { premiu: z.string().optional() },
      safe(({ premiu }) => interview.startMock(actor, chatId || `${channel || "web"}:${actor.id}`, premiu))
    ),
  ];
}

module.exports = { build, formatPlan, formatQuestions };
