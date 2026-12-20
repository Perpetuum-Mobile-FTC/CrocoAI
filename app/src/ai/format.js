// Single formatter for tasks/events/attendance/documents/profile text — used by BOTH the AI
// tools (tools.js) and the deterministic commands (commands.js), so the wording is identical
// whichever path produced the answer (design v2 §8).
const { utcToBucharest } = require("../domain/time");

// ISO UTC -> "DD.MM.YYYY HH:MM" Europe/Bucharest.
function formatLocalDateTime(iso) {
  const { date, time } = utcToBucharest(Date.parse(iso));
  const [y, m, d] = date.split("-");
  return `${d}.${m}.${y} ${time}`;
}

function formatTasks(tasks) {
  if (!tasks || !tasks.length) return "Nu ai taskuri deschise.";
  return tasks.map((t) => `- ${t.title}${t.due_date ? ` (scadent ${t.due_date})` : ""}${t.remind_at ? ` (reminder ${formatLocalDateTime(t.remind_at)})` : ""} [${t.status}]`).join("\n");
}

function formatEvents(events) {
  if (!events || !events.length) return "Niciun eveniment programat.";
  return events.map((e) => `- ${e.title} — ${formatDateTime(e.start_time)}${e.location ? `, ${e.location}` : ""} (${e.type})`).join("\n");
}

function formatDateTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("ro-RO", { timeZone: "Europe/Bucharest", dateStyle: "short", timeStyle: "short" });
  } catch {
    return iso;
  }
}

function formatAttendance(stats) {
  if (!stats) return "Nu există date de prezență.";
  const lines = [];
  lines.push(`Sezon ${stats.season}: ${stats.sessions_counted} ședințe contorizate.`);
  lines.push(`Prezent: ${stats.present} · Absent: ${stats.absent} · Motivat: ${stats.motivat} · Scutit: ${stats.scutit}`);
  lines.push(stats.pct === null ? "Procent: fără date suficiente." : `Procent: ${stats.pct}% (prag ${stats.threshold_pct}%)`);
  if (stats.signals && stats.signals.length) {
    lines.push("Semnale:");
    for (const s of stats.signals) lines.push(`- ${s.message}`);
  }
  return lines.join("\n");
}

function formatDocuments(docs) {
  if (!docs || !docs.length) return "Niciun document necesar.";
  return docs.map((d) => {
    const status = d.document ? d.document.status : "lipsă";
    const sign = d.who_signs && status !== "aprobat" ? ` — ${d.who_signs}` : "";
    return `- ${d.title} (${d.article || "fără articol"}): ${status}${sign}`;
  }).join("\n") + (docs.some((d) => !d.document || d.document.status !== "aprobat") && docs[0].steps ? `\n${docs[0].steps}` : "");
}

function formatMissingDocuments(matrix) {
  if (!matrix || !matrix.length) return "Nimeni nu are documente lipsă.";
  const withMissing = matrix
    .map((m) => ({ name: m.name, missing: m.documents.filter((d) => d.status === "lipsa").map((d) => d.title) }))
    .filter((m) => m.missing.length);
  if (!withMissing.length) return "Nimeni nu are documente lipsă.";
  return withMissing.map((m) => `- ${m.name}: ${m.missing.join(", ")}`).join("\n");
}

function formatProfile(profile) {
  if (!profile) return "Profil negăsit.";
  const lines = [`${profile.name} — ${profile.role}${profile.department ? `, ${profile.department}` : ""} (${profile.status})`];
  if (profile.phone) lines.push(`Telefon: ${profile.phone}`);
  if (profile.email) lines.push(`Email: ${profile.email}`);
  if (profile.joined_at) lines.push(`Membru din: ${formatDateTime(profile.joined_at)}`);
  return lines.join("\n");
}

