// Outreach → Evenimente + Contacte STEM (docs/design-caiet-outreach.md §3). Definitions, audiences and rights come
// from the server (GET /api/outreach/events, /contacts).
import { api } from "../api.js";
import { esc, fmtDate, loadingHtml, errorHtml, emptyHtml, toast, openModal, busyOnClick, confirmDialog, fileField } from "../ui.js";
import { icon } from "../icons.js";

let MEMBERS = null;
async function members() {
  if (!MEMBERS) MEMBERS = (await api.get("/api/caiet/meta")).members;
  return MEMBERS;
}

// ─── Evenimente ───

export async function mountOutreachEvents(container) {
  const state = { from: "", to: "" };
  container.innerHTML = `<div class="container">
    <div class="page-header"><h1>Evenimente outreach</h1><div class="page-header-actions" id="or-actions"></div></div>
    <div class="cj-filters"><label class="field-label">De la<input class="input" type="date" id="or-from"></label>
      <label class="field-label">Până la<input class="input" type="date" id="or-to"></label></div>
    <div id="or-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#or-body");
  const actions = container.querySelector("#or-actions");
  let data;
  async function load() {
    try {
      const qs = new URLSearchParams(Object.entries(state).filter(([, v]) => v));
      data = await api.get(`/api/outreach/events?${qs}`);
    } catch (e) { body.innerHTML = errorHtml(e); return; }
    if (!state.from) container.querySelector("#or-from").value = data.range.from;
    const t = data.totals;
    actions.innerHTML = `${data.can_manage ? `<button class="btn" id="or-add">+ Eveniment</button>` : ""}
      <a class="btn btn-ghost" href="/api/outreach/events/print?from=${esc(data.range.from)}${data.range.to ? `&to=${esc(data.range.to)}` : ""}" target="_blank" rel="noopener">Tabel de impact</a>`;
    body.innerHTML = `<div class="card"><div class="stats or-stats">
        <div class="stat"><span class="stat-value">${t.events}</span><span class="stat-label">Evenimente</span></div>
        <div class="stat"><span class="stat-value">${t.people_reached}</span><span class="stat-label">Persoane atinse</span></div>
        ${data.recruited_types.map((r) => `<div class="stat"><span class="stat-value">${t[r.key]}</span><span class="stat-label">${esc(r.label)}</span></div>`).join("")}
        <div class="stat"><span class="stat-value">${t.members_involved}</span><span class="stat-label">Membri implicați</span></div>
      </div>
      <details class="or-defs"><summary>Ce numărăm (definiții FIRST)</summary><ul class="plain-list">
        ${Object.values(data.definitions).map((d) => `<li class="small">${esc(d)}</li>`).join("")}</ul></details></div>
      ${data.events.length ? `<div class="card"><div class="list">${data.events.map((e) => `<div class="list-item or-item">
        <div class="cj-main"><strong>${esc(e.name)}</strong>
          <span class="muted small">${esc(fmtDate(e.event_date))}${e.place ? ` · ${esc(e.place)}` : ""}${e.audience_label ? ` · ${esc(e.audience_label)}` : ""} · ${e.people_reached} persoane${e.recruited_total ? ` · ${e.recruited_total} recrutați` : ""}${e.files.length ? ` · ${icon("paperclip")} ${e.files.length}` : ""}</span>
          ${e.objective ? `<span class="cj-snippet">${esc(e.objective)}</span>` : ""}
          ${e.portfolio_eligible ? "" : `<span class="badge badge-warn">înainte de 1 ian 2026</span>`}
        </div><button class="btn btn-ghost btn-small" data-open="${e.id}">Detalii</button></div>`).join("")}</div></div>`
      : emptyHtml("Niciun eveniment în perioada aleasă.")}`;
  }
  container.querySelector("#or-from").addEventListener("change", (e) => { state.from = e.target.value; load(); });
  container.querySelector("#or-to").addEventListener("change", (e) => { state.to = e.target.value; load(); });
  actions.addEventListener("click", (e) => { if (e.target.closest("#or-add")) openEventForm(data, null, load); });
  body.addEventListener("click", (e) => {
    if (e.target.closest("[data-retry]")) return load();
    const b = e.target.closest("[data-open]");
    if (b) openEventDetail(data, data.events.find((x) => String(x.id) === b.dataset.open), load);
  });
  await load();
}

function openEventDetail(data, ev, reload) {
  const row = (l, v) => (v || v === 0 ? `<tr><th>${esc(l)}</th><td class="cj-text">${esc(v)}</td></tr>` : "");
  const modal = openModal(`<h3>${esc(ev.name)}</h3>
    <table class="kv-table">${row("Data", fmtDate(ev.event_date))}${row("Locul", ev.place)}${row("Public", ev.audience_label)}${row("Obiectiv", ev.objective)}
      ${row("Strategie / activitate", ev.strategy)}${row("Persoane atinse", ev.people_reached)}
      ${data.recruited_types.map((r) => row(r.label, ev[r.key])).join("")}${row("Rezultat", ev.outcome)}
      ${row("Membri", ev.members.map((m) => m.name).join(", "))}</table>
    <h4 class="or-h4">Dovezi</h4>
    ${ev.files.length ? `<ul class="plain-list">${ev.files.map((f) => `<li><a href="/api/outreach/files/${f.id}" target="_blank" rel="noopener">${esc(f.filename)}</a>
      ${ev.can_manage ? ` <button class="link-btn" data-del-file="${f.id}">Șterge</button>` : ""}</li>`).join("")}</ul>` : `<p class="muted">Nicio dovadă încă (ex. capturi de e-mail, poze, liste de participanți).</p>`}
    ${ev.can_manage ? `<div class="cj-upload">${fileField("ev-files", { multiple: true, label: "Alege fișiere" })}<button class="btn btn-small" id="ev-upload">Încarcă</button></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="ev-del">Șterge evenimentul</button><button class="btn" id="ev-edit">Editează</button></div>` : ""}`);
  const $ = (s) => modal.el.querySelector(s);
  $("#ev-edit")?.addEventListener("click", () => { modal.close(); openEventForm(data, ev, reload); });
  $("#ev-del")?.addEventListener("click", async () => {
    if (!(await confirmDialog(`Ștergi evenimentul „${ev.name}” cu tot cu dovezi?`, { danger: true }))) return;
    try { await api.del(`/api/outreach/events/${ev.id}`); modal.close(); reload(); } catch (e) { toast(e.message, "error"); }
  });
  modal.el.querySelectorAll("[data-del-file]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmDialog("Ștergi fișierul?", { danger: true }))) return;
    try { await api.del(`/api/outreach/files/${b.dataset.delFile}`); modal.close(); reload(); } catch (e) { toast(e.message, "error"); }
  }));
  const up = $("#ev-upload");
  if (up) busyOnClick(up, async () => {
    const files = $("#ev-files").files;
    if (!files.length) { toast("Alege cel puțin un fișier.", "error"); return; }
    try {
      for (const f of files) { const fd = new FormData(); fd.append("files", f); await api.upload(`/api/outreach/events/${ev.id}/files`, fd); }
      toast("Dovezi încărcate.", "success"); modal.close(); reload();
    } catch (e) { toast(e.message, "error"); }
  });
}

async function openEventForm(data, ev, reload) {
  let list;
  try { list = await members(); } catch (e) { toast(e.message, "error"); return; }
  const v = ev || { event_date: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Bucharest" }), members: [] };
  const picked = new Set(v.members.map((m) => String(m.id)));
  const num = (k, l, hint) => `<label class="field-label">${esc(l)}<input class="input" type="number" min="0" step="1" id="ef-${k}" value="${esc(v[k] ?? 0)}">${hint ? `<span class="muted small">${esc(hint)}</span>` : ""}</label>`;
  const modal = openModal(`<h3>${ev ? "Editează evenimentul" : "Eveniment nou"}</h3><div class="form cj-form">
    <label class="field-label">Nume<input class="input" id="ef-name" maxlength="200" value="${esc(v.name || "")}"></label>
    <div class="cj-row"><label class="field-label">Data<input class="input" type="date" id="ef-date" value="${esc(v.event_date)}"></label>
      <label class="field-label">Locul<input class="input" id="ef-place" maxlength="200" value="${esc(v.place || "")}"></label></div>
    <label class="field-label">Tip de public<select class="input" id="ef-audience"><option value="">—</option>${data.audiences.map((a) => `<option value="${esc(a.key)}"${a.key === v.audience_type ? " selected" : ""}>${esc(a.label)}</option>`).join("")}</select></label>
    <label class="field-label">Obiectiv<textarea class="input" id="ef-objective" rows="2">${esc(v.objective || "")}</textarea></label>
    <label class="field-label">Strategie / activitate<textarea class="input" id="ef-strategy" rows="2">${esc(v.strategy || "")}</textarea></label>
    ${num("people_reached", "Persoane atinse", data.definitions.reached)}
    <p class="muted small">${esc(data.definitions.recruited)}</p>
    <div class="cj-row">${data.recruited_types.map((r) => num(r.key, r.label)).join("")}</div>
    <label class="field-label">Rezultat<textarea class="input" id="ef-outcome" rows="2">${esc(v.outcome || "")}</textarea></label>
    <fieldset class="cj-fieldset"><legend class="field-label">Membri implicați</legend><div class="checkbox-list">
      ${list.map((m) => `<label class="checkbox-row cj-check"><input type="checkbox" value="${m.id}" data-member${picked.has(String(m.id)) ? " checked" : ""}> ${esc(m.name)}</label>`).join("")}</div></fieldset>
    <div class="form-error" id="ef-err" role="alert"></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="ef-cancel">Anulează</button><button type="button" class="btn" id="ef-save">Salvează</button></div></div>`);
  const $ = (s) => modal.el.querySelector(s);
  $("#ef-cancel").addEventListener("click", () => modal.close());
  busyOnClick($("#ef-save"), async () => {
    const body = { name: $("#ef-name").value, event_date: $("#ef-date").value, place: $("#ef-place").value, audience_type: $("#ef-audience").value || null,
      objective: $("#ef-objective").value, strategy: $("#ef-strategy").value, outcome: $("#ef-outcome").value,
      people_reached: $("#ef-people_reached").value, member_ids: [...modal.el.querySelectorAll("[data-member]:checked")].map((c) => Number(c.value)) };
    for (const r of data.recruited_types) body[r.key] = $(`#ef-${r.key}`).value;
    try {
      if (ev) await api.put(`/api/outreach/events/${ev.id}`, body); else await api.post("/api/outreach/events", body);
      toast("Eveniment salvat.", "success"); modal.close(); reload();
    } catch (e) { $("#ef-err").textContent = e.message; }
  });
}

