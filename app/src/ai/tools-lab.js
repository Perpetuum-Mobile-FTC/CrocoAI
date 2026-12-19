// AI tools for the lab schedule (docs/design-program-lucru.md §1.6). Thin wrappers over services/lab-schedule.js;
// the only write (the writer's own day) goes through a „DA” confirmation (ai/pending.js, kind lab_day).
const lab = require("../services/lab-schedule");
const membersSvc = require("../services/members");
const { DomainError } = require("../domain/errors");
const format = require("./format");
const pending = require("./pending");

const strip = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function labDaySummary(r) {
  const [y, m, d] = r.date.split("-");
  return `${r.label} ${d}.${m}.${y}: ${r.intervals.length ? r.intervals.map((i) => `${i.start}–${i.end}`).join(", ") : "nu vin la laborator"}`;
}

// build({ tool, z, safe, actor, channel, chatId }) -> array of tool definitions
function build({ tool, z, safe, actor, channel, chatId }) {
  return [
    tool(
      "cine_vine_la_laborator",
      "Cine vine la laborator (robotică) într-o zi și în ce interval orar, după programul de lucru trecut de membri; și dacă laboratorul e închis. Implicit azi.",
      { data: z.string().optional().describe("Ziua, format YYYY-MM-DD (implicit azi)") },
      safe(({ data }) => format.formatLabDay(lab.day(actor, data || null)))
    ),
    tool(
      "programul_membrului",
      "Când vine un membru la laborator în următoarele 7 zile (după programul lui de lucru). Implicit cel care scrie. Dă membru_id sau nume.",
      {
        membru_id: z.number().int().optional(),
        nume: z.string().optional().describe("Numele (sau o parte din nume) membrului"),
      },
      safe(({ membru_id, nume }) => {
        let id = membru_id || actor.id;
        if (!membru_id && nume) {
          const q = strip(nume);
          const hits = membersSvc.listDirectory(actor).filter((m) => m.status === "activ" && strip(m.name).includes(q));
          if (!hits.length) return "Niciun membru activ găsit cu numele ăsta.";
          if (hits.length > 1) return `Am găsit mai mulți membri: ${hits.map((m) => `#${m.id} ${m.name}`).join(", ")}. Pe care îl cauți?`;
          id = hits[0].id;
        }
        return format.formatMemberPlan(lab.memberPlan(actor, id));
      })
    ),
    tool(
      "seteaza_programul_meu",
      "Schimbă programul de laborator al celui care scrie pentru O zi (înlocuiește tot ce avea în ziua aceea). NU salvează direct — pregătește schimbarea; se salvează doar după ce cel care scrie răspunde \"DA\" în 10 minute. Listă goală = nu vine în ziua aceea.",
      {
        data: z.string().describe("Ziua, format YYYY-MM-DD"),
        intervale: z.array(z.string()).describe("Intervale orare HH:MM-HH:MM, ex. [\"16:00-19:00\"]; [] = nu vine"),
      },
      safe(({ data, intervale }) => {
        if (!data) throw new DomainError("INVALID", "Spune-mi ziua.");
        const preview = lab.setDay(actor, data, intervale || [], { dryRun: true });
        const summary = labDaySummary(preview);
        const scopeChatId = chatId || `${channel || "web"}:${actor.id}`;
        pending.create(actor, scopeChatId, { kind: "lab_day", date: preview.date, intervals: preview.intervals.map((i) => `${i.start}-${i.end}`), summary: `Program laborator — ${summary}` });
        return `Pregătit: ${summary}.${preview.clipped ? " Am păstrat doar orele în care laboratorul e deschis." : ""} Confirmi? Răspunde DA în 10 minute.`;
      })
    ),
  ];
}

module.exports = { build, labDaySummary };