const CONTEST_TEXT = { deschisa: " (contestat, nu se numără)", la_mentor: " (contestat, la mentor, nu se numără)", admisa: " (anulat după contestație)", respinsa: " (contestație respinsă)", respinsa_mentor: " (contestație respinsă de mentor)" };
// `b` = behaviors.listFor
function formatBehaviors(b) {
  const head = `Comportamente în sezonul ${b.season}: ${b.counts.pozitiv} pozitive, ${b.counts.negativ} negative. La fiecare ${b.tiktok.every} negative se face un TikTok pentru echipă (Art. 29.4): ${b.tiktok.pending} de făcut, ${b.tiktok.done} făcute, încă ${b.tiktok.left} negative până la următorul.`;
  if (!b.items.length) return `${head}\nNiciun comportament înregistrat.`;
  return [head, ...b.items.slice(0, 10).map((i) => `- ${i.type === "pozitiv" ? "(+)" : "(−)"} ${i.label}${i.note ? `: ${i.note}` : ""} — ${i.recorded_by_name || "conducere"}, ${formatDateTime(i.created_at)}${CONTEST_TEXT[i.contest && i.contest.status] || ""}${i.can_contest ? ` (se poate contesta în CrocoAI până pe ${i.contest_until})` : ""}`)].join("\n");
}

// `r` = nontech-roles.roleOf
function formatNontechRole(r) {
  if (!r.choice) {
    return r.eligible ? `${r.name} nu și-a ales încă echipa și rolul în Departamentul Non-Tehnic. Se aleg în CrocoAI: Echipă → Rolul meu.`
      : `${r.name} nu face parte din Departamentul Non-Tehnic, deci nu are rol într-o echipă Non-Tehnic.`;
  }
  const c = r.choice;
  const role = (x) => `${x.label}${x.does ? ` — ${x.does}` : ""}${x.deliverable ? ` Livrabil: ${x.deliverable}.` : ""}${x.awards ? ` Premiu: ${x.awards.join(", ")}.` : ""}`;
  const lines = [`${r.name} — echipa ${c.team_label}${c.is_coordinator ? " (coordonator)" : ""}.`, `Rol principal: ${role(c.primary)}`];
  if (c.secondary) lines.push(`Rol secundar: ${role(c.secondary)}${c.secondary.team_key !== c.team_key ? ` (echipa ${c.secondary.team_label})` : ""}`);
  if (c.areas && c.areas.length) lines.push(`Responsabil: ${c.areas.map((a) => a.label.replace(/^Responsabil /, "")).join(", ")}.`);
  return lines.join("\n");
}

// `r` = nontech-roles.roster
function formatNontechRoster(r) {
  return r.teams.map((t) => {
    const head = `${t.label}${t.coordinator ? ` (coordonator: ${t.coordinator.name})` : ""}:`;
    const members = t.members.length ? t.members.map((m) => `- ${m.name} — ${m.primary}${m.secondary ? ` + ${m.secondary}` : ""}`) : ["- nimeni încă"];
    const areas = t.areas.filter((a) => a.lead).map((a) => `${a.label}: ${a.lead.name}`);
    const helpers = t.helpers.map((h) => `${h.name} (${h.role})`);
    return [head, ...members, ...(areas.length ? [`Responsabili: ${areas.join("; ")}`] : []), ...(helpers.length ? [`Ajută cu rol secundar: ${helpers.join(", ")}`] : [])].join("\n");
  }).join("\n\n") + (r.locked ? "\n\nRunda de alegere e închisă." : "");
}

function formatMember(m) {
  return `${m.name} — ${m.role}${m.department ? `, ${m.department}` : ""} (${m.status})`;
}

function formatArticles(articles) {
  if (!articles || !articles.length) return "Niciun articol găsit.";
  return articles.map((a) => `Art. ${a.number} — ${a.title}\n${a.text}`).join("\n\n");
}

