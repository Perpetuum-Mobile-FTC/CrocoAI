// Statistici (TL + co-leader, GET /api/stats): four read-only sections. A section the server could not compute
// comes as { error } and is shown on its own; the rest of the page still renders.
import { api } from "../api.js";
import { esc, fmtDate, fmtSeen, fmtPct, loadingHtml, errorHtml, emptyHtml } from "../ui.js";

const nf = new Intl.NumberFormat("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lei = (v) => `${nf.format(Number(v) || 0)} lei`;
const usd = (v) => `$${(Number(v) || 0).toFixed(2)}`;
const money = (totals) => {
  const parts = Object.entries(totals || {}).map(([cur, v]) => `${nf.format(v)} ${cur}`);
  return parts.length ? parts.join(" + ") : "—";
};

const tile = (value, label, warn) =>
  `<div class="stat"><span class="stat-value ${warn ? "stats-warn" : ""}">${esc(String(value))}</span><span class="stat-label">${esc(label)}</span></div>`;
const table = (head, rows) => `<div class="table-scroll"><table class="data-table">
    <thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.join("")}</tbody></table></div>`;
const failed = (s) => (!s || s.error ? `<p class="state-error">${esc((s && s.error) || "Lipsesc datele.")}</p>` : "");
const card = (title, inner) => `<section class="card stats-card"><div class="card-header"><h2>${esc(title)}</h2></div>${inner}</section>`;

// ─── 1. Activitatea membrilor ───
const SORTS = {
  prioritate: null, // server order: never logged in / temporary password first
  nume: (a, b) => a.name.localeCompare(b.name),
  activitate: (a, b) => String(b.last_seen_at || "").localeCompare(String(a.last_seen_at || "")),
};

function membersHtml(m, sort) {
  if (failed(m)) return card("Activitatea membrilor", failed(m));
  const t = m.totals;
  const rows = SORTS[sort] ? [...m.members].sort(SORTS[sort]) : m.members;
  return card("Activitatea membrilor", `
    <div class="stats">
      ${tile(`${t.changed_password} din ${t.active}`, "și-au schimbat parola", t.temp_password > 0)}
      ${tile(t.never_logged_in, "nu au intrat niciodată", t.never_logged_in > 0)}
      ${tile(t.seen_last_7_days, "activi în ultimele 7 zile")}
      ${tile(`${t.nontech_chosen} din ${t.nontech_eligible}`, "și-au ales rolul Non-Tehnic")}
      ${tile(`${t.lab_this_week} din ${t.active}`, "au program în laborator săptămâna asta")}
    </div>
    <label class="field-label stats-sort">Ordonează
      <select id="st-sort">
        <option value="prioritate" ${sort === "prioritate" ? "selected" : ""}>Neconectați / parolă temporară întâi</option>
        <option value="nume" ${sort === "nume" ? "selected" : ""}>Nume</option>
        <option value="activitate" ${sort === "activitate" ? "selected" : ""}>Cei mai activi recent</option>
      </select></label>
    ${table(["Nume", "Departament", "Rol", "Ultima activitate", "Parola", "Rol Non-Tehnic", `Laborator (${fmtDate(m.week_start)})`], rows.map((r) => `<tr>
      <td><a href="/membri/${r.id}" data-link>${esc(r.name)}</a></td>
      <td>${esc(r.department_label)}</td>
      <td>${esc(r.role_label)}</td>
      <td>${r.never_logged_in ? `<span class="badge badge-danger">niciodată</span>` : esc(fmtSeen(r.last_seen_at))}</td>
      <td>${r.temp_password ? `<span class="badge badge-warn">temporară</span>` : `<span class="badge badge-ok">schimbată</span>`}</td>
      <td>${!r.nontech_eligible ? `<span class="muted">—</span>` : r.nontech_choice ? esc(`${r.nontech_choice.team}: ${r.nontech_choice.role}`) : `<span class="badge badge-warn">neales</span>`}</td>
      <td>${r.lab_this_week === "setat" ? "da" : r.lab_this_week === "implicit" ? "program obișnuit" : `<span class="muted">nu</span>`}</td>
    </tr>`))}`);
}

// ─── 2. Prezență și teme ───
function attendanceHtml(a) {
  if (failed(a)) return card("Prezență și teme", failed(a));
  const t = a.totals;
  return card(`Prezență și teme — sezonul ${a.season}`, `
    <div class="stats">
      ${tile(t.below_threshold, `sub pragul de ${a.threshold_pct}%`, t.below_threshold > 0)}
      ${tile(t.warnings, "avertismente în sezon", t.warnings > 0)}
      ${tile(t.absence_requests, "cereri de motivare")}
      ${tile(t.assignments.on_time, "teme predate la timp")}
      ${tile(t.assignments.late, "teme predate târziu", t.assignments.late > 0)}
      ${tile(t.assignments.missing, "teme nepredate (termen trecut)", t.assignments.missing > 0)}
    </div>
    <h3 class="stats-h3">Pe departamente</h3>
    ${a.departments.length ? table(["Departament", "Membri", "Ședințe marcate", "Prezență"], a.departments.map((d) => `<tr>
      <td>${esc(d.label)}</td><td>${d.members}</td><td>${d.sessions}</td><td>${esc(fmtPct(d.pct))}</td></tr>`)) : emptyHtml("Nicio ședință marcată.")}
    <h3 class="stats-h3">Pe membri (prezența cea mai mică întâi)</h3>
    ${table(["Nume", "Departament", "Prezență", "Prezent / absent / motivat", "Motivări", "Avertismente", "Teme: la timp / târziu / lipsă / în lucru"], a.members.map((r) => `<tr>
      <td><a href="/membri/${r.id}" data-link>${esc(r.name)}</a></td>
      <td>${esc(r.department_label)}</td>
      <td>${r.below_threshold ? `<span class="badge badge-danger">${esc(fmtPct(r.pct))}</span>` : esc(fmtPct(r.pct))}</td>
      <td>${r.present} / ${r.absent} / ${r.motivat}</td>
      <td>${r.absence_requests}${r.absence_pending ? ` <span class="badge badge-warn">${r.absence_pending} în așteptare</span>` : ""}</td>
      <td>${r.warnings || `<span class="muted">0</span>`}</td>
      <td>${r.assignments.on_time} / ${r.assignments.late} / ${r.assignments.missing ? `<strong class="stats-warn">${r.assignments.missing}</strong>` : 0} / ${r.assignments.open}</td>
    </tr>`))}`);
}

// ─── 3. Progres spre Regională ───
function regionalHtml(r) {
  if (failed(r)) return card("Progres spre Regională", failed(r));
  const part = (title, s, inner) => `<div class="stats-block"><h3 class="stats-h3">${esc(title)}</h3>${failed(s) || inner(s)}</div>`;
  return card("Progres spre Regională", [
    part("Inventar — de cumpărat", r.inventory, (s) => `<div class="stats">
      ${tile(s.to_buy, "linii de cumpărat", s.to_buy > 0)}${tile(s.ordered, "comandate")}${tile(s.received, "primite")}</div>
      <p class="small">Cost rămas: <strong>${esc(money(s.cost_left))}</strong>${s.unpriced ? ` · ${s.unpriced} fără preț` : ""} · Comandat: ${esc(money(s.ordered_cost))}
      · <a href="/inventar?tab=de-cumparat" data-link>Deschide</a></p>`),
    part("Caiet de inginerie — intrări pe săptămână", r.notebook, (s) => `${barsHtml(s.weeks.map((w) => ({ label: fmtDate(w.week_start).slice(0, 5), value: w.count, title: `Săptămâna din ${fmtDate(w.week_start)}: ${w.count}` })))}
      <p class="small">Total intrări: <strong>${s.total}</strong> · <a href="/caiet" data-link>Deschide</a></p>`),
    part("Portofoliu", r.portfolio, (s) => `<div class="stats">${s.by_status.map((b) => tile(b.count, b.label)).join("")}</div>
      <p class="small">${s.pages} pagini · <a href="/portofoliu" data-link>Deschide</a></p>`),
    part("Outreach (sezonul curent)", r.outreach, (s) => `<div class="stats">
      ${tile(s.events, "evenimente")}${tile(s.people_reached, "oameni atinși")}${tile(s.members_involved, "membri implicați")}</div>`),
    part("Postări", r.posts, (s) => `<div class="stats">
      ${tile(s.published, "publicate")}${tile(s.scheduled, "programate")}${tile(s.in_work, "în lucru")}${tile(s.overdue, "întârziate", s.overdue > 0)}</div>`),
    part(`Buget (sezonul ${r.budget && r.budget.season ? r.budget.season : ""})`, r.budget, (s) => `<div class="stats">
      ${tile(lei(s.income), "încasări")}${tile(lei(s.spent), "cheltuieli plătite")}${tile(lei(s.planned), "planificate")}${tile(lei(s.available), "cât mai avem", s.available < 0)}</div>
      <p class="small"><a href="/buget" data-link>Deschide bugetul</a></p>`),
  ].join(""));
}

// Plain CSS bars (no chart library); the numbers are in the labels too.
function barsHtml(items, fmt = (v) => v) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return `<div class="stats-bars">${items.map((i) => `<div class="stats-bar-col" title="${esc(i.title || "")}">
      <span class="stats-bar-val">${esc(String(fmt(i.value)))}</span>
      <span class="stats-bar" style="height:${Math.round((i.value / max) * 100)}%"></span>
      <span class="stats-bar-label">${esc(i.label)}</span></div>`).join("")}</div>`;
}

