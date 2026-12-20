// Caiet de inginerie (docs/design-caiet-outreach.md §2): list with filters, entry detail, add/edit form, files,
// printable export. Lists (subsystems, types, awards) and every right come from the server.
import { api } from "../api.js";
import { esc, fmtDate, loadingHtml, errorHtml, emptyHtml, toast, openModal, busyOnClick, confirmDialog, fileField } from "../ui.js";
import * as router from "../router.js";
import { activeCount, clearedFilters, filtersLabel, caietLocation, LIST_URL } from "../caiet-model.js";
import { currentUser } from "../app.js";
import { icon } from "../icons.js";

let META = null;
async function meta() {
  if (!META) META = await api.get("/api/caiet/meta");
  return META;
}
const label = (list, key) => (list.find((x) => x.key === key) || {}).label || key;
const TEXTS = ["work_done", "decision", "options_compared", "decision_reason", "test_method", "test_result", "lesson", "next_steps"];

function awardChips(m, awards) {
  return awards.map((a) => `<span class="badge cj-award">${esc(label(m.awards, a))}</span>`).join(" ");
}

function entryCard(m, e) {
  const main = e.test_result || e.decision || e.lesson || e.work_done || "";
  return `<a class="list-item cj-item" href="/caiet/${e.id}" data-link>
    <div class="cj-main">
      <strong>${esc(e.title)}</strong>
      <span class="muted small">${esc(fmtDate(e.entry_date))} · ${esc(e.subsystem_label)} · ${esc(e.type_label)} · ${esc(e.authors.map((a) => a.name).join(", "))}${e.files.length ? ` · ${icon("paperclip")} ${e.files.length}` : ""}</span>
      ${main ? `<span class="cj-snippet">${esc(main.slice(0, 180))}</span>` : ""}
      <span>${awardChips(m, e.awards)}${e.portfolio_eligible ? "" : ` <span class="badge badge-warn">înainte de ${esc(fmtDate(m.evidence_from))}</span>`}</span>
    </div></a>`;
}

const opts = (list, selected, empty) => `${empty ? `<option value="">${esc(empty)}</option>` : ""}${list.map((x) => `<option value="${esc(x.key)}"${x.key === selected ? " selected" : ""}>${esc(x.label)}</option>`).join("")}`;