// ─── Contacte STEM ───

export async function mountOutreachContacts(container) {
  container.innerHTML = `<div class="container">
    <div class="page-header"><h1>Contacte STEM</h1><div class="page-header-actions" id="sc-actions"></div></div>
    <p class="muted small">Profesioniști și organizații STEM cu care am vorbit: ce am învățat și ce am schimbat datorită lor (Connect). Doar numele și organizația — fără telefon sau e-mail.</p>
    <div id="sc-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#sc-body");
  let data;
  async function load() {
    try { data = await api.get("/api/outreach/contacts"); } catch (e) { body.innerHTML = errorHtml(e); return; }
    container.querySelector("#sc-actions").innerHTML = data.can_manage ? `<button class="btn" id="sc-add">+ Contact</button>` : "";
    container.querySelector("#sc-add")?.addEventListener("click", () => openContactForm(null, load));
    body.innerHTML = data.contacts.length ? `<div class="card"><div class="list">${data.contacts.map((c) => `<div class="list-item or-item">
      <div class="cj-main"><strong>${esc(c.person_name || c.organization)}</strong>
        <span class="muted small">${c.person_name && c.organization ? `${esc(c.organization)} · ` : ""}${esc(c.field || "")} · ${c.interaction_dates.map((d) => esc(fmtDate(d))).join(", ")}</span>
        ${c.learned ? `<span class="cj-snippet"><b>Am învățat:</b> ${esc(c.learned)}</span>` : ""}
        ${c.changed ? `<span class="cj-snippet"><b>Am schimbat:</b> ${esc(c.changed)}</span>` : ""}</div>
      ${c.can_manage ? `<div><button class="btn btn-ghost btn-small" data-edit="${c.id}">Editează</button> <button class="btn btn-ghost btn-small" data-del="${c.id}">Șterge</button></div>` : ""}
    </div>`).join("")}</div></div><p class="muted small">Numele persoanei se șterge automat după ${data.retention_months} luni de la ultima interacțiune; organizația și ce am învățat rămân.</p>`
      : emptyHtml("Niciun contact încă.");
  }
  body.addEventListener("click", async (e) => {
    if (e.target.closest("[data-retry]")) return load();
    const ed = e.target.closest("[data-edit]");
    if (ed) return openContactForm(data.contacts.find((c) => String(c.id) === ed.dataset.edit), load);
    const del = e.target.closest("[data-del]");
    if (del && (await confirmDialog("Ștergi contactul?", { danger: true }))) {
      try { await api.del(`/api/outreach/contacts/${del.dataset.del}`); load(); } catch (err) { toast(err.message, "error"); }
    }
  });
  await load();
}

function openContactForm(c, reload) {
  const v = c || { interaction_dates: [new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Bucharest" })] };
  const modal = openModal(`<h3>${c ? "Editează contactul" : "Contact STEM nou"}</h3><div class="form cj-form">
    <label class="field-label">Persoană (prenume și nume, opțional)<input class="input" id="cc-person" maxlength="120" value="${esc(v.person_name || "")}"></label>
    <label class="field-label">Organizație<input class="input" id="cc-org" maxlength="200" value="${esc(v.organization || "")}"></label>
    <label class="field-label">Domeniu<input class="input" id="cc-field" maxlength="200" placeholder="ex. inginerie mecanică, programare embedded" value="${esc(v.field || "")}"></label>
    <label class="field-label">Date ale interacțiunilor (AAAA-LL-ZZ, separate prin virgulă)<input class="input" id="cc-dates" value="${esc(v.interaction_dates.join(", "))}"></label>
    <label class="field-label">Ce am învățat<textarea class="input" id="cc-learned" rows="3">${esc(v.learned || "")}</textarea></label>
    <label class="field-label">Ce am schimbat datorită lor<textarea class="input" id="cc-changed" rows="3">${esc(v.changed || "")}</textarea></label>
    <div class="form-error" id="cc-err" role="alert"></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="cc-cancel">Anulează</button><button type="button" class="btn" id="cc-save">Salvează</button></div></div>`);
  const $ = (s) => modal.el.querySelector(s);
  $("#cc-cancel").addEventListener("click", () => modal.close());
  busyOnClick($("#cc-save"), async () => {
    const body = { person_name: $("#cc-person").value, organization: $("#cc-org").value, field: $("#cc-field").value,
      interaction_dates: $("#cc-dates").value, learned: $("#cc-learned").value, changed: $("#cc-changed").value };
    try {
      if (c) await api.put(`/api/outreach/contacts/${c.id}`, body); else await api.post("/api/outreach/contacts", body);
      toast("Contact salvat.", "success"); modal.close(); reload();
    } catch (e) { $("#cc-err").textContent = e.message; }
  });
}
