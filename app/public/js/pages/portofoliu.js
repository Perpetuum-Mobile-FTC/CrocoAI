// Portofoliu (docs/design-portofoliu.md): Planificare (pages + award coverage), Versiuni (PDF + A201 checklist),
// Interviu (AI mock interview, speaker rotation, rehearsal log, question bank). Rights come from the server
// (can_manage / can_edit / can_upload / can_delete), never from role lists here.
import { api } from "../api.js";
import { esc, loadingHtml, errorHtml, emptyHtml, toast, openModal, busyOnClick, confirmDialog, fileField, fmtDate, fmtDateTime, todayLocal } from "../ui.js";
import { navigate } from "../router.js";
import { icon } from "../icons.js";
const STAR = icon("star", { cls: "icon icon-star", label: "îi vine rândul" }) + " ";

const STATUS_BADGE = { neinceput: "pf-badge-muted", ciorna: "badge-warn", review: "badge-warn", gata: "badge-ok" };
const CHECK_ICON = { pass: "✓", warn: "!", fail: "✗", skip: "–" };
const CHECK_BADGE = { pass: "badge-ok", warn: "badge-warn", fail: "badge-danger", error: "badge-danger", skip: "" };
const CHECK_LABEL = { pass: "OK", warn: "Atenție", fail: "Problemă", error: "Eroare", skip: "—" };

let membersCache = null;
async function activeMembers() {
  if (!membersCache) membersCache = (await api.get("/api/members")).filter((m) => m.status === "activ" || m.status === "pauza");
  return membersCache;
}