export async function mountCaiet(container) {
  container.innerHTML = `<div class="container">
    <div class="page-header"><h1>Caiet de inginerie</h1><div class="page-header-actions" id="cj-actions"></div></div>
    <p class="muted small cj-intro">Scrie aici tot ce lucrați, decideți, testați și învățați — din ce e notat acum se scrie portofoliul FTC.
      Rapid de pe WhatsApp sau din Chat AI: „jurnal: am testat intake-ul, 9 din 10 bile” (poți trimite și o poză).</p>
    <div id="cj-filters"></div><div id="cj-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#cj-body");
  let m;
  try { m = await meta(); } catch (e) { body.innerHTML = errorHtml(e); return; }
  const state = { subsystem: "", award: "", type: "", author_id: "", from: "", to: "", q: "" };
  container.querySelector("#cj-actions").innerHTML = `${m.can_create ? `<button class="btn" id="cj-add">+ Intrare nouă</button>` : ""}
    <button class="btn btn-ghost" id="cj-print">Printează</button>`;
  // Only the search stays in sight; the other filters open under „Filtre” (with how many are active and a way to clear them).
  container.querySelector("#cj-filters").innerHTML = `<div class="cj-fbar" role="search">
      <label class="cj-search"><span class="sr-only">Caută</span><input class="input" type="search" data-f="q" placeholder="Caută în caiet…" autocomplete="off"></label>
      <button type="button" class="btn btn-ghost" id="cj-ftoggle" aria-expanded="false" aria-controls="cj-fpanel"><span id="cj-ftext">Filtre</span></button>
      <button type="button" class="btn btn-ghost hidden" id="cj-fclear">Șterge filtrele</button>
    </div>
    <div class="cj-filters hidden" id="cj-fpanel">
      <label class="field-label">Subsistem<select class="input" data-f="subsystem">${opts(m.subsystems, "", "Toate")}</select></label>
      <label class="field-label">Premiu<select class="input" data-f="award">${opts(m.awards, "", "Toate")}</select></label>
      <label class="field-label">Tip<select class="input" data-f="type">${opts(m.types, "", "Toate")}</select></label>
      <label class="field-label">Autor<select class="input" data-f="author_id"><option value="">Toți</option>${m.members.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select></label>
      <label class="field-label">De la<input class="input" type="date" data-f="from"></label>
      <label class="field-label">Până la<input class="input" type="date" data-f="to"></label>
    </div>`;
  const $ = (sel) => container.querySelector(sel);
  const syncFilters = () => {
    const n = activeCount(state);
    $("#cj-ftext").textContent = filtersLabel(n);
    $("#cj-ftoggle").classList.toggle("cj-active", n > 0);
    $("#cj-fclear").classList.toggle("hidden", n === 0);
  };
  const clearAll = () => {
    Object.assign(state, clearedFilters(state));
    container.querySelectorAll("#cj-fpanel [data-f]").forEach((el) => { el.value = ""; });
    syncFilters();
    load();
  };

  let seq = 0;
  async function load() {
    const my = ++seq;
    const qs = new URLSearchParams(Object.entries(state).filter(([, v]) => v));
    try {
      const d = await api.get(`/api/caiet?${qs}`);
      if (my !== seq) return;
      body.innerHTML = d.entries.length ? `<div class="card"><div class="list">${d.entries.map((e) => entryCard(m, e)).join("")}</div></div>`
        : `${emptyHtml("Nicio intrare pentru căutarea sau filtrele alese.")}${activeCount(state) ? `<p class="ep-reset"><button type="button" class="btn btn-ghost" data-clear>Șterge filtrele</button></p>` : ""}`;
    } catch (e) {
      if (my === seq) body.innerHTML = errorHtml(e);
    }
  }
  let timer = null;
  container.querySelector("#cj-filters").addEventListener("input", (e) => {
    const f = e.target.dataset.f;
    if (!f) return;
    state[f] = e.target.value.trim();
    syncFilters();
    clearTimeout(timer);
    timer = setTimeout(load, f === "q" ? 300 : 0);
  });
  $("#cj-ftoggle").addEventListener("click", () => {
    const open = $("#cj-fpanel").classList.toggle("hidden") === false;
    $("#cj-ftoggle").setAttribute("aria-expanded", String(open));
  });
  $("#cj-fclear").addEventListener("click", clearAll);
  body.addEventListener("click", (e) => {
    if (e.target.closest("[data-retry]")) load();
    if (e.target.closest("[data-clear]")) clearAll();
  });
  container.querySelector("#cj-add")?.addEventListener("click", () => openEntryForm(m, null, (entry) => router.navigate(`/caiet/${entry.id}`)));
  container.querySelector("#cj-print").addEventListener("click", () => {
    const qs = new URLSearchParams(Object.entries({ subsystem: state.subsystem, award: state.award, from: state.from, to: state.to }).filter(([, v]) => v));
    window.open(`/api/caiet/print?${qs}`, "_blank", "noopener");
  });

  // ─── The entry opens as a pop-up with its own address (/caiet/:id): Back closes it, a pasted link opens it over the list ───
  let popup = null; // { id, modal }
  let silent = false; // closing the popup because the address changed (not the user's X / Escape)
  let disposed = false;

  function closePopup() {
    if (!popup) return;
    const p = popup;
    popup = null;
    silent = true;
    try { p.modal.close(); } finally { silent = false; }
  }
  // The user closed it (X, Escape, backdrop): leave its history entry; a pasted link has none, so only the address changes.
  function userClosed() {
    if (silent || disposed) return;
    popup = null;
    if (history.state && history.state.cj) history.back();
    else history.replaceState({}, "", LIST_URL);
  }

  async function openEntry(id) {
    if (popup && popup.id === id) return;
    closePopup();
    const modal = openModal(`<div id="cj-entry">${loadingHtml()}</div>`, { onClose: userClosed });
    modal.el.querySelector(".modal").classList.add("modal-wide");
    const mine = { id, modal };
    popup = mine;
    const root = modal.el.querySelector("#cj-entry");
    const reload = async () => { await renderEntry(root, id, { m, isCurrent: () => popup === mine, close: () => modal.close(), changed: load }); };
    await reload();
  }

  function handle(pathname, search, initial) {
    const loc = caietLocation(pathname, search);
    if (!loc) return false;
    if (loc.entryId) {
      // opened from the list: this history entry belongs to the popup, so closing it goes Back
      if (!initial && !popup && !(history.state && history.state.cj)) history.replaceState({ ...(history.state || {}), cj: 1 }, "", location.href);
      openEntry(loc.entryId);
    } else closePopup();
    return true;
  }
  const cleanup = () => { disposed = true; clearTimeout(timer); closePopup(); };
  cleanup.onLocation = (pathname, search) => handle(pathname, search, false);

  await load();
  handle(location.pathname, location.search, true);
  return cleanup;
}

// The entry's content inside the popup. `ctx.changed` reloads the list behind it (after an edit or delete).
async function renderEntry(root, id, ctx) {
  const { m } = ctx;
  let e;
  try { e = await api.get(`/api/caiet/${id}`); }
  catch (err) {
    if (!ctx.isCurrent()) return;
    root.innerHTML = `<h2 id="cj-entry-title" tabindex="-1">Intrare din caiet</h2>${errorHtml(err)}<p><button type="button" class="btn btn-ghost" data-close>Închide</button></p>`;
    root.closest(".modal").setAttribute("aria-labelledby", "cj-entry-title");
    root.querySelector("[data-retry]")?.addEventListener("click", () => renderEntry(root, id, ctx));
    root.querySelector("[data-close]").addEventListener("click", ctx.close);
    return;
  }
  if (!ctx.isCurrent()) return;
  const reload = () => { renderEntry(root, id, ctx); ctx.changed(); };
  const fields = TEXTS.filter((k) => e[k]).map((k) => `<tr><th>${esc(m.field_labels[k])}</th><td class="cj-text">${esc(e[k])}${k === "test_result" && e.test_value !== null ? ` <span class="badge">${esc(e.test_value)}${e.test_unit ? ` ${esc(e.test_unit)}` : ""}</span>` : ""}</td></tr>`).join("");
  const images = e.files.filter((f) => f.is_image);
  const others = e.files.filter((f) => !f.is_image);
  root.innerHTML = `
    <div class="page-header cj-entry-head"><h2 id="cj-entry-title" tabindex="-1">${esc(e.title)}</h2><div class="page-header-actions">
      ${e.can_edit ? `<button class="btn btn-ghost" id="cj-edit">Editează</button>` : ""}
      ${e.can_delete ? `<button class="btn btn-ghost" id="cj-del">Șterge</button>` : ""}</div></div>
    <div class="card">
      <p class="muted">${esc(fmtDate(e.entry_date))} · ${esc(e.subsystem_label)} · ${esc(e.type_label)} · ${esc(e.authors.map((a) => a.name).join(", "))}${e.session ? ` · ședința din ${esc(fmtDate(e.session.date))}${e.session.title ? ` (${esc(e.session.title)})` : ""}` : ""}</p>
      <p>${awardChips(m, e.awards)}${e.portfolio_eligible ? "" : ` <span class="badge badge-warn">înainte de ${esc(fmtDate(m.evidence_from))} — nu contează la portofoliu</span>`}</p>
      <table class="kv-table">${fields}</table>
    </div>
    <div class="card"><div class="card-header"><h3>Poze și fișiere</h3></div>
      ${images.length ? `<div class="cj-photos">${images.map((f) => `<figure><a href="/api/caiet/files/${f.id}?original=1" target="_blank" rel="noopener"><img src="/api/caiet/files/${f.id}" alt="${esc(f.filename)}" loading="lazy"></a>
        ${e.can_edit ? `<button class="link-btn" data-del-file="${f.id}">Șterge</button>` : ""}</figure>`).join("")}</div>` : ""}
      ${others.length ? `<ul class="plain-list">${others.map((f) => `<li><a href="/api/caiet/files/${f.id}" target="_blank" rel="noopener">${esc(f.filename)}</a>
        ${e.can_edit ? ` <button class="link-btn" data-del-file="${f.id}">Șterge</button>` : ""}</li>`).join("")}</ul>` : ""}
      ${!e.files.length ? `<p class="muted">Nicio poză sau fișier.</p>` : ""}
      ${e.can_edit ? `<div class="cj-upload">${fileField("cj-files", { multiple: true, label: "Alege poze / fișiere" })}<button class="btn btn-small" id="cj-upload">Încarcă</button></div>` : ""}
    </div>`;
  root.closest(".modal").setAttribute("aria-labelledby", "cj-entry-title");
  root.querySelector("#cj-entry-title").focus({ preventScroll: true });
  root.querySelector("#cj-edit")?.addEventListener("click", () => openEntryForm(m, e, reload));
  root.querySelector("#cj-del")?.addEventListener("click", async () => {
    if (!(await confirmDialog(`Ștergi intrarea „${e.title}” cu tot cu fișiere?`, { danger: true }))) return;
    try { await api.del(`/api/caiet/${e.id}`); toast("Intrare ștearsă.", "success"); ctx.close(); ctx.changed(); } catch (err) { toast(err.message, "error"); }
  });
  root.querySelectorAll("[data-del-file]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmDialog("Ștergi fișierul?", { danger: true }))) return;
    try { await api.del(`/api/caiet/files/${b.dataset.delFile}`); reload(); } catch (err) { toast(err.message, "error"); }
  }));
  const up = root.querySelector("#cj-upload");
  if (up) busyOnClick(up, async () => {
    const input = root.querySelector("#cj-files");
    if (!input.files.length) { toast("Alege cel puțin un fișier.", "error"); return; }
    try { await uploadFiles(e.id, input.files); toast("Fișiere încărcate.", "success"); reload(); } catch (err) { toast(err.message, "error"); }
  });
}

// One file per request: the tunnel caps bodies at 100 MB (lessons 2026-10-11).
async function uploadFiles(entryId, files) {
  for (const f of files) {
    const fd = new FormData();
    fd.append("files", f);
    await api.upload(`/api/caiet/${entryId}/files`, fd);
  }
}

function openEntryForm(m, e, done) {
  const v = e || { entry_date: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Bucharest" }), subsystem: "", type: "lucru", awards: [], authors: [{ id: currentUser().id }] };
  const authorIds = new Set(v.authors.map((a) => String(a.id)));
  const ta = (k, rows = 3) => `<label class="field-label" data-field="${k}"><span class="cj-lbl">${esc(m.field_labels[k])}</span><textarea class="input" id="cf-${k}" rows="${rows}" maxlength="4000">${esc(v[k] || "")}</textarea></label>`;
  const modal = openModal(`<h3>${e ? "Editează intrarea" : "Intrare nouă în caiet"}</h3>
    <div class="form cj-form">
      <label class="field-label">Titlu<input class="input" id="cf-title" maxlength="120" value="${esc(v.title || "")}"></label>
      <div class="cj-row">
        <label class="field-label">Data<input class="input" type="date" id="cf-date" value="${esc(v.entry_date)}"></label>
        <label class="field-label">Subsistem<select class="input" id="cf-subsystem">${opts(m.subsystems, v.subsystem, "Alege…")}</select></label>
        <label class="field-label">Tip<select class="input" id="cf-type">${opts(m.types, v.type)}</select></label>
      </div>
      ${ta("work_done")}
      <div data-group="decizie">${ta("decision", 2)}${ta("options_compared")}${ta("decision_reason", 2)}</div>
      <div data-group="test">${ta("test_method", 2)}${ta("test_result", 2)}
        <div class="cj-row"><label class="field-label">Valoare (opțional)<input class="input" type="number" step="any" id="cf-value" value="${esc(v.test_value ?? "")}"></label>
        <label class="field-label">Unitate<input class="input" id="cf-unit" maxlength="20" placeholder="%, s, cm…" value="${esc(v.test_unit || "")}"></label></div></div>
      ${ta("lesson", 2)}${ta("next_steps", 2)}
      <fieldset class="cj-fieldset"><legend class="field-label">Premii pentru care e dovadă</legend><div class="cj-checks">
        ${m.awards.map((a) => `<label class="checkbox-row cj-check" title="${esc(a.hint)}"><input type="checkbox" value="${esc(a.key)}" data-award${v.awards.includes(a.key) ? " checked" : ""}> ${esc(a.label)}</label>`).join("")}
      </div><p class="muted small" id="cf-award-hint"></p></fieldset>
      <fieldset class="cj-fieldset"><legend class="field-label">Autori</legend>
        <input class="input" id="cf-author-q" type="search" placeholder="Caută…" aria-label="Caută autor">
        <div class="checkbox-list">${m.members.map((x) => `<label class="checkbox-row cj-check" data-name="${esc(x.name.toLowerCase())}"><input type="checkbox" value="${x.id}" data-author${authorIds.has(String(x.id)) ? " checked" : ""}> ${esc(x.name)}</label>`).join("")}</div></fieldset>
      <label class="field-label">Ședință (opțional)<select class="input" id="cf-session"><option value="">—</option>${m.sessions.map((s) => `<option value="${s.id}"${e && e.session && e.session.id === s.id ? " selected" : ""}>${esc(fmtDate(s.date))} ${esc(s.title || s.type)}</option>`).join("")}</select></label>
      ${e ? "" : `<div class="field-label">Poze / fișiere (opțional)${fileField("cf-files", { multiple: true, label: "Alege" })}</div>`}
      <div class="form-error" id="cf-err" role="alert"></div>
      <div class="modal-actions"><button type="button" class="btn btn-ghost" id="cf-cancel">Anulează</button><button type="button" class="btn" id="cf-save">Salvează</button></div>
    </div>`);
  const $ = (s) => modal.el.querySelector(s);
  const syncType = () => {
    const t = $("#cf-type").value;
    modal.el.querySelector('[data-group="decizie"]').classList.toggle("hidden", t !== "decizie");
    modal.el.querySelector('[data-group="test"]').classList.toggle("hidden", t !== "test");
    const req = (m.types.find((x) => x.key === t) || {}).requires || [];
    modal.el.querySelectorAll("[data-field]").forEach((l) => l.classList.toggle("cj-required", req.includes(l.dataset.field)));
  };
  syncType();
  $("#cf-type").addEventListener("change", syncType);
  modal.el.querySelectorAll("[data-award]").forEach((c) => c.addEventListener("focus", () => { $("#cf-award-hint").textContent = c.closest("label").title; }));
  $("#cf-author-q").addEventListener("input", (ev) => {
    const q = ev.target.value.trim().toLowerCase();
    modal.el.querySelectorAll("[data-name]").forEach((r) => r.classList.toggle("hidden", !r.dataset.name.includes(q)));
  });
  $("#cf-cancel").addEventListener("click", () => modal.close());
  busyOnClick($("#cf-save"), async () => {
    const body = {
      title: $("#cf-title").value, entry_date: $("#cf-date").value, subsystem: $("#cf-subsystem").value, type: $("#cf-type").value,
      test_value: $("#cf-value").value === "" ? null : $("#cf-value").value, test_unit: $("#cf-unit").value,
      awards: [...modal.el.querySelectorAll("[data-award]:checked")].map((c) => c.value),
      author_ids: [...modal.el.querySelectorAll("[data-author]:checked")].map((c) => Number(c.value)),
      session_id: $("#cf-session").value || null,
    };
    for (const k of TEXTS) body[k] = $(`#cf-${k}`).value;
    try {
      const saved = e ? await api.put(`/api/caiet/${e.id}`, body) : await api.post("/api/caiet", body);
      const files = $("#cf-files")?.files;
      if (files && files.length) await uploadFiles(saved.id, files);
      toast("Salvat în caiet.", "success");
      modal.close();
      done(saved);
    } catch (err) { $("#cf-err").textContent = err.message; }
  });
}
