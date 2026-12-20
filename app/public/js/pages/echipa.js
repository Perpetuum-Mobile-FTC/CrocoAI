// Echipă: ONE page, no tabs (docs/design-echipa-documente.md). Filter bar + compact rows; „Vezi” opens the member card
// as a popup (/membri/:id), Grupuri and Roluri Non-Tehnic open as full-width panels (/echipa?panou=...), several people get
// a behaviour from the list's select mode. The popup/panel is part of the address: Back closes it, a pasted link opens it.
// What each viewer sees comes from the rows and `can(action)` (never a role list); the server re-checks every call.
import { api } from "../api.js";
import { esc, fmtSeen, loadingHtml, errorHtml, emptyHtml, toast, openModal, confirmDialog, busyOnClick } from "../ui.js";
import { icon } from "../icons.js";
import * as router from "../router.js";
import { can, currentUser, ROLE_NAMES } from "../app.js";
import { DEPT_LABELS, STATUS_LABELS } from "./membri-labels.js";
import { mountCereri } from "./membri-cereri.js";
import { renderMemberCard } from "./membri-profil.js";
import { openBehaviorModal } from "./comportamente.js";
import { mountGrupuri } from "./grupuri.js";
import { mountRolulMeu, mountRoluriSef } from "./roluri.js";
import { openAddMemberModal, openImportModal, openStartOnboardingModal } from "./membri.js";
import { echipaState } from "../legacy-urls.js";
import { filterPeople, sortPeople, availableSorts, docPill, docBreakdown, docCounts, docCountsOfMine, DOC_STATE_LABELS, STATUS_OPTIONS, countLabel } from "../echipa-model.js";

const PANEL_TITLES = { grupuri: "Grupuri", roluri: "Roluri Non-Tehnic" };

// A popup that is part of the page: wide dialog (full screen on a phone). `onClose` fires on X / Escape / backdrop.
function openWide(html, onClose) {
  const modal = openModal(html, { onClose });
  modal.el.querySelector(".modal").classList.add("modal-wide");
  return modal;
}