// ─── 4. Folosirea aplicației ───
function usageHtml(u) {
  if (failed(u)) return card("Folosirea aplicației", failed(u));
  return card("Folosirea aplicației", `
    <div class="stats">${tile(u.totals.messages, "mesaje AI (14 zile)")}${tile(usd(u.totals.cost_usd), "cost AI (14 zile)")}</div>
    <h3 class="stats-h3">Mesaje AI pe zi</h3>
    ${barsHtml(u.days.map((d) => ({ label: fmtDate(d.date).slice(0, 5), value: d.messages, title: `${fmtDate(d.date)}: ${d.messages} mesaje, ${usd(d.cost_usd)}` })))}
    <h3 class="stats-h3">Cei mai activi în chat (14 zile)</h3>
    ${u.top_members.length ? table(["Nume", "Mesaje", "Web", "WhatsApp", "Cost"], u.top_members.map((t) => `<tr>
      <td><a href="/membri/${t.id}" data-link>${esc(t.name)}</a></td><td>${t.messages}</td><td>${t.web}</td><td>${t.whatsapp}</td><td>${esc(usd(t.cost_usd))}</td></tr>`)) : emptyHtml("Niciun mesaj AI în ultimele 14 zile.")}
    <h3 class="stats-h3">Activitate pe module (ultimele 30 de zile)</h3>
    ${table(["Modul", "Număr"], u.modules_last_30_days.map((m) => `<tr><td>${esc(m.label)}</td><td>${m.count}</td></tr>`))}`);
}

export async function mountStatistici(container) {
  const state = { data: null, sort: "prioritate" };
  container.innerHTML = `<div class="container stats-page"><div class="page-header"><h1>Statistici</h1></div>
    <div id="st-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#st-body");

  function render() {
    const d = state.data;
    body.innerHTML = `<p class="muted small">Actualizat ${esc(new Date(d.generated_at).toLocaleString("ro-RO"))}. Vizibil doar pentru Team Leader și Co-Leader.</p>
      ${membersHtml(d.members, state.sort)}${attendanceHtml(d.attendance)}${regionalHtml(d.regional)}${usageHtml(d.usage)}`;
    body.querySelector("#st-sort")?.addEventListener("change", (e) => { state.sort = e.target.value; render(); });
  }

  async function load() {
    try {
      state.data = await api.get("/api/stats");
      render();
    } catch (e) {
      body.innerHTML = errorHtml(e);
      body.querySelector("[data-retry]")?.addEventListener("click", load);
    }
  }
  await load();
}
