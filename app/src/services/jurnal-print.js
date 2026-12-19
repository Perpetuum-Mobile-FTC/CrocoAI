// Printable pages for the portfolio (docs/design-caiet-outreach.md): the notebook by subsystem / award and the outreach
// impact table. Server-rendered HTML, print button via /js/print.js (CSP: no inline script). People appear only as
// "Prenume I." (FTC manual A201).
const rules = require("../domain/rules");
const { TEAM } = require("../domain/team");
const { portfolioName } = require("../domain/name");
const db = require("../db");

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const label = (list, key) => (list.find((x) => x.key === key) || {}).label || key;
const fmtDate = (d) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : "");
const para = (s) => esc(s).replace(/\n/g, "<br>");

function page(title, body) {
  return `<!DOCTYPE html><html lang="ro"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} - ${esc(TEAM.name)}</title>
<style>
body{font-family:Georgia,serif;color:#111;max-width:900px;margin:0 auto;padding:24px;line-height:1.45}
h1{font-size:1.5em;margin:0 0 4px}h2{font-size:1.15em;margin:0}.muted{color:#555;font-size:.9em}
.entry{border-top:2px solid #222;padding:14px 0;break-inside:avoid-page}.meta{color:#444;font-size:.9em;margin:4px 0 8px}
.field{margin:6px 0}.field b{display:inline-block;min-width:150px}.tags span{border:1px solid #888;border-radius:10px;padding:1px 8px;margin-right:4px;font-size:.8em}
.photos{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.photos img{max-width:48%;max-height:320px;object-fit:contain;border:1px solid #ccc}
table{border-collapse:collapse;width:100%;font-size:.88em}th,td{border:1px solid #999;padding:5px 7px;vertical-align:top;text-align:left}th{background:#eee}
.num{text-align:right}.note{background:#fff6d6;border:1px solid #e0c060;padding:8px;margin:10px 0}
button{min-height:44px;padding:0 18px;font-size:1em;margin:10px 0}
@media print{button,.no-print{display:none}body{padding:0}}
</style></head><body>${body}<script src="/js/print.js"></script></body></html>`;
}

// data = notebook.forPortfolio(...); filter = { subsystem?, award?, from?, to?, all? }
function notebookPage(data, filter = {}) {
  const what = filter.subsystem ? `Subsistem: ${label(rules.NOTEBOOK_SUBSYSTEMS, filter.subsystem)}`
    : filter.award ? `Premiu: ${label(rules.PORTFOLIO_AWARDS, filter.award)}` : "Toate intrările";
  const range = [filter.from && `de la ${fmtDate(filter.from)}`, filter.to && `până la ${fmtDate(filter.to)}`].filter(Boolean).join(" ");
  const entries = data.entries.map((e) => {
    const fields = Object.entries(rules.NOTEBOOK_FIELD_LABELS).filter(([k]) => e[k])
      .map(([k, l]) => `<div class="field"><b>${esc(l)}:</b> ${para(e[k])}${k === "test_result" && e.test_value !== null ? ` <span class="muted">(${esc(e.test_value)}${e.test_unit ? ` ${esc(e.test_unit)}` : ""})</span>` : ""}</div>`).join("");
    const photos = e.files.filter((f) => f.is_image).map((f) => `<img src="/api/caiet/files/${f.id}" alt="${esc(f.filename)}">`).join("");
    const others = e.files.filter((f) => !f.is_image).map((f) => esc(f.filename)).join(", ");
    return `<section class="entry">
      <h2>${esc(e.title)}</h2>
      <div class="meta">${fmtDate(e.entry_date)} · ${esc(e.subsystem_label)} · ${esc(e.type_label)} · ${esc(e.authors_portfolio.join(", "))}${e.session ? ` · ședința din ${fmtDate(e.session.date)}` : ""}${e.portfolio_eligible ? "" : " · <b>înainte de 1 ian 2026 (nu contează)</b>"}</div>
      ${e.awards.length ? `<div class="tags">${e.awards.map((a) => `<span>${esc(label(rules.PORTFOLIO_AWARDS, a))}</span>`).join("")}</div>` : ""}
      ${fields}${others ? `<div class="field"><b>Fișiere:</b> ${others}</div>` : ""}
      ${photos ? `<div class="photos">${photos}</div>` : ""}
    </section>`;
  }).join("");
  return page("Caiet de inginerie", `
    <h1>Caiet de inginerie — ${esc(TEAM.name)}</h1>
    <p class="muted">${esc(what)}${range ? ` · ${esc(range)}` : ""} · ${data.entries.length} intrări, în ordine cronologică.
      ${filter.all ? "" : `Doar dovezi de la ${fmtDate(data.evidence_from)} (manual FTC A201.E).`}</p>
    ${data.incomplete_names ? `<p class="note no-print">Unii autori nu au prenumele și numele de familie separate în profil, așa că apar doar cu inițiale. Completează-le în Membri → profil.</p>` : ""}
    <button type="button" data-print>Printează</button>
    ${entries || "<p>Nicio intrare pentru filtrul ales.</p>"}`);
}

// data = outreach.listEvents(...)
function outreachPage(data) {
  const t = data.totals;
  const names = (members) => members.map((m) => portfolioName(db.prepare("SELECT full_name, first_name, last_name FROM members WHERE id = ?").get(m.id)).name).join(", ");
  const rows = data.events.slice().reverse().map((e) => `<tr>
    <td>${fmtDate(e.event_date)}</td><td><b>${esc(e.name)}</b>${e.place ? `<br><span class="muted">${esc(e.place)}</span>` : ""}</td>
    <td>${esc(e.audience_label || "")}</td><td>${para(e.objective || "")}${e.strategy ? `<br><i>${para(e.strategy)}</i>` : ""}</td>
    <td class="num">${e.people_reached}</td>
    ${rules.OUTREACH_RECRUITED.map((r) => `<td class="num">${e[r.key]}</td>`).join("")}
    <td>${para(e.outcome || "")}</td><td>${esc(names(e.members))}</td></tr>`).join("");
  return page("Impact outreach", `
    <h1>Impact outreach — ${esc(TEAM.name)}</h1>
    <p class="muted">${fmtDate(data.range.from)} – ${data.range.to ? fmtDate(data.range.to) : "azi"} · ${t.events} evenimente · ${t.people_reached} persoane atinse ·
      recrutați noi în FIRST: ${rules.OUTREACH_RECRUITED.map((r) => `${esc(r.label.toLowerCase())} ${t[r.key]}`).join(", ")} · ${t.members_involved} membri implicați</p>
    <p class="muted">${esc(rules.OUTREACH_DEFINITIONS.reached)} ${esc(rules.OUTREACH_DEFINITIONS.recruited)}</p>
    <button type="button" data-print>Printează</button>
    <table><thead><tr><th>Data</th><th>Eveniment</th><th>Public</th><th>Obiectiv / strategie</th><th>Persoane</th>
      ${rules.OUTREACH_RECRUITED.map((r) => `<th>${esc(r.label)}</th>`).join("")}<th>Rezultat</th><th>Membri</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="${8 + rules.OUTREACH_RECRUITED.length}">Niciun eveniment în perioada aleasă.</td></tr>`}</tbody>
    <tfoot><tr><th colspan="4">Total</th><th class="num">${t.people_reached}</th>${rules.OUTREACH_RECRUITED.map((r) => `<th class="num">${t[r.key]}</th>`).join("")}<th colspan="2"></th></tr></tfoot></table>`);
}

module.exports = { notebookPage, outreachPage, esc };