// Same shape as formatArticles but for FTC documents (ftc-docs.js): code can be a rule (G301) or
// a section number (6.1), always with the source document so answers cite "unde" exact.
// Capped so one search fits small-context models (Groq on_demand: 8000 tokens/min) and stays cheap:
// a section is cut at FTC_SECTION_MAX chars (a single result, e.g. an exact rule code, at
// FTC_SINGLE_MAX), with a hint to ask for the exact rule; sections stop once FTC_TOTAL_MAX is reached.
const FTC_SECTION_MAX = 1500;
const FTC_SINGLE_MAX = 4000;
const FTC_TOTAL_MAX = 6000;
const FTC_TRUNCATED = "… (text trunchiat — cere regula exactă după cod, ex. R102)";

function formatFtcSections(sections) {
  if (!sections || !sections.length) return "Niciun rezultat găsit în manualele FTC.";
  const max = sections.length === 1 ? FTC_SINGLE_MAX : FTC_SECTION_MAX;
  const parts = [];
  let total = 0;
  for (const s of sections) {
    const text = s.text.length > max ? `${s.text.slice(0, max).trimEnd()}${FTC_TRUNCATED}` : s.text;
    const part = `${s.code} — ${s.title} (${s.source})\n${text}`;
    if (parts.length && total + part.length > FTC_TOTAL_MAX) break;
    parts.push(part);
    total += part.length + 2;
  }
  return parts.join("\n\n");
}

// Safety net for model output: Markdown -> WhatsApp style (*bold*, no # headings).
function toWhatsAppText(text) {
  return String(text || "")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/__(.+?)__/g, "_$1_")
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .trim();
}

// ─── Program de lucru (services/lab-schedule.js) ───
const DEPT_SHORT = { tehnic: "Tehnic", "non-tehnic": "Non-Tehnic", ambele: "ambele" };
const labRanges = (list) => list.map((i) => `${i.start}–${i.end}`).join(", ");
function labDayHead(d) {
  const [y, m, dd] = d.date.split("-");
  return `${d.label} ${dd}.${m}.${y}`;
}
function labClosed(d) {
  if (!d.open) return "laboratorul e închis în ziua asta";
  const whole = d.closures.find((c) => !c.start);
  if (whole) return `laborator închis: ${whole.reason}`;
  return d.closures.map((c) => `închis ${c.start}–${c.end}: ${c.reason}`).join("; ");
}

function formatLabDay(d) {
  const head = labDayHead(d);
  const closed = labClosed(d);
  if (!d.open || d.closures.some((c) => !c.start)) return `${head}: ${closed}.`;
  const lines = [`${head} (program ${d.open.start}–${d.open.end})${closed ? ` — ${closed}` : ""}:`];
  if (!d.people.length) lines.push("Nimeni nu și-a trecut programul pentru ziua asta.");
  else {
    const n = (dept) => d.people.filter((p) => p.department === dept).length;
    lines.push(`${d.people.length} ${d.people.length === 1 ? "persoană" : "persoane"} (Tehnic ${n("tehnic")}, Non-Tehnic ${n("non-tehnic")}, ambele ${d.people.length - n("tehnic") - n("non-tehnic")}).`);
    for (const p of d.people) lines.push(`- ${p.name}${p.department ? ` (${DEPT_SHORT[p.department] || p.department})` : ""}: ${labRanges(p.intervals)}`);
  }
  if (d.now_count != null) lines.push(`Acum sunt planificați: ${d.now_count}.`);
  return lines.join("\n");
}

function formatMemberPlan(plan) {
  const days = plan.days.filter((d) => d.intervals.length);
  if (!days.length) return `${plan.member.name} nu are nimic trecut în programul de laborator în următoarele ${plan.days.length} zile.`;
  return [`Programul de laborator al lui ${plan.member.name}:`, ...days.map((d) => `- ${labDayHead(d)}: ${labRanges(d.intervals)}`)].join("\n");
}

module.exports = {
  formatLabDay,
  formatMemberPlan,
  toWhatsAppText,
  formatTasks,
  formatLocalDateTime,
  formatEvents,
  formatAttendance,
  formatDocuments,
  formatMissingDocuments,
  formatProfile,
  formatMember,
  formatArticles,
  formatFtcSections,
  formatDateTime,
  formatBehaviors,
  formatNontechRole,
  formatNontechRoster,
};
