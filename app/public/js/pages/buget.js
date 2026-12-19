// Buget (docs/design-buget.md): balance + planned vs spent for everyone; line items, forms and exports only with the
// rights the server sends in `summary.can` (policy.js budget.*). Every amount shown is RON unless stated.
import { api } from "../api.js";
import { esc, fmtDate, loadingHtml, errorHtml, emptyHtml, toast, openModal, busyOnClick, fileField, todayLocal } from "../ui.js";

const nf = new Intl.NumberFormat("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const lei = (v) => `${nf.format(Number(v) || 0)} lei`;

// Acasă card (GET /api/home `budget`).
export function budgetHomeCardHtml(b) {
  return `<a class="card budget-home" href="/buget" data-link>
      <div class="card-header"><h2>Cât mai avem</h2><span class="small">Buget →</span></div>
      <div class="budget-hero ${b.available < 0 ? "budget-neg" : ""}">${esc(lei(b.available))}</div>
      ${b.planned ? `<p class="muted small">După cheltuielile planificate: ${esc(lei(b.after_planned))}</p>` : ""}
    </a>`;
}

function barHtml(c) {
  if (c.budget == null) return `<span class="muted small">fără buget</span>`;
  const used = c.spent + c.planned;
  const pct = c.budget > 0 ? Math.min(100, Math.round((c.spent / c.budget) * 100)) : 100;
  const pctPlanned = c.budget > 0 ? Math.min(100 - pct, Math.round((c.planned / c.budget) * 100)) : 0;
  const over = used > c.budget;
  return `<div class="budget-bar" role="img" aria-label="${esc(`${c.label}: cheltuit ${lei(c.spent)} din ${lei(c.budget)}`)}" title="Cheltuit ${esc(lei(c.spent))}${c.planned ? `, planificat ${esc(lei(c.planned))}` : ""} din ${esc(lei(c.budget))}">
      <span class="budget-bar-fill ${c.spent > c.budget ? "over" : ""}" style="width:${pct}%"></span><span class="budget-bar-planned ${over ? "over" : ""}" style="width:${pctPlanned || (over && !pct ? 100 : 0)}%"></span>
    </div>`;
}

function categoriesHtml(s) {
  const rows = s.categories.filter((c) => c.spent || c.planned || c.budget != null);
  if (!rows.length) return emptyHtml("Nicio cheltuială și niciun buget în acest sezon.");
  return `<div class="budget-cats">${rows.map((c) => {
    const over = c.budget != null && c.remaining < 0;
    return `<div class="budget-cat">
      <div class="budget-cat-head"><strong>${esc(c.label)}</strong>
        <span class="small">${esc(lei(c.spent))}${c.budget != null ? ` din ${esc(lei(c.budget))}` : ""}</span></div>
      ${barHtml(c)}
      <div class="muted small">${c.planned ? `Planificat: ${esc(lei(c.planned))}` : ""}${c.planned && c.budget != null ? " · " : ""}${c.budget != null
        ? (over ? `<span class="budget-over">${c.spent > c.budget ? "Depășit" : "Cu cele planificate, peste buget"} cu ${esc(lei(-c.remaining))}</span>` : `Rămas: ${esc(lei(c.remaining))}`) : ""}</div>
    </div>`;
  }).join("")}</div>
  <p class="muted small">Bara plină = cheltuit; partea deschisă = planificat, încă neplătit.</p>`;
}

function entryHtml(e) {
  const isIn = e.kind === "incasare";
  const title = isIn ? `${e.source_type_label}: ${e.source_name}` : e.description;
  const meta = [
    fmtDate(e.date),
    isIn ? null : e.category_label,
    !isIn && e.supplier ? e.supplier : null,
    e.currency !== "RON" ? `${nf.format(e.amount)} ${e.currency} × ${e.exchange_rate}` : null,
    !isIn && e.paid_by ? `plătit de ${e.paid_by}` : null,
    e.created_by_name ? `înregistrat de ${e.created_by_name}` : null,
  ].filter(Boolean).map(esc).join(" · ");
  const badges = [
    isIn ? `<span class="badge badge-ok">Încasare</span>` : `<span class="badge ${e.status === "platita" ? "" : "badge-warn"}">${esc(e.status_label)}</span>`,
    e.sponsor_level ? `<span class="badge">${esc(e.sponsor_level.label)}</span>` : "",
    e.reimburse_status ? `<span class="badge ${e.reimburse_status === "de_rambursat" ? "badge-warn" : ""}">${esc(e.reimburse_status_label)}: ${esc(e.reimburse_to_name || "")}</span>` : "",
    e.deleted_at ? `<span class="badge badge-danger">Șters</span>` : "",
  ].join(" ");
  return `<div class="list-item budget-entry ${e.deleted_at ? "done" : ""}" data-id="${e.id}">
      <div class="budget-entry-main">
        <strong>${esc(title)}</strong>
        <div class="muted small">${meta}</div>
        ${!isIn && e.approval ? `<div class="muted small">Aprobare (${esc(e.approval.article)}): ${esc(e.approval.label)}</div>` : ""}
        ${e.notes ? `<div class="small">${esc(e.notes)}</div>` : ""}
        ${e.deleted_at ? `<div class="small budget-over">Șters de ${esc(e.deleted_by_name || "")}: ${esc(e.delete_reason || "")}</div>` : ""}
        <div class="budget-badges">${badges}</div>
      </div>
      <div class="budget-entry-side">
        <span class="budget-amount ${isIn ? "in" : "out"}">${isIn ? "+" : "−"}${esc(lei(e.amount_ron))}</span>
        <div class="budget-actions">
          ${e.file ? `<a class="btn btn-ghost btn-small" href="/api/budget/entries/${e.id}/file" target="_blank" rel="noopener">Document</a>` : ""}
          ${e.can_edit ? `<button class="btn btn-ghost btn-small" data-edit="${e.id}">Editează</button>` : ""}
          ${e.can_delete ? `<button class="btn btn-ghost btn-small" data-del="${e.id}">Șterge</button>` : ""}
        </div>
      </div>
    </div>`;
}

export async function mountBuget(container) {
  const state = { season: null, kind: "", category: "", deleted: false, s: null, entries: [], members: null };
  container.innerHTML = `<div class="container"><div class="page-header"><h1>Buget</h1>
      <div class="page-header-actions" id="bg-actions"></div></div><div id="bg-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#bg-body");
  const actions = container.querySelector("#bg-actions");

  async function load() {
    try {
      state.s = await api.get(`/api/budget/summary${state.season ? `?season=${encodeURIComponent(state.season)}` : ""}`);
      state.season = state.s.season;
      render();
      if (state.s.can.view_details) await loadEntries();
    } catch (e) {
      body.innerHTML = errorHtml(e);
      body.querySelector("[data-retry]")?.addEventListener("click", load);
    }
  }

  function render() {
    const s = state.s;
    const can = s.can;
    actions.innerHTML = [
      can.record_income ? `<button class="btn" data-new="incasare">+ Încasare</button>` : "",
      can.record_expense ? `<button class="btn" data-new="cheltuiala">+ Cheltuială</button>` : "",
      can.manage_plan ? `<button class="btn btn-ghost" id="bg-plan">Buget sezon</button>` : "",
      can.export ? `<a class="btn btn-ghost" href="/api/budget/export/csv?season=${esc(s.season)}">Export CSV</a>
        <a class="btn btn-ghost" href="/api/budget/export/html?season=${esc(s.season)}" target="_blank" rel="noopener">Printează</a>` : "",
    ].join("");
    const b = s.balance;
    const t = s.season_totals;
    body.innerHTML = `
      <div class="card">
        <div class="stats">
          <div class="stat"><span class="stat-value budget-stat ${b.available < 0 ? "budget-neg" : ""}">${esc(lei(b.available))}</span><span class="stat-label">Cât mai avem</span></div>
          <div class="stat"><span class="stat-value budget-stat">${esc(lei(b.after_planned))}</span><span class="stat-label">După cele planificate</span></div>
        </div>
        <p class="muted small budget-note">Încasări − cheltuieli plătite, din toate sezoanele. Banii se încasează și se plătesc prin ${esc(s.catalog.partner)} (${esc(s.catalog.partner_article)}).</p>
      </div>
      <div class="card">
        <div class="card-header"><h2>Sezonul ${esc(s.season)}</h2>
          ${s.seasons.length > 1 ? `<select class="input input-small" id="bg-season" aria-label="Sezon">${s.seasons.map((x) => `<option ${x === s.season ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>` : ""}</div>
        <div class="stats budget-season">
          <div class="stat"><span class="stat-value budget-stat">${esc(lei(t.income))}</span><span class="stat-label">Încasat</span></div>
          <div class="stat"><span class="stat-value budget-stat">${esc(lei(t.spent))}</span><span class="stat-label">Cheltuit</span></div>
          ${t.has_plan ? `<div class="stat"><span class="stat-value budget-stat">${esc(lei(t.budget))}</span><span class="stat-label">Buget planificat</span></div>` : ""}
        </div>
        <h3 class="budget-sub">Pe categorii</h3>
        ${categoriesHtml(s)}
      </div>
      ${can.view_details ? `<div class="card"><div class="card-header"><h2>Înregistrări</h2></div>
        <div class="filters budget-filters">
          <select class="input input-small" id="bg-kind" aria-label="Tip"><option value="">Toate</option><option value="incasare">Încasări</option><option value="cheltuiala">Cheltuieli</option></select>
          <select class="input input-small" id="bg-cat" aria-label="Categorie"><option value="">Toate categoriile</option>${s.catalog.expense_categories.map((c) => `<option value="${esc(c.key)}">${esc(c.label)}</option>`).join("")}</select>
          <label class="budget-check"><input type="checkbox" id="bg-del"> și cele șterse</label>
        </div>
        <div id="bg-list">${loadingHtml()}</div></div>` : ""}`;
    body.querySelector("#bg-season")?.addEventListener("change", (e) => { state.season = e.target.value; load(); });
    if (!can.view_details) return;
    const kindSel = body.querySelector("#bg-kind");
    const catSel = body.querySelector("#bg-cat");
    kindSel.value = state.kind;
    catSel.value = state.category;
    body.querySelector("#bg-del").checked = state.deleted;
    kindSel.addEventListener("change", () => { state.kind = kindSel.value; if (state.kind === "incasare") { state.category = ""; catSel.value = ""; } loadEntries(); });
    catSel.addEventListener("change", () => { state.category = catSel.value; if (state.category) { state.kind = "cheltuiala"; kindSel.value = "cheltuiala"; } loadEntries(); });
    body.querySelector("#bg-del").addEventListener("change", (e) => { state.deleted = e.target.checked; loadEntries(); });
  }

  async function loadEntries() {
    const list = body.querySelector("#bg-list");
    if (!list) return;
    const qs = new URLSearchParams({ season: state.season });
    if (state.kind) qs.set("kind", state.kind);
    if (state.category) qs.set("category", state.category);
    if (state.deleted) qs.set("include_deleted", "1");
    try {
      state.entries = await api.get(`/api/budget/entries?${qs}`);
      list.innerHTML = state.entries.length ? `<div class="list">${state.entries.map(entryHtml).join("")}</div>` : emptyHtml("Nicio înregistrare.");
    } catch (e) { list.innerHTML = errorHtml(e); }
  }

  actions.addEventListener("click", (e) => {
    const n = e.target.closest("[data-new]");
    if (n) return openEntryForm(n.dataset.new, null);
    if (e.target.closest("#bg-plan")) openPlanForm();
  });
  body.addEventListener("click", async (e) => {
    const ed = e.target.closest("[data-edit]");
    if (ed) { const x = state.entries.find((r) => r.id === Number(ed.dataset.edit)); if (x) openEntryForm(x.kind, x); return; }
    const del = e.target.closest("[data-del]");
    if (del) openDeleteForm(state.entries.find((r) => r.id === Number(del.dataset.del)));
  });

  async function members() {
    if (!state.members) {
      try { state.members = (await api.get("/api/members")).filter((m) => m.status !== "iesit"); } catch (e) { state.members = []; }
    }
    return state.members;
  }

  async function openEntryForm(kind, entry) {
    const s = state.s;
    const c = s.catalog;
    const v = entry || {};
    const isIn = kind === "incasare";
    const people = isIn ? [] : await members();
    const opt = (list, cur) => list.map((x) => `<option value="${esc(x.key)}" ${x.key === cur ? "selected" : ""}>${esc(x.label)}</option>`).join("");
    const modal = openModal(`
      <h3>${entry ? "Editează" : "Adaugă"} ${isIn ? "încasare" : "cheltuială"}</h3>
      <div class="form">
        <div class="budget-row">
          <label class="field-label">Sumă<input class="input" id="bf-amount" type="number" inputmode="decimal" min="0.01" step="0.01" value="${esc(v.amount ?? "")}"></label>
          <label class="field-label">Monedă<select class="input" id="bf-cur">${c.currencies.map((x) => `<option ${x === (v.currency || "RON") ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
          <label class="field-label" id="bf-rate-wrap">Curs (lei / unitate)<input class="input" id="bf-rate" type="number" inputmode="decimal" min="0" step="0.0001" value="${esc(v.exchange_rate ?? "")}"></label>
        </div>
        <p class="muted small" id="bf-ron"></p>
        <label class="field-label">Data<input class="input" id="bf-date" type="date" value="${esc(v.date || todayLocal())}"></label>
        ${isIn ? `
          <label class="field-label">Sursa<select class="input" id="bf-src">${opt(c.income_sources, v.source_type || "sponsor")}</select></label>
          <label class="field-label">Nume (firmă, persoană, instituție)<input class="input" id="bf-srcname" maxlength="200" value="${esc(v.source_name || "")}"></label>
          <p class="muted small">Nivel sponsor: Bronze de la 500 lei, Silver de la 1.500, Gold de la 5.000.</p>`
        : `
          <label class="field-label">Categorie<select class="input" id="bf-cat">${opt(c.expense_categories, v.category || "piese_robot")}</select></label>
          <label class="field-label">Descriere<input class="input" id="bf-desc" maxlength="500" value="${esc(v.description || "")}"></label>
          <label class="field-label">Furnizor<input class="input" id="bf-sup" maxlength="200" value="${esc(v.supplier || "")}"></label>
          <label class="field-label">Status<select class="input" id="bf-status">${opt(c.expense_statuses, v.status || "planificata")}</select></label>
          <label class="field-label">Cine a plătit<input class="input" id="bf-paid" maxlength="200" placeholder="${esc(c.partner)}" value="${esc(v.paid_by || "")}"></label>
          <label class="field-label">Decontare<select class="input" id="bf-reimb"><option value="">Nu e nevoie</option>${opt(c.reimburse_statuses, v.reimburse_status)}</select></label>
          <div class="budget-row" id="bf-reimb-wrap">
            <label class="field-label">Membrul<select class="input" id="bf-rmem"><option value="">— altcineva —</option>${people.map((m) => `<option value="${m.id}" ${m.id === v.reimburse_to_member_id ? "selected" : ""}>${esc(m.name || m.full_name)}</option>`).join("")}</select></label>
            <label class="field-label" id="bf-rname-wrap">Nume<input class="input" id="bf-rname" maxlength="200" value="${esc(v.reimburse_to_member_id ? "" : v.reimburse_to_name || "")}"></label>
          </div>
          <p class="muted small" id="bf-approval"></p>`}
        <label class="field-label">Notă<textarea class="input" id="bf-notes" rows="2" maxlength="2000">${esc(v.notes || "")}</textarea></label>
        <div class="field-label">${isIn ? "Contract / extras" : "Factură / bon"}${v.file ? ` — acum: ${esc(v.file.name)}` : ""} (opțional)
          ${fileField("bf-file", { accept: ".pdf,image/*" })}<span class="muted small">Max ${esc(c.max_file_mb)} MB.</span></div>
        <div class="form-error" id="bf-err" role="alert"></div>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" id="bf-cancel">Anulează</button><button type="button" class="btn" id="bf-save">Salvează</button></div>
      </div>`);
    const $ = (sel) => modal.el.querySelector(sel);
    const sync = () => {
      const foreign = $("#bf-cur").value !== c.base_currency;
      $("#bf-rate-wrap").classList.toggle("hidden", !foreign);
      const amount = Number($("#bf-amount").value) || 0;
      const ronValue = foreign ? amount * (Number($("#bf-rate").value) || 0) : amount;
      $("#bf-ron").textContent = foreign && ronValue ? `≈ ${lei(ronValue)}` : "";
      if (!isIn) {
        $("#bf-reimb-wrap").classList.toggle("hidden", !$("#bf-reimb").value);
        $("#bf-rname-wrap").classList.toggle("hidden", !!$("#bf-rmem").value);
        const cat = s.categories.find((x) => x.key === $("#bf-cat").value);
        const a = c.approval;
        const unplanned = !cat || !cat.budget;
        const who = ronValue > a.co_leader_up_to || (unplanned && ronValue > a.unplanned_mentor_above) ? "Team Leader + cel puțin un mentor"
          : ronValue >= a.tl_alone_below ? "Team Leader + Co-Leader" : "Team Leader";
        $("#bf-approval").textContent = ronValue ? `Aprobare înainte de cheltuială (${c.approval_article}): ${who}.` : "";
      }
    };
    modal.el.addEventListener("input", sync);
    modal.el.addEventListener("change", sync);
    sync();
    $("#bf-cancel").addEventListener("click", () => modal.close());
    busyOnClick($("#bf-save"), async () => {
      const err = $("#bf-err");
      err.textContent = "";
      const data = { kind, amount: $("#bf-amount").value, currency: $("#bf-cur").value, exchange_rate: $("#bf-rate").value, date: $("#bf-date").value, notes: $("#bf-notes").value };
      if (isIn) Object.assign(data, { source_type: $("#bf-src").value, source_name: $("#bf-srcname").value });
      else {
        Object.assign(data, { category: $("#bf-cat").value, description: $("#bf-desc").value, supplier: $("#bf-sup").value, status: $("#bf-status").value,
          paid_by: $("#bf-paid").value, reimburse_status: $("#bf-reimb").value || null });
        if (data.reimburse_status) Object.assign(data, { reimburse_to_member_id: $("#bf-rmem").value || null, reimburse_to_name: $("#bf-rmem").value ? null : $("#bf-rname").value });
      }
      const file = $("#bf-file").files[0];
      if (file && file.size > c.max_file_mb * 1048576) { err.textContent = `Fișierul depășește ${c.max_file_mb} MB.`; return; }
      try {
        if (entry) {
          delete data.kind;
          await api.put(`/api/budget/entries/${entry.id}`, data);
          if (file) { const fd = new FormData(); fd.append("file", file); await api.upload(`/api/budget/entries/${entry.id}/file`, fd); }
        } else if (file) {
          const fd = new FormData();
          for (const [k, val] of Object.entries(data)) if (val != null) fd.append(k, val);
          fd.append("file", file);
          await api.upload("/api/budget/entries", fd);
        } else {
          await api.post("/api/budget/entries", data);
        }
        toast("Salvat.", "success");
        modal.close();
        load();
      } catch (e) { err.textContent = e.message; }
    });
  }

  function openPlanForm() {
    const s = state.s;
    const modal = openModal(`
      <h3>Bugetul sezonului ${esc(s.season)}</h3>
      <p class="muted small">Suma planificată pe fiecare categorie (Art. 46.1). Gol = fără buget pentru categoria aceea.</p>
      <div class="form">
        ${s.categories.map((c) => `<label class="field-label">${esc(c.label)}<input class="input" type="number" inputmode="decimal" min="0" step="0.01" data-plan="${esc(c.key)}" value="${esc(c.budget ?? "")}"></label>`).join("")}
        <div class="form-error" id="bp-err" role="alert"></div>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" id="bp-cancel">Anulează</button><button type="button" class="btn" id="bp-save">Salvează</button></div>
      </div>`);
    modal.el.querySelector("#bp-cancel").addEventListener("click", () => modal.close());
    busyOnClick(modal.el.querySelector("#bp-save"), async () => {
      const lines = [...modal.el.querySelectorAll("[data-plan]")].map((i) => ({ category: i.dataset.plan, amount: i.value.trim() || null }));
      try {
        await api.put("/api/budget/plan", { season: s.season, lines });
        toast("Bugetul sezonului a fost salvat.", "success");
        modal.close();
        load();
      } catch (e) { modal.el.querySelector("#bp-err").textContent = e.message; }
    });
  }

  function openDeleteForm(entry) {
    if (!entry) return;
    const modal = openModal(`
      <h3>Șterge înregistrarea</h3>
      <p>${esc(entry.kind === "incasare" ? entry.source_name : entry.description)} — ${esc(lei(entry.amount_ron))}</p>
      <p class="muted small">Rămâne în istoric (vizibilă la „și cele șterse”), dar nu mai intră în sold.</p>
      <div class="form">
        <label class="field-label">Motivul<input class="input" id="bd-reason" maxlength="300"></label>
        <div class="form-error" id="bd-err" role="alert"></div>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" id="bd-cancel">Anulează</button><button type="button" class="btn btn-danger" id="bd-ok">Șterge</button></div>
      </div>`);
    modal.el.querySelector("#bd-cancel").addEventListener("click", () => modal.close());
    busyOnClick(modal.el.querySelector("#bd-ok"), async () => {
      try {
        await api.del(`/api/budget/entries/${entry.id}`, { reason: modal.el.querySelector("#bd-reason").value });
        toast("Înregistrarea a fost ștearsă.", "success");
        modal.close();
        load();
      } catch (e) { modal.el.querySelector("#bd-err").textContent = e.message; }
    });
  }

  await load();
}