function fmtSize(n) {
  return n >= 1048576 ? `${(n / 1e6).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

function retryable(body, err, again) {
  body.innerHTML = errorHtml(err);
  body.querySelector("[data-retry]")?.addEventListener("click", again);
}

// ─── Planificare ────────────────────────────────────────────────────────────────────────────

export async function mountPortofoliuPlan(container) {
  container.innerHTML = `<div class="container">
      <div class="page-header"><h1>Portofoliu</h1><div class="page-header-actions" id="pf-actions"></div></div>
      <div id="pf-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#pf-body");
  const actions = container.querySelector("#pf-actions");
  let data = null;

  async function load() {
    try {
      data = await api.get("/api/portfolio");
      render();
    } catch (e) { retryable(body, e, load); }
  }

  const awardLabel = (k) => (data.awards.find((a) => a.key === k) || {}).label || k;

  function coverageHtml(c) {
    const chip = (a) => {
      const cls = !a.pages ? "badge-danger" : a.done ? "badge-ok" : "badge-warn";
      return `<span class="badge ${cls}" title="${esc(a.pages)} pagini, ${esc(a.done)} gata">${esc(a.label)} ${esc(a.done)}/${esc(a.pages)}</span>`;
    };
    const rows = c.categories.map((cat) => `<div class="pf-cov-row"><strong>${esc(cat.label)}</strong>
        <span class="pf-chips">${c.awards.filter((a) => cat.awards.includes(a.key)).map(chip).join("")}</span></div>`).join("");
    return `<div class="card">
        <div class="card-header"><h2>Acoperirea premiilor</h2><span class="muted small">Gata: ${esc(c.pages_done)}/${esc(c.pages_total)} pagini</span></div>
        ${rows}
        <p class="small ${c.inspire_ready ? "" : "muted"}">${c.inspire_ready ? "✓ Inspire: toate trei categoriile au cel puțin o pagină gata."
          : "Inspire cere un candidat puternic în toate trei categoriile: Machine (Innovate / Control / Design), Team (Connect / Reach / Sustain) și Think."}</p>
        ${c.warnings.length ? `<ul class="pf-warnings">${c.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
        <p class="muted small">Cifrele: pagini gata / pagini etichetate. Coperta nu se evaluează (A201).</p>
      </div>`;
  }

  function pageHtml(p, i, content) {
    const canMove = data.can_manage && !p.is_cover;
    return `<div class="card pf-page" data-id="${p.id}">
        <div class="pf-page-head">
          <span class="pf-num" aria-hidden="true">${p.is_cover ? "C" : esc(p.number)}</span>
          <div class="pf-page-main">
            <strong>${p.is_cover ? "Copertă — " : ""}${esc(p.title)}</strong>
            ${p.summary ? `<div class="muted small">${esc(p.summary)}</div>` : ""}
            <div class="pf-chips">
              <span class="badge ${STATUS_BADGE[p.status] || ""}">${esc(p.status_label)}</span>
              ${p.awards.map((k) => `<span class="badge">${esc(awardLabel(k))}</span>`).join("")}
            </div>
            <div class="muted small">${p.owners.length ? esc(p.owners.map((o) => o.name).join(", ")) : "Fără responsabil"}${p.due_date ? ` · termen ${esc(fmtDate(p.due_date))}` : ""}</div>
            ${p.notes ? `<div class="small pf-notes">${esc(p.notes)}</div>` : ""}
          </div>
        </div>
        <div class="pf-page-actions">
          ${p.can_edit ? `<button class="btn btn-ghost btn-small" data-edit="${p.id}">Editează</button>` : ""}
          ${canMove ? `<button class="btn btn-ghost btn-small" data-up="${p.id}" ${i === 0 ? "disabled" : ""} aria-label="Mută pagina ${esc(p.number)} mai sus">↑</button>
            <button class="btn btn-ghost btn-small" data-down="${p.id}" ${i === content.length - 1 ? "disabled" : ""} aria-label="Mută pagina ${esc(p.number)} mai jos">↓</button>
            <button class="btn btn-ghost btn-small" data-del="${p.id}">Șterge</button>` : ""}
        </div>
      </div>`;
  }

  function render() {
    const content = data.pages.filter((p) => !p.is_cover);
    const full = content.length >= data.max_content_pages;
    actions.innerHTML = data.can_manage && !full ? `<button class="btn" id="pf-add">+ Pagină</button>` : "";
    const cover = data.pages.find((p) => p.is_cover);
    body.innerHTML = `${coverageHtml(data.coverage)}
      <p class="muted small">Copertă + ${esc(content.length)}/${esc(data.max_content_pages)} pagini de conținut (A201). Titlul unei pagini e o afirmație, nu un subiect.</p>
      ${cover ? pageHtml(cover, 0, content) : ""}
      ${content.map((p, i) => pageHtml(p, i, content)).join("")}`;
  }

  async function move(id, delta) {
    const ids = data.pages.filter((p) => !p.is_cover).map((p) => p.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try { data = await api.put("/api/portfolio/pages/order", { ids }); render(); } catch (e) { toast(e.message, "error"); }
  }

  actions.addEventListener("click", (e) => { if (e.target.closest("#pf-add")) openPageForm(null); });
  body.addEventListener("click", async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.edit) return openPageForm(data.pages.find((p) => p.id === Number(t.dataset.edit)));
    if (t.dataset.up) return move(Number(t.dataset.up), -1);
    if (t.dataset.down) return move(Number(t.dataset.down), 1);
    if (t.dataset.del) {
      const p = data.pages.find((x) => x.id === Number(t.dataset.del));
      if (!p || !(await confirmDialog(`Ștergi pagina ${p.number} „${p.title}”?`, { danger: true }))) return;
      try { await api.del(`/api/portfolio/pages/${p.id}`); toast("Pagina a fost ștearsă.", "success"); load(); } catch (err) { toast(err.message, "error"); }
    }
  });

  async function openPageForm(page) {
    let members = [];
    if (data.can_manage) { try { members = await activeMembers(); } catch (e) { toast(e.message, "error"); return; } }
    const owners = new Set(page ? page.owners.map((o) => o.id) : []);
    const isCover = !!(page && page.is_cover);
    const modal = openModal(`
      <h3>${page ? (isCover ? "Copertă" : `Pagina ${esc(page.number)}`) : "Pagină nouă"}</h3>
      <div class="form">
        <label class="field-label">Titlu<input class="input" id="pp-title" maxlength="200" value="${esc(page ? page.title : "")}"
          placeholder="ex. „Shooterul fără turelă câștigă 2 secunde pe ciclu”"></label>
        <span class="muted small">O afirmație despre ce ați realizat, nu doar subiectul paginii.</span>
        <label class="field-label">Ce conține<textarea class="input" id="pp-summary" rows="3" maxlength="2000">${esc(page ? page.summary || "" : "")}</textarea></label>
        ${isCover ? "" : `<fieldset class="field-label"><legend>Premii vizate</legend><div class="pf-check-grid">
          ${data.awards.map((a) => `<label class="checkbox-row"><input type="checkbox" value="${esc(a.key)}" data-award ${page && page.awards.includes(a.key) ? "checked" : ""}> ${esc(a.label)}</label>`).join("")}
        </div></fieldset>`}
        <label class="field-label">Status<select class="input" id="pp-status">
          ${data.statuses.map((s) => `<option value="${esc(s.key)}" ${(page ? page.status : "neinceput") === s.key ? "selected" : ""}>${esc(s.label)}</option>`).join("")}
        </select></label>
        <label class="field-label">Termen<input class="input" type="date" id="pp-due" value="${esc(page && page.due_date ? page.due_date : "")}"></label>
        <label class="field-label">Note<textarea class="input" id="pp-notes" rows="3" maxlength="2000">${esc(page ? page.notes || "" : "")}</textarea></label>
        ${data.can_manage ? `<fieldset class="field-label"><legend>Responsabili</legend><div class="checkbox-list">
          ${members.map((m) => `<label class="checkbox-row"><input type="checkbox" value="${m.id}" data-owner ${owners.has(m.id) ? "checked" : ""}> ${esc(m.name)}</label>`).join("")}
        </div></fieldset>` : ""}
        <div class="modal-actions-row"><button class="btn btn-ghost" data-cancel>Anulează</button><button class="btn" id="pp-save">Salvează</button></div>
      </div>`);
    const el = modal.el;
    el.querySelector("[data-cancel]").addEventListener("click", () => modal.close());
    busyOnClick(el.querySelector("#pp-save"), async () => {
      const payload = {
        title: el.querySelector("#pp-title").value,
        summary: el.querySelector("#pp-summary").value,
        status: el.querySelector("#pp-status").value,
        due_date: el.querySelector("#pp-due").value || null,
        notes: el.querySelector("#pp-notes").value,
      };
      if (!isCover) payload.awards = [...el.querySelectorAll("[data-award]:checked")].map((x) => x.value);
      if (data.can_manage) payload.owner_ids = [...el.querySelectorAll("[data-owner]:checked")].map((x) => Number(x.value));
      try {
        if (page) await api.put(`/api/portfolio/pages/${page.id}`, payload);
        else await api.post("/api/portfolio/pages", payload);
        modal.close();
        toast("Salvat.", "success");
        load();
      } catch (e) { toast(e.message, "error"); }
    });
  }

  load();
}

// ─── Versiuni ───────────────────────────────────────────────────────────────────────────────

function checklistHtml(v) {
  const c = v.check;
  if (!c) return `<p class="muted small">Verificarea nu a rulat încă.</p>`;
  return `${c.error ? `<p class="small pf-notes">${esc(c.error)}</p>` : ""}
    <ul class="pf-checklist">${c.checks.map((k) => `
      <li class="pf-check pf-check-${esc(k.status)}">
        <span class="badge ${CHECK_BADGE[k.status] || ""}" aria-label="${esc(CHECK_LABEL[k.status])}">${CHECK_ICON[k.status] || "?"}</span>
        <div><strong>${esc(k.label)}</strong><div class="small">${esc(k.detail)}</div>
          ${k.pages && k.pages.length ? `<div class="muted small">Pagini: ${esc(k.pages.join(", "))}</div>` : ""}</div>
      </li>`).join("")}</ul>`;
}

export async function mountPortofoliuVersiuni(container) {
  container.innerHTML = `<div class="container">
      <div class="page-header"><h1>Versiuni portofoliu</h1></div>
      <div id="pv-upload"></div>
      <div id="pv-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#pv-body");
  const up = container.querySelector("#pv-upload");
  let data = null;

  async function load() {
    try {
      data = await api.get("/api/portfolio/versions");
      render();
    } catch (e) { retryable(body, e, load); }
  }

  function render() {
    up.innerHTML = data.can_upload ? `<div class="card"><div class="card-header"><h2>Încarcă o versiune (PDF)</h2></div>
        <div class="form">
          <label class="field-label">Etichetă<input class="input" id="pv-label" maxlength="40" placeholder="v1, v2, final…"></label>
          <div class="field-label">Fișier ${fileField("pv-file", { accept: "application/pdf,.pdf" })}</div>
          <button class="btn" id="pv-send">Încarcă și verifică</button>
          <span class="muted small">Verificăm automat regulile A201: pagini, mărime, format, linkuri, nume complete, notă AI, numărul echipei, font.</span>
        </div></div>` : "";
    up.querySelector("#pv-send") && busyOnClick(up.querySelector("#pv-send"), async () => {
      const f = up.querySelector("#pv-file").files[0];
      if (!f) { toast("Alege un PDF.", "error"); return; }
      const fd = new FormData();
      fd.append("label", up.querySelector("#pv-label").value);
      fd.append("file", f);
      try { await api.upload("/api/portfolio/versions", fd); toast("Versiune încărcată și verificată.", "success"); load(); } catch (e) { toast(e.message, "error"); }
    });
    if (!data.versions.length) { body.innerHTML = emptyHtml("Nicio versiune încărcată încă."); return; }
    body.innerHTML = data.versions.map((v, i) => `<div class="card" data-id="${v.id}">
        <div class="card-header"><h2>${esc(v.label)}</h2>
          <span class="badge ${CHECK_BADGE[v.check_status] || ""}">${esc(CHECK_LABEL[v.check_status] || "—")}</span></div>
        <p class="muted small">${esc(v.file_name)} · ${esc(fmtSize(v.file_size))}${v.check && v.check.page_count ? ` · ${esc(v.check.page_count)} pagini` : ""} · ${esc(v.uploaded_by_name || "")} · ${esc(fmtDateTime(v.uploaded_at))}</p>
        <details class="pf-version-check" ${i === 0 ? "open" : ""}><summary>Verificare A201</summary>${checklistHtml(v)}</details>
        <div class="pf-page-actions">
          <a class="btn btn-ghost btn-small" href="/api/portfolio/versions/${v.id}/file" target="_blank" rel="noopener">Deschide PDF</a>
          ${data.can_upload ? `<button class="btn btn-ghost btn-small" data-recheck="${v.id}">Reverifică</button>` : ""}
          ${v.can_delete ? `<button class="btn btn-ghost btn-small" data-del="${v.id}">Șterge</button>` : ""}
        </div></div>`).join("");
  }

  body.addEventListener("click", async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.recheck) {
      t.disabled = true;
      try { await api.post(`/api/portfolio/versions/${t.dataset.recheck}/recheck`); toast("Verificare refăcută.", "success"); load(); }
      catch (err) { toast(err.message, "error"); t.disabled = false; }
    }
    if (t.dataset.del) {
      const v = data.versions.find((x) => x.id === Number(t.dataset.del));
      if (!v || !(await confirmDialog(`Ștergi versiunea „${v.label}”?`, { danger: true }))) return;
      try { await api.del(`/api/portfolio/versions/${v.id}`); load(); } catch (err) { toast(err.message, "error"); }
    }
  });

  load();
}