export async function mountEchipa(container) {
  const isLeader = can("members.manage");
  const reviewer = can("documents.review");
  const me = currentUser();

  container.innerHTML = `
    <div class="ep">
      <div id="ep-cereri"></div>
      <div class="container ep-page">
        <div class="page-header">
          <h1>Echipă</h1>
          <div class="page-header-actions" id="ep-tools"></div>
        </div>
        <div id="ep-banner"></div>
        <div id="ep-filters"></div>
        <div id="ep-list">${loadingHtml()}</div>
        <div class="bh-bar ep-bar hidden" id="ep-bar"></div>
      </div>
    </div>`;
  const $ = (sel) => container.querySelector(sel);

  const st = {
    people: [], overview: null, missing: new Map(),
    f: { q: "", dept: "", nt: "", role: "", status: "", docs: "", sort: "nume" },
    select: false, picked: new Set(), ready: false,
  };
  let seq = 0;
  let disposed = false;

  // ─── Data ───
  async function loadData() {
    const my = ++seq;
    const jobs = {
      members: api.get("/api/members"),
      docs: reviewer ? api.get("/api/documents/summary") : api.get("/api/documents/me"),
      bh: can("behaviors.view_team") ? api.get("/api/behaviors/summary") : Promise.resolve(null),
      nt: api.get("/api/nontech-roles"),
      missing: isLeader ? api.get("/api/members/missing-data") : Promise.resolve([]),
    };
    const keys = Object.keys(jobs);
    const res = await Promise.allSettled(Object.values(jobs));
    if (my !== seq) return null;
    const out = Object.fromEntries(keys.map((k, i) => [k, res[i]]));
    if (out.members.status !== "fulfilled") throw out.members.reason;
    const ok = (k) => (out[k].status === "fulfilled" ? out[k].value : null);

    const docs = ok("docs");
    const docsById = new Map();
    if (docs) {
      if (reviewer) for (const d of docs) docsById.set(Number(d.member_id), d);
      else docsById.set(Number(me.id), docCountsOfMine(docs));
    }
    const overview = ok("nt");
    const ntById = new Map();
    if (overview) for (const t of overview.roster) for (const m of t.members) ntById.set(m.id, { team_key: t.key, team_label: t.label, role_label: m.primary, is_coordinator: m.is_coordinator });
    const bh = ok("bh");
    const bhById = new Map(bh ? bh.members.map((m) => [m.id, { pozitiv: m.counts.pozitiv, negativ: m.counts.negativ, tiktok: m.tiktok_pending, can_record: m.can_record }]) : []);
    st.missing = new Map((ok("missing") || []).map((r) => [r.id, r]));
    st.overview = overview;
    st.people = ok("members") ? out.members.value.map((m) => ({
      ...m, nt: ntById.get(m.id) || null, docs: docsById.get(m.id) || null, bh: bhById.get(m.id) || null, incomplete: st.missing.has(m.id),
    })) : [];
    st.picked = new Set([...st.picked].filter((id) => bhById.has(id)));
    return true;
  }

  // ─── Header tools, banner ───
  function renderTools() {
    const o = st.overview;
    const canChoose = can("nontech_roles.choose"), canManage = can("nontech_roles.manage");
    const hasRecord = can("behaviors.record") && st.people.some((p) => p.bh && p.bh.can_record);
    $("#ep-tools").innerHTML = `
      <button type="button" class="btn btn-ghost" data-panel="grupuri">${icon("handshake")} Grupuri</button>
      ${(canChoose || canManage) && o ? `<button type="button" class="btn btn-ghost" data-panel="roluri">${icon("flag")} ${canManage ? "Roluri Non-Tehnic" : "Rolul meu"}</button>` : ""}
      ${hasRecord ? `<button type="button" class="btn btn-ghost" id="ep-select-btn" aria-pressed="${st.select}">${icon("check-circle")} Comportamente</button>` : ""}
      ${isLeader ? `<button type="button" class="btn" id="ep-add">+ Membru nou</button>
        <details class="ep-menu"><summary class="btn btn-ghost">Mai multe</summary>
          <div class="ep-menu-list">
            <button type="button" class="btn btn-ghost" id="ep-onboarding">+ Voluntar nou (onboarding)</button>
            <button type="button" class="btn btn-ghost" id="ep-import">Import CSV/vCard</button>
            <button type="button" class="btn btn-ghost" id="ep-bulk-link">Link de completare — toți cu date lipsă${st.missing.size ? ` (${st.missing.size})` : ""}</button>
          </div></details>` : ""}`;
    const t = $("#ep-tools");
    t.querySelectorAll("[data-panel]").forEach((b) => b.addEventListener("click", () => router.navigate(`/echipa?panou=${b.dataset.panel}`)));
    const sel = t.querySelector("#ep-select-btn");
    if (sel) sel.addEventListener("click", () => setSelect(!st.select));
    if (!isLeader) return;
    t.querySelector("#ep-add").addEventListener("click", () => openAddMemberModal(() => refresh()));
    t.querySelector("#ep-onboarding").addEventListener("click", () => { closeMenu(); openStartOnboardingModal(st.people, () => refresh()); });
    t.querySelector("#ep-import").addEventListener("click", () => { closeMenu(); openImportModal(() => refresh()); });
    busyOnClick(t.querySelector("#ep-bulk-link"), async () => {
      closeMenu();
      const ids = [...st.missing.keys()];
      if (!ids.length) { toast("Niciun membru cu date lipsă.", "info"); return; }
      if (!(await confirmDialog(`Trimiți link de completare către ${ids.length} membri cu date lipsă? Mesajele se trimit la interval de 20s.`))) return;
      try {
        const res = await api.post("/api/completion-links/bulk", { member_ids: ids });
        const queued = res.filter((r) => r.queued).length;
        const manual = res.filter((r) => !r.queued);
        toast(`${queued} linkuri puse în coadă pe WhatsApp.${manual.length ? ` ${manual.length} fără telefon — trimite-le manual.` : ""}`, "success");
      } catch (e) { toast(e.message, "error"); }
    });
  }
  const closeMenu = () => { const d = $(".ep-menu"); if (d) d.open = false; };

  // A member who still has to choose a Non-Tehnic role sees this before anything else.
  function renderBanner() {
    const o = st.overview;
    const must = !!o && o.me.can_choose && !o.me.choice;
    $("#ep-banner").innerHTML = must ? `<div class="card card-warning ep-banner" role="region" aria-label="Alege-ți rolul">
        <div class="ep-banner-text"><strong>${icon("alert-circle")} Nu ți-ai ales încă rolul în Departamentul Non-Tehnic.</strong>
          <p class="muted small">Alege echipa și rolul tău — durează un minut.</p></div>
        <button type="button" class="btn" data-panel="roluri">Alege-ți rolul</button></div>` : "";
    const b = $("#ep-banner [data-panel]");
    if (b) b.addEventListener("click", () => router.navigate("/echipa?panou=roluri"));
  }

  // ─── Filter bar ───
  const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`;
  const fsel = (k, label, opts) => `<label class="ep-f"><span>${esc(label)}</span><select class="input" data-f="${k}">${opts}</select></label>`;

  function renderFilters() {
    const P = st.people;
    const depts = [...new Set(P.map((p) => p.department).filter(Boolean))];
    const roles = Object.keys(ROLE_NAMES).filter((r) => P.some((p) => p.role === r));
    const teams = st.overview ? st.overview.roster.map((t) => [t.key, t.label]) : [];
    const hasDocs = reviewer && P.some((p) => p.docs);
    const fields = ["nume", P.some((p) => p.class) && "clasă", P.some((p) => p.phone) && "telefon", P.some((p) => p.username) && "username"].filter(Boolean);
    if (!hasDocs) st.f.docs = "";
    $("#ep-filters").innerHTML = `<div class="ep-fbar" role="search">
        <label class="ep-search"><span class="sr-only">Caută</span>
          <input class="input" type="search" data-f="q" autocomplete="off" placeholder="Caută după ${esc(fields.join(", "))}…" value="${esc(st.f.q)}"></label>
        <details class="ep-fmore"${wide.matches ? " open" : ""}><summary class="btn btn-ghost" id="ep-fsum"></summary><div class="ep-fgrid">
        ${fsel("dept", "Departament", opt("", "Toate", st.f.dept) + depts.map((d) => opt(d, DEPT_LABELS[d] || d, st.f.dept)).join(""))}
        ${teams.length ? fsel("nt", "Echipa Non-Tehnic", opt("", "Toate", st.f.nt) + teams.map(([k, l]) => opt(k, l, st.f.nt)).join("") + opt("_none", "Fără echipă", st.f.nt)) : ""}
        ${fsel("role", "Rol", opt("", "Toate", st.f.role) + roles.map((r) => opt(r, ROLE_NAMES[r] || r, st.f.role)).join(""))}
        ${fsel("status", "Status", STATUS_OPTIONS.map(([v, l]) => opt(v, l, st.f.status)).join(""))}
        ${hasDocs ? fsel("docs", "Documente", opt("", "Toate", st.f.docs) + Object.entries(DOC_STATE_LABELS).map(([v, l]) => opt(v, l, st.f.docs)).join("")) : ""}
        ${fsel("sort", "Sortare", availableSorts(P).map(([v, l]) => opt(v, l, st.f.sort)).join(""))}
        </div></details>
        <span class="ep-count" id="ep-count" role="status" aria-live="polite"></span>
      </div>`;
    $("#ep-filters").querySelectorAll("[data-f]").forEach((el) =>
      el.addEventListener(el.tagName === "INPUT" ? "input" : "change", () => { st.f[el.dataset.f] = el.value; renderList(); }));
    summarizeFilters();
  }
  // Phone: the selects fold under „Filtre și sortare” (the search stays in sight); wide screens always show them.
  const wide = window.matchMedia("(min-width: 641px)");
  wide.addEventListener("change", () => { const d = $(".ep-fmore"); if (d) d.open = wide.matches; });
  function summarizeFilters() {
    const sum = $("#ep-fsum");
    if (!sum) return;
    const active = ["dept", "nt", "role", "status", "docs"].filter((k) => st.f[k]).length + (st.f.sort !== "nume" ? 1 : 0);
    sum.textContent = active ? `Filtre și sortare (${active} active)` : "Filtre și sortare";
  }

  // ─── List ───
  function rowHtml(p) {
    const pill = docPill(p.docs);
    const where = [ROLE_NAMES[p.role] || p.role, p.department ? DEPT_LABELS[p.department] || p.department : "",
      p.nt ? `${p.nt.team_label} · ${p.nt.role_label}` : ""].filter(Boolean).map(esc).join(" · ");
    const pickable = st.select && p.bh && p.bh.can_record;
    return `<article class="ep-row${p.status === "iesit" ? " ep-row-out" : ""}" data-id="${p.id}" role="listitem">
        ${st.select ? (pickable ? `<label class="ep-pick-wrap"><input type="checkbox" class="ep-pick" data-pick="${p.id}" aria-label="Alege ${esc(p.name)}"${st.picked.has(p.id) ? " checked" : ""}></label>` : `<span class="ep-pick-wrap ep-pick-gap" aria-hidden="true"></span>`) : ""}
        <div class="ep-main">
          <strong class="ep-name">${esc(p.name)}</strong>
          <span class="ep-meta">${where}</span>
          ${"last_seen_at" in p || p.incomplete ? `<span class="ep-meta ep-meta-dim">${"last_seen_at" in p ? esc(fmtSeen(p.last_seen_at)) : ""}${p.incomplete ? `${"last_seen_at" in p ? " · " : ""}date incomplete` : ""}</span>` : ""}
        </div>
        <div class="ep-pills">
          <span class="badge ${p.status === "activ" ? "badge-ok" : "badge-warn"}"><span class="sr-only">Status: </span>${esc(STATUS_LABELS[p.status] || p.status)}</span>
          ${pill ? `<span class="badge ${pill.cls}" title="${esc(docBreakdown(p.docs))}">${icon("file-text")}<span class="sr-only">Documente: </span> ${esc(pill.text)}</span>` : ""}
          ${p.bh ? `<span class="bh-score"><span class="badge ${p.bh.pozitiv ? "badge-ok" : "bh-zero"}" aria-label="${p.bh.pozitiv} comportamente pozitive">+${p.bh.pozitiv}</span><span class="badge ${p.bh.negativ ? "badge-danger" : "bh-zero"}" aria-label="${p.bh.negativ} comportamente negative">−${p.bh.negativ}</span></span>` : ""}
        </div>
        <a class="btn btn-ghost btn-small ep-view" href="/membri/${p.id}" data-link aria-label="Vezi ${esc(p.name)}">Vezi</a>
      </article>`;
  }

  function shownPeople() { return sortPeople(filterPeople(st.people, st.f), st.f.sort, Object.keys(ROLE_NAMES)); }

  function renderList() {
    const shown = shownPeople();
    summarizeFilters();
    const count = $("#ep-count");
    if (count) count.textContent = countLabel(shown.length);
    const listEl = $("#ep-list");
    if (!st.people.length) { listEl.innerHTML = emptyHtml("Niciun membru."); renderBar(); return; }
    if (!shown.length) {
      listEl.innerHTML = `${emptyHtml("Nimeni nu corespunde filtrelor.")}<p class="ep-reset"><button type="button" class="btn btn-ghost" id="ep-reset">Șterge filtrele</button></p>`;
      $("#ep-reset").addEventListener("click", () => { st.f = { ...st.f, q: "", dept: "", nt: "", role: "", status: "", docs: "" }; renderFilters(); renderList(); });
      renderBar();
      return;
    }
    listEl.innerHTML = `<div class="ep-list" role="list">${shown.map(rowHtml).join("")}</div>`;
    renderBar();
  }

  // Row click opens the card too (the „Vezi” link stays the keyboard / new-tab way in).
  $("#ep-list").addEventListener("click", (e) => {
    const pick = e.target.closest("[data-pick]");
    if (pick) {
      const id = Number(pick.dataset.pick);
      if (pick.checked) st.picked.add(id); else st.picked.delete(id);
      renderBar();
      return;
    }
    if (e.target.closest("a, button, input, label")) return;
    const row = e.target.closest(".ep-row");
    if (!row) return;
    // In select mode the whole row is the checkbox (a big target); otherwise it opens the card.
    const box = st.select && row.querySelector("[data-pick]");
    if (box) { box.click(); return; } // toggles it and reaches the handler above
    router.navigate(`/membri/${row.dataset.id}`);
  });

  // ─── Select mode: a behaviour for one or several people ───
  function setSelect(on) {
    st.select = on;
    if (!on) st.picked.clear();
    const b = $("#ep-select-btn");
    if (b) b.setAttribute("aria-pressed", String(on));
    renderList();
    renderBar();
  }
  function renderBar() {
    const bar = $("#ep-bar");
    bar.classList.toggle("hidden", !st.select);
    if (!st.select) { bar.innerHTML = ""; return; }
    const n = st.picked.size;
    const pickable = shownPeople().filter((p) => p.bh && p.bh.can_record);
    bar.innerHTML = `<div class="ep-bar-in">
        <p class="small" id="ep-bar-hint">${n ? `${n} ${n === 1 ? "persoană aleasă" : "persoane alese"}` : "Bifează unul sau mai mulți membri, apoi alege comportamentul."}</p>
        <div class="ep-bar-actions">
          <button type="button" class="btn btn-ghost" id="ep-pick-all">Alege toți cei afișați (${pickable.length})</button>
          <button type="button" class="btn btn-ghost" id="ep-pick-cancel">Renunță</button>
          <button type="button" class="btn" id="ep-pick-go"${n ? "" : " disabled"}>${n ? `Adaugă comportament (${n})` : "Alege membri"}</button>
        </div></div>`;
    bar.querySelector("#ep-pick-all").addEventListener("click", () => { pickable.forEach((p) => st.picked.add(p.id)); renderList(); });
    bar.querySelector("#ep-pick-cancel").addEventListener("click", () => setSelect(false));
    bar.querySelector("#ep-pick-go").addEventListener("click", () => {
      const members = [...st.picked].map((id) => st.people.find((p) => p.id === id)).filter(Boolean);
      openBehaviorModal(members, async () => { setSelect(false); await refresh(); });
    });
  }

  // ─── Popups: member card and panels, driven by the address ───
  let current = null; // { key, modal, card }
  let depth = 0; // history entries added by popups since the list: closing goes back that far
  let lastDepth = null;
  let silent = false;

  function closeCurrent() {
    if (!current) return;
    const c = current;
    current = null;
    silent = true;
    try { if (c.card) c.card.dispose(); c.modal.close(); } finally { silent = false; }
  }
  // The user closed the popup (X, Escape, backdrop): leave its history entry.
  function leavePopup() {
    if (silent || disposed) return;
    current = null;
    if (depth > 0) history.back();
    else { history.replaceState({ ep: 0 }, "", "/echipa"); applyListState({ docs: "", select: false, cereri: false }); }
  }

  async function openMember(id, section, keepScroll) {
    const key = `m:${id}`;
    if (!keepScroll && current && current.key === key) { if (section && current.card) current.card.goTo(section); return; }
    const body = keepScroll && current ? current.modal.el.querySelector(".modal-body") : null;
    const top = body ? body.scrollTop : 0;
    if (!keepScroll) {
      closeCurrent();
      const modal = openWide(`<div class="mv" id="ep-card">${loadingHtml()}</div>`, leavePopup);
      current = { key, modal, card: null };
    }
    const mine = current;
    if (!mine) return; // closed while a reload was pending
    const root = mine.modal.el.querySelector("#ep-card");
    let m;
    try { m = await api.get(`/api/members/${encodeURIComponent(id)}`); }
    catch (e) {
      if (current !== mine) return;
      root.innerHTML = `<h2 class="mv-title" id="mv-title" tabindex="-1">Fișa membrului</h2>${errorHtml(e)}<p><button type="button" class="btn btn-ghost" data-close>Închide</button></p>`;
      mine.modal.el.querySelector(".modal").setAttribute("aria-labelledby", "mv-title");
      root.querySelector("[data-retry]")?.addEventListener("click", () => openMember(id, section, true));
      root.querySelector("[data-close]").addEventListener("click", () => mine.modal.close());
      return;
    }
    if (current !== mine) return; // closed or replaced while loading
    if (mine.card) mine.card.dispose();
    const scrollRoot = mine.modal.el.querySelector(".modal-body");
    mine.card = renderMemberCard(root, m, {
      level: 2, scrollRoot, section: keepScroll ? "" : section,
      missing: (st.missing.get(Number(m.id)) || {}).missing || null,
      onChanged: async () => { await refresh(); await openMember(id, "", true); },
      onDocsChanged: () => refresh(),
      openPanel: (name) => router.navigate(`/echipa?panou=${name}`),
      onSection: (k) => history.replaceState(history.state, "", `/membri/${encodeURIComponent(id)}?sectiune=${k}`),
    });
    mine.modal.el.querySelector(".modal").setAttribute("aria-labelledby", "mv-title");
    if (keepScroll) scrollRoot.scrollTop = top;
    else if (!section) root.querySelector("#mv-title").focus({ preventScroll: true });
  }

  function openPanel(name) {
    const key = `p:${name}`;
    if (current && current.key === key) return;
    closeCurrent();
    const modal = openWide(`<h2 class="ep-panel-title" id="ep-panel-title">${esc(PANEL_TITLES[name])}</h2><div class="ep-panel" id="ep-panel"></div>`, () => { const quiet = silent || disposed; leavePopup(); if (name === "roluri" && !quiet) refresh(); });
    modal.el.querySelector(".modal").setAttribute("aria-labelledby", "ep-panel-title");
    current = { key, modal, card: null };
    const root = modal.el.querySelector("#ep-panel");
    if (name === "grupuri") { mountGrupuri(root); return; }
    const parts = [can("nontech_roles.choose") && mountRolulMeu, can("nontech_roles.manage") && mountRoluriSef].filter(Boolean);
    root.innerHTML = parts.length ? parts.map((_, i) => `<div data-part="${i}"></div>`).join("") : emptyHtml("Nu ai acces la rolurile Non-Tehnic.");
    parts.forEach((mount, i) => mount(root.querySelector(`[data-part="${i}"]`)));
  }

  function applyListState(s) {
    if (s.docs && !$("[data-f=docs]")) s = { ...s, docs: "" };
    if (s.docs && st.f.docs !== s.docs) {
      st.f.docs = s.docs;
      const sel = $("[data-f=docs]");
      if (sel) sel.value = s.docs;
      renderList();
    }
    if (s.select && !st.select && can("behaviors.record") && $("#ep-select-btn")) setSelect(true);
    if (s.cereri) { const band = $("#cereri"); if (band) band.scrollIntoView({ block: "start" }); }
  }

  // Router hook (router.js): same page, other address -> handled here without remounting. Returns false for paths that are
  // not Echipă's, so the router mounts those normally.
  function onLocation(pathname, search, hash) {
    const s = echipaState(pathname, search, hash);
    if (!s) return false;
    const popup = !!(s.memberId || s.panel);
    const marked = history.state && Number.isInteger(history.state.ep);
    if (marked) depth = history.state.ep;
    else depth = lastDepth === null || !popup ? 0 : lastDepth + 1;
    lastDepth = depth;
    history.replaceState({ ...(history.state || {}), ep: depth }, "", s.canonical || undefined);
    if (s.memberId) openMember(s.memberId, s.section);
    else if (s.panel) openPanel(s.panel);
    else { closeCurrent(); if (st.ready) applyListState(s); else pending = s; }
    return true;
  }
  let pending = null;

  // Reload the data behind the list (after an edit, a decision, a new member) without blanking it.
  async function refresh() {
    try { if (await loadData()) { renderTools(); renderBanner(); renderFilters(); renderList(); } }
    catch (e) { toast(e.message, "error"); }
  }

  // ─── Boot ───
  const cleanup = () => { disposed = true; closeCurrent(); };
  cleanup.onLocation = onLocation;
  onLocation(location.pathname, location.search, location.hash); // the address we were mounted at (popup, panel, legacy ?tab=)

  async function boot() {
    try {
      await loadData();
    } catch (e) {
      $("#ep-list").innerHTML = errorHtml(e);
      $("#ep-list").querySelector("[data-retry]")?.addEventListener("click", boot);
      return;
    }
    if (disposed) return;
    st.ready = true;
    renderTools(); renderBanner(); renderFilters(); renderList();
    if (isLeader) {
      try {
        const { count } = await api.get("/api/applications/pending-count");
        if (count > 0 && !disposed) await mountCereri($("#ep-cereri"), { onChange: () => refresh() });
      } catch (e) { /* the list works without the band */ }
    }
    if (pending) { applyListState(pending); pending = null; }
  }
  boot();
  return cleanup;
}