// ─── Interviu ───────────────────────────────────────────────────────────────────────────────

const AWARD_OPTIONS = [["", "Amestecat (toate premiile)"], ["inspire", "Inspire"], ["think", "Think"], ["connect", "Connect"], ["reach", "Reach"],
  ["sustain", "Sustain"], ["innovate", "Innovate"], ["control", "Control"], ["design", "Design"], ["judges_choice", "Judges' Choice"]];

export async function mountPortofoliuInterviu(container) {
  container.innerHTML = `<div class="container">
      <div class="page-header"><h1>Pregătire interviu</h1><div class="page-header-actions" id="iv-actions"></div></div>
      <div class="card"><div class="card-header"><h2>Simulare cu AI</h2></div>
        <p class="small">Un jurat FTC simulat pune câte o întrebare din banca oficială și îți dă feedback scurt. Continuă în Chat AI (merge și pe WhatsApp: scrie „interviu”).</p>
        <div class="pf-inline">
          <select class="input" id="iv-award" aria-label="Premiu pentru simulare">${AWARD_OPTIONS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select>
          <button class="btn" id="iv-mock">Începe simularea</button>
        </div></div>
      <div id="iv-speakers">${loadingHtml()}</div>
      <div id="iv-rehearsals"></div>
      <div id="iv-bank"></div></div>`;
  const $ = (s) => container.querySelector(s);
  let rehearsals = null;
  let bank = null;
  let speakers = null;

  busyOnClick($("#iv-mock"), async () => {
    try {
      await api.post("/api/portfolio/interview/mock", { award: $("#iv-award").value || undefined });
      navigate("/chat");
    } catch (e) { toast(e.message, "error"); }
  });

  async function load() {
    try {
      [rehearsals, bank, speakers] = await Promise.all([
        api.get("/api/portfolio/interview/rehearsals"), api.get("/api/portfolio/interview/questions"), api.get("/api/portfolio/interview/speakers"),
      ]);
      render();
    } catch (e) { retryable($("#iv-speakers"), e, load); }
  }


  function render() {
    $("#iv-actions").innerHTML = rehearsals.can_manage ? `<button class="btn" id="iv-add">+ Repetiție</button>` : "";
    const sugg = new Set(speakers.suggested);
    $("#iv-speakers").innerHTML = `<div class="card"><div class="card-header"><h2>Rotația vorbitorilor</h2></div>
        <p class="muted small">Jurații vor să audă toți membrii. Răspunsuri date la repetiții; ${STAR}= îi vine rândul.</p>
        ${speakers.speakers.length ? `<div class="list">${speakers.speakers.map((m) => `<div class="list-item">
            <div class="list-item-main">${sugg.has(m.id) ? STAR : ""}${esc(m.name)}</div>
            <div class="list-item-meta muted small">${esc(m.answers)} răspunsuri · ${esc(m.rehearsals)} repetiții${m.last_answered ? ` · ultima ${esc(fmtDate(m.last_answered))}` : ""}</div>
          </div>`).join("")}</div>` : `<p class="muted">Niciun membru activ.</p>`}</div>`;
    $("#iv-rehearsals").innerHTML = `<div class="card"><div class="card-header"><h2>Jurnalul repetițiilor</h2></div>
        ${rehearsals.rehearsals.length ? rehearsals.rehearsals.map((r) => `<details class="pf-rehearsal">
            <summary><strong>${esc(fmtDate(r.date))}</strong>${r.duration_min ? ` · ${esc(r.duration_min)} min` : ""} · ${esc(r.participants.length)} participanți · ${esc(r.answers.length)} întrebări</summary>
            <p class="small">Participanți: ${esc(r.participants.map((p) => p.name).join(", "))}</p>
            ${r.answers.length ? `<ul class="small">${r.answers.map((a) => `<li>${a.award_label ? `[${esc(a.award_label)}] ` : ""}${esc(a.question)} — <strong>${esc(a.member_name || "?")}</strong></li>`).join("")}</ul>` : ""}
            ${r.notes ? `<p class="small pf-notes">${esc(r.notes)}</p>` : ""}
            ${rehearsals.can_manage ? `<div class="pf-page-actions"><button class="btn btn-ghost btn-small" data-edit="${r.id}">Editează</button>
              <button class="btn btn-ghost btn-small" data-del="${r.id}">Șterge</button></div>` : ""}
          </details>`).join("") : `<p class="muted">Nicio repetiție înregistrată.</p>`}</div>`;
    renderBank("");
  }

  function renderBank(filter) {
    const list = bank.questions.filter((q) => !filter || q.award === filter);
    const awards = [...new Map(bank.questions.map((q) => [q.award, q.award_label])).entries()];
    $("#iv-bank").innerHTML = `<div class="card"><div class="card-header"><h2>Banca de întrebări</h2></div>
        <p class="muted small">Sursa: ${esc(bank.source.title)}, revizia ${esc(bank.source.revision)}${bank.source.official ? " (oficial FIRST)" : ""}. La fiecare eveniment, prima întrebare MCI și prima TA sunt alese din această bancă.</p>
        <div class="res-chips pf-filter">${[["", "Toate"], ...awards].map(([k, l]) => `<button class="res-chip${k === filter ? " active" : ""}" data-filter="${esc(k)}">${esc(l)}</button>`).join("")}</div>
        <ol class="pf-questions">${list.map((q) => `<li><span class="badge">${esc(q.award_label)}</span> ${esc(q.ro)}<div class="muted small">${esc(q.en)}</div></li>`).join("")}</ol></div>`;
  }

  container.addEventListener("click", async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.id === "iv-add") return openRehearsal(null);
    if (t.dataset.filter !== undefined) return renderBank(t.dataset.filter);
    if (t.dataset.edit) return openRehearsal(rehearsals.rehearsals.find((r) => r.id === Number(t.dataset.edit)));
    if (t.dataset.del) {
      if (!(await confirmDialog("Ștergi repetiția?", { danger: true }))) return;
      try { await api.del(`/api/portfolio/interview/rehearsals/${t.dataset.del}`); load(); } catch (err) { toast(err.message, "error"); }
    }
  });

  async function openRehearsal(r) {
    let members;
    try { members = await activeMembers(); } catch (e) { toast(e.message, "error"); return; }
    const part = new Set(r ? r.participants.map((p) => p.id) : []);
    const qOptions = (sel) => `<option value="">— alege întrebarea —</option>${bank.questions.map((q) => `<option value="${esc(q.id)}" ${q.id === sel ? "selected" : ""}>[${esc(q.award_label)}] ${esc(q.ro.slice(0, 90))}</option>`).join("")}`;
    const mOptions = (sel) => `<option value="">— cine a răspuns —</option>${members.map((m) => `<option value="${m.id}" ${m.id === sel ? "selected" : ""}>${esc(m.name)}</option>`).join("")}`;
    const answerRow = (a) => `<div class="pf-answer-row"><select class="input" data-q aria-label="Întrebare">${qOptions(a && a.question_id)}</select>
        <select class="input" data-m aria-label="Cine a răspuns">${mOptions(a && a.member_id)}</select>
        <button type="button" class="btn-icon" data-rm aria-label="Scoate rândul">×</button></div>`;
    const modal = openModal(`
      <h3>${r ? "Editează repetiția" : "Repetiție nouă"}</h3>
      <div class="form">
        <label class="field-label">Data<input class="input" type="date" id="rh-date" value="${esc(r ? r.date : todayLocal())}"></label>
        <label class="field-label">Durata (minute)<input class="input" type="number" min="1" max="600" id="rh-dur" value="${esc(r && r.duration_min ? r.duration_min : "")}"></label>
        <fieldset class="field-label"><legend>Participanți</legend><div class="checkbox-list">
          ${members.map((m) => `<label class="checkbox-row"><input type="checkbox" value="${m.id}" data-part ${part.has(m.id) ? "checked" : ""}> ${esc(m.name)}</label>`).join("")}
        </div></fieldset>
        <fieldset class="field-label"><legend>Întrebări și cine a răspuns</legend>
          <div id="rh-answers">${(r ? r.answers.filter((a) => a.question_id) : []).map(answerRow).join("")}</div>
          <button type="button" class="btn btn-ghost btn-small" id="rh-addq">+ Întrebare</button></fieldset>
        <label class="field-label">Note / feedback<textarea class="input" id="rh-notes" rows="4" maxlength="4000">${esc(r ? r.notes || "" : "")}</textarea></label>
        <div class="modal-actions-row"><button class="btn btn-ghost" data-cancel>Anulează</button><button class="btn" id="rh-save">Salvează</button></div>
      </div>`);
    const el = modal.el;
    const answersEl = el.querySelector("#rh-answers");
    el.querySelector("[data-cancel]").addEventListener("click", () => modal.close());
    el.querySelector("#rh-addq").addEventListener("click", () => answersEl.insertAdjacentHTML("beforeend", answerRow(null)));
    answersEl.addEventListener("click", (e) => { if (e.target.closest("[data-rm]")) e.target.closest(".pf-answer-row").remove(); });
    busyOnClick(el.querySelector("#rh-save"), async () => {
      const answers = [...answersEl.querySelectorAll(".pf-answer-row")]
        .map((row) => ({ question_id: row.querySelector("[data-q]").value, member_id: Number(row.querySelector("[data-m]").value) || null }))
        .filter((a) => a.question_id);
      const payload = {
        date: el.querySelector("#rh-date").value,
        duration_min: el.querySelector("#rh-dur").value || null,
        participant_ids: [...el.querySelectorAll("[data-part]:checked")].map((x) => Number(x.value)),
        answers,
        notes: el.querySelector("#rh-notes").value,
      };
      try {
        if (r) await api.put(`/api/portfolio/interview/rehearsals/${r.id}`, payload);
        else await api.post("/api/portfolio/interview/rehearsals", payload);
        modal.close();
        toast("Repetiție salvată.", "success");
        load();
      } catch (e) { toast(e.message, "error"); }
    });
  }

  load();
}
