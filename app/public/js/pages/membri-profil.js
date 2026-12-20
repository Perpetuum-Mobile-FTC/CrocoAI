// Fișa unui membru (docs/design-echipa-documente.md): one card with sections - Profil, Rol și echipă, Grupuri, Documente,
// Comportamente, Acțiuni - shown as a popup over Echipă (js/pages/echipa.js, /membri/:id) and as the page „Contul meu”
// (/cont). Which sections and buttons exist comes from the server row (can_remove, can_view_behaviors, attendance_stats...)
// and `can(action)`; the server re-checks every call.
import { api } from "../api.js";
import { esc, fmtDate, fmtDateTime, fmtSeen, fmtPct, loadingHtml, errorHtml, emptyHtml, toast, openModal, confirmDialog, busyOnClick, linkifyArticles, showOneTimePassword } from "../ui.js";
import { icon } from "../icons.js";
import { currentUser, can, ROLE_NAMES } from "../app.js";
import { isNative, nativeSettingsHtml, bindNativeSettings } from "../native.js";
import { loadMemberBehaviors } from "./comportamente.js";
import { openEditOwnModal, openChangePasswordModal, openEditMemberModal, openRemoveMemberModal, openGuardianModal, openWarningModal } from "./membri-dialoguri.js";
import { STATUS_LABELS, DEPT_LABELS, DOC_STATUS_LABELS, TASK_STATUS_LABELS, fmtPhone } from "./membri-labels.js";

const MISSING_LABELS = { email: "email", birthdate: "data nașterii", class: "clasa", school: "școala", guardian: "părinte/tutore" };
const DOC_CLASS = { lipsa: "badge-warn", incarcat: "", aprobat: "badge-ok", respins: "badge-danger" };
const STAR = icon("star", { cls: "icon icon-star", label: "lider de grup" }) + " ";

// ─── „Contul meu” (/cont): the same card, as a page ───
export async function mountMembruProfil(container, id) {
  container.innerHTML = `<div class="container member-page">${loadingHtml()}</div>`;
  const wrap = container.querySelector(".container");
  const load = async () => {
    let m;
    try { m = await api.get(`/api/members/${id}`); } catch (e) { wrap.innerHTML = errorHtml(e); wrap.querySelector("[data-retry]")?.addEventListener("click", load); return; }
    renderMemberCard(wrap, m, { level: 1, scrollRoot: null, onChanged: load, openPanel: null, missing: null });
  };
  await load();
}

const USER_MOVES = ["wheel", "touchstart", "pointerdown", "keydown"];

// Builds the card into `root` (replacing its content). ctx: { level (1 page / 2 popup), scrollRoot (the scrolling element, null =
// the page), onChanged() (data changed: reload), onDocsChanged?(), openPanel?(name), missing (labels of missing profile data,
// leaders), section (open scrolled to it) }. Returns { goTo(key), dispose() }.
export function renderMemberCard(root, m, ctx) {
  const user = currentUser();
  const isSelf = String(user.id) === String(m.id);
  const isLeader = can("members.manage");
  const reviewer = can("documents.review");
  const canSeeContacts = can("members.view_contacts") || isSelf;
  const canOnboarding = can("onboarding.manage"); // policy onboarding.view / onboarding.manage
  const hasActions = isSelf || isLeader || !!m.can_remove;
  const secs = [
    { key: "profil", label: "Profil", show: true },
    { key: "rol", label: "Rol și echipă", show: true },
    { key: "grupuri", label: "Grupuri", show: true },
    { key: "documente", label: "Documente", show: reviewer || isSelf },
    { key: "comportamente", label: "Comportamente", show: !!m.can_view_behaviors || m.warnings !== undefined },
    { key: "actiuni", label: "Acțiuni", show: hasActions },
  ].filter((s) => s.show);
  const T = ctx.level === 1 ? "h1" : "h2";
  const S = ctx.level === 1 ? "h2" : "h3";
  root.innerHTML = `
    <header class="mv-head">
      <div class="avatar avatar-lg" aria-hidden="true">${esc(m.name.slice(0, 1).toUpperCase())}</div>
      <div class="mv-head-text">
        <${T} class="mv-title" id="mv-title" tabindex="-1">${esc(m.name)}</${T}>
        <p class="muted">${esc(ROLE_NAMES[m.role] || m.role)}${m.department ? " · " + esc(DEPT_LABELS[m.department] || m.department) : ""} · <span class="badge ${m.status !== "activ" ? "badge-warn" : ""}">${esc(STATUS_LABELS[m.status] || m.status)}</span></p>
      </div>
    </header>
    <nav class="mv-chips" aria-label="Secțiunile fișei">${secs.map((s) => `<button type="button" class="mv-chip" data-goto="${s.key}">${esc(s.label)}</button>`).join("")}</nav>
    ${secs.map((s) => `<section class="mv-section" id="mv-${s.key}" aria-labelledby="mv-${s.key}-h">
        <${S} class="mv-h" id="mv-${s.key}-h" tabindex="-1">${esc(s.label)}</${S}><div class="mv-body" data-body="${s.key}"></div></section>`).join("")}`;

  const body = (k) => root.querySelector(`[data-body="${k}"]`);
  const observers = [];
  // Sections below the fold load when they come near the screen (a card = up to six requests otherwise).
  const lazy = (el, fn) => {
    if (!el) return;
    if (!("IntersectionObserver" in window)) { fn(); return; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { io.disconnect(); fn(); } }, { root: ctx.scrollRoot || null, rootMargin: "240px 0px" });
    io.observe(el);
    observers.push(io);
  };
  const sub = (el, key) => el.querySelector(`[data-sub="${key}"]`);

  // Profil: contact data, attendance, parents, tasks.
  {
    const el = body("profil");
    el.innerHTML = `<div data-sub="info">${renderInfo(m, canSeeContacts, isLeader)}${isSelf && isNative() ? nativeSettingsHtml() : ""}</div>
      ${m.attendance_stats ? `<div data-sub="prezenta">${renderAttendance(m.attendance_stats)}</div>` : ""}
      ${canSeeContacts || isLeader ? `<div data-sub="parinti"></div>` : ""}
      <div data-sub="taskuri"><h4 class="mv-sub">Taskuri</h4>${renderTasks(m.tasks)}</div>`;
    if (isSelf && isNative()) bindNativeSettings(el.querySelector(".native-settings"));
    const g = sub(el, "parinti");
    if (g) lazy(g, () => loadGuardians(g, m.id, isLeader || isSelf));
  }

  // Rol și echipă: role, department, status, Non-Tehnic team, onboarding checklist.
  {
    const el = body("rol");
    const nt = m.nontech_role;
    const rows = [["Rol", esc(ROLE_NAMES[m.role] || m.role)], ["Departament", esc(m.department ? DEPT_LABELS[m.department] || m.department : "—")],
      ["Status", `<span class="badge ${m.status !== "activ" ? "badge-warn" : ""}">${esc(STATUS_LABELS[m.status] || m.status)}</span>`]];
    if (m.pause_until) rows.push(["Pauză până la", esc(fmtDate(m.pause_until))]);
    if (m.left_at) rows.push(["Ieșit la", esc(fmtDate(m.left_at))]);
    rows.push(["Membru din", m.joined_at ? esc(fmtDate(m.joined_at)) : "—"]);
    if (nt) rows.push(["Echipa Non-Tehnic", `<strong>${esc(nt.team_label)}</strong> · ${esc(nt.primary.label)}${nt.secondary ? ` + ${esc(nt.secondary.label)}` : ""}${nt.is_coordinator ? ` · ${icon("star", { cls: "icon icon-star" })} coordonator` : ""}${nt.areas.map((a) => ` · ${esc(a.label)}`).join("")}`]);
    el.innerHTML = `<div class="card"><table class="kv-table">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join("")}</table></div>
      ${ctx.openPanel && can("nontech_roles.manage") ? `<p><button type="button" class="btn btn-ghost btn-small" data-open-panel="roluri">Roluri Non-Tehnic</button></p>` : ""}
      ${canOnboarding || isSelf ? `<div data-sub="integrare"></div>` : ""}`;
    el.querySelector("[data-open-panel]")?.addEventListener("click", () => ctx.openPanel("roluri"));
    const ob = sub(el, "integrare");
    if (ob) lazy(ob, () => loadOnboarding(ob, m.id, canOnboarding));
  }

  // Grupuri: the groups this member is in (the list the Grupuri panel shows, filtered).
  {
    const el = body("grupuri");
    lazy(el, () => loadMemberGroups(el, m, ctx));
  }

  if (secs.some((s) => s.key === "documente")) {
    const el = body("documente");
    lazy(el, () => loadMemberDocuments(el, m, ctx));
  }

  if (secs.some((s) => s.key === "comportamente")) {
    const el = body("comportamente");
    el.innerHTML = `${m.can_view_behaviors ? `<div data-sub="comportamente"></div>` : ""}${m.warnings !== undefined ? `<div data-sub="avertismente"></div>` : ""}`;
    const b = sub(el, "comportamente");
    if (b) lazy(b, () => loadMemberBehaviors(b, m));
    const w = sub(el, "avertismente");
    if (w) lazy(w, () => loadWarnings(w, m.id, can("warnings.record")));
  }

  if (hasActions) {
    const el = body("actiuni");
    const missing = ctx.missing && ctx.missing.length ? ctx.missing : null;
    el.innerHTML = `<div class="mv-actions">
        ${isSelf ? `<button type="button" class="btn btn-ghost" data-act="edit-own">Editează datele mele</button>
          <button type="button" class="btn btn-ghost" data-act="change-pw">Schimbă parola</button>` : ""}
        ${isLeader ? `<button type="button" class="btn btn-ghost" data-act="edit">Editează</button>
          <button type="button" class="btn btn-ghost" data-act="reset-pw">Resetează parola</button>` : ""}
        ${isLeader && missing ? `<button type="button" class="btn btn-ghost" data-act="send-link">Trimite link de completare</button>` : ""}
        ${m.can_remove ? `<button type="button" class="btn btn-danger" data-act="remove">Elimină din echipă</button>` : ""}
      </div>
      ${isLeader && missing ? `<p class="muted small">Date lipsă: ${esc(missing.map((k) => MISSING_LABELS[k] || k).join(", "))}.</p>` : ""}`;
    const on = (act, fn) => { const b = el.querySelector(`[data-act="${act}"]`); if (b) b.addEventListener("click", fn); return b; };
    on("edit-own", () => openEditOwnModal(m, ctx.onChanged));
    on("change-pw", () => openChangePasswordModal(m));
    on("edit", () => openEditMemberModal(m, ctx.onChanged));
    on("remove", () => openRemoveMemberModal(m, ctx.onChanged));
    const reset = el.querySelector('[data-act="reset-pw"]');
    if (reset) busyOnClick(reset, () => resetPassword(m));
    const link = el.querySelector('[data-act="send-link"]');
    if (link) busyOnClick(link, () => sendCompletionLink(m));
  }

  function goTo(key) {
    const sec = root.querySelector(`#mv-${key}`);
    if (!sec) return;
    sec.scrollIntoView({ block: "start" });
    sec.querySelector(".mv-h").focus({ preventScroll: true });
    hold(sec);
  }
  // The sections above load while we scroll past them and push the target down: keep it in place until they settle or the user moves.
  let release = null;
  function hold(sec) {
    if (release) release();
    const ro = new ResizeObserver(() => sec.scrollIntoView({ block: "start" }));
    const stop = () => { ro.disconnect(); clearTimeout(timer); USER_MOVES.forEach((n) => root.removeEventListener(n, stop)); release = null; };
    const timer = setTimeout(stop, 3000);
    USER_MOVES.forEach((n) => root.addEventListener(n, stop, { passive: true }));
    ro.observe(root);
    release = stop;
  }
  root.querySelector(".mv-chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-goto]");
    if (b) { goTo(b.dataset.goto); if (ctx.onSection) ctx.onSection(b.dataset.goto); }
  });
  if (ctx.section) setTimeout(() => goTo(ctx.section), 0);
  return { goTo, dispose: () => { if (release) release(); observers.forEach((o) => o.disconnect()); } };
}

async function resetPassword(m) {
  if (!(await confirmDialog("Resetezi parola acestui membru?"))) return;
  try {
    const res = await api.post(`/api/admin/members/${m.id}/reset-password`);
    await showOneTimePassword({ title: "Parolă resetată", intro: m.name, username: m.username, password: res.password });
  } catch (e) { toast(e.message, "error"); }
}

async function sendCompletionLink(m) {
  try {
    const [res] = await api.post("/api/completion-links/bulk", { member_ids: [Number(m.id)] });
    if (res && res.queued) toast("Link trimis — se pune în coadă pe WhatsApp.", "success");
    else toast(`Membrul nu are telefon înregistrat. Link: ${res ? res.url : ""}`, "info");
  } catch (e) { toast(e.message, "error"); }
}

// Grupuri: GET /api/groups (what the Grupuri panel lists) filtered to this member.
async function loadMemberGroups(pane, m, ctx) {
  pane.innerHTML = loadingHtml();
  try {
    const mine = (await api.get("/api/groups")).filter((g) => g.members.some((x) => String(x.id) === String(m.id)));
    pane.innerHTML = mine.length
      ? `<div class="tag-list">${mine.map((g) => `<span class="tag-chip">${g.members.find((x) => String(x.id) === String(m.id)).role === "leader" ? STAR : ""}${esc(g.name)}</span>`).join("")}</div>`
      : emptyHtml("Nu face parte din niciun grup.");
    if (ctx.openPanel) {
      pane.insertAdjacentHTML("beforeend", `<p><button type="button" class="btn btn-ghost btn-small" data-open-panel="grupuri">Toate grupurile</button></p>`);
      pane.querySelector("[data-open-panel]").addEventListener("click", () => ctx.openPanel("grupuri"));
    }
  } catch (e) { pane.innerHTML = errorHtml(e); pane.querySelector("[data-retry]")?.addEventListener("click", () => loadMemberGroups(pane, m, ctx)); }
}

// Documente: each document with Vezi / Aprobă / Respinge for who reviews (documents.review, GET /api/documents/member/:id - the
// matrix row). „Vezi” is the authorized download link: the server checks the right and writes the access log of a medical
// sheet (Art. 41.4) on every open. Someone who only looks at themself sees the status and a link to the upload page.
async function loadMemberDocuments(pane, m, ctx) {
  const isSelf = String(currentUser().id) === String(m.id);
  const reviewer = can("documents.review");
  pane.innerHTML = loadingHtml();
  try {
    let rows;
    let left = false;
    if (reviewer) {
      const r = await api.get(`/api/documents/member/${m.id}`);
      left = !!r.left;
      rows = r.documents;
    } else {
      rows = (await api.get("/api/documents/me")).map((d) => ({ key: d.key, title: d.title, status: d.document ? d.document.status : "lipsa", review_note: d.document ? d.document.review_note : null, uploaded_at: d.document ? d.document.uploaded_at : null }));
    }
    if (left) { pane.innerHTML = emptyHtml("Membrul a ieșit din echipă — documentele nu se mai verifică (fișa medicală se șterge, Art. 41.8)."); return; }
    if (!rows.length) { pane.innerHTML = emptyHtml("Niciun document necesar."); return; }
    pane.innerHTML = `<div class="card"><div class="list">${rows.map((d) => `
        <div class="list-item mv-doc" data-doc-id="${d.document_id || ""}" data-doc-title="${esc(d.title)}">
          <div class="list-item-main"><div class="mv-doc-main"><strong>${esc(d.title)}</strong>
            <span class="muted small">${d.uploaded_at ? `încărcat ${esc(fmtDateTime(d.uploaded_at))}` : "neîncărcat"}${d.review_note ? ` · ${esc(d.review_note)}` : ""}</span></div></div>
          <div class="list-item-meta">
            <span class="badge ${DOC_CLASS[d.status] || ""}">${esc(DOC_STATUS_LABELS[d.status] || d.status)}</span>
            ${reviewer ? docActions(d) : ""}
          </div>
        </div>`).join("")}</div></div>
      ${isSelf ? `<a href="/documente" data-link class="btn btn-ghost">Gestionează documentele mele</a>` : ""}`;
    if (!reviewer) return;
    pane.querySelectorAll(".mv-doc").forEach((row) => {
      const id = row.dataset.docId;
      const done = () => { pane.dataset.loaded = ""; loadMemberDocuments(pane, m, ctx); if (ctx.onDocsChanged) ctx.onDocsChanged(); };
      const ok = row.querySelector("[data-approve]");
      if (ok) busyOnClick(ok, async () => {
        try { await api.post(`/api/documents/${id}/review`, { status: "aprobat" }); toast("Document aprobat", "success"); done(); }
        catch (e) { toast(e.message, "error"); }
      });
      const no = row.querySelector("[data-reject]");
      if (no) no.addEventListener("click", () => openRejectModal(id, row.dataset.docTitle, done));
    });
  } catch (e) { pane.innerHTML = errorHtml(e); pane.querySelector("[data-retry]")?.addEventListener("click", () => loadMemberDocuments(pane, m, ctx)); }
}

function docActions(d) {
  let see = "";
  if (d.electronic) see = `<span class="muted small">Acceptat electronic (Art. 72.3)</span>`;
  else if (d.can_open) see = `<a class="btn btn-ghost btn-small" href="/api/documents/file/${esc(d.document_id)}" target="_blank" rel="noopener">Vezi</a>`;
  else if (d.document_id) see = `<span class="muted small">Se deschide doar de Team Leader sau mentor (Art. 58.3, 41.4)</span>`;
  const review = d.document_id && !d.electronic
    ? `${d.status !== "aprobat" ? `<button type="button" class="btn btn-small" data-approve>Aprobă</button>` : ""}${d.status !== "respins" ? `<button type="button" class="btn btn-ghost btn-small" data-reject>Respinge</button>` : ""}` : "";
  return see + review;
}

function openRejectModal(docId, title, onDone) {
  const modal = openModal(`
    <h3>Respinge: ${esc(title)}</h3>
    <p class="muted small">Motivul ajunge la membru în notificare.</p>
    <div class="form">
      <label class="field-label">Motiv<textarea class="input" id="rej-note" rows="3" maxlength="500"></textarea></label>
      <div class="modal-actions-row"><button type="button" class="btn btn-danger" id="rej-ok">Respinge</button><button type="button" class="btn btn-ghost" id="rej-cancel">Renunță</button></div>
      <div class="form-error" id="rej-error" role="alert"></div>
    </div>`);
  modal.el.querySelector("#rej-cancel").addEventListener("click", () => modal.close());
  busyOnClick(modal.el.querySelector("#rej-ok"), async () => {
    const note = modal.el.querySelector("#rej-note").value.trim();
    const err = modal.el.querySelector("#rej-error");
    if (!note) { err.textContent = "Scrie motivul respingerii."; return; }
    try {
      await api.post(`/api/documents/${docId}/review`, { status: "respins", note });
      toast("Document respins", "success");
      modal.close();
      onDone();
    } catch (e) { err.textContent = e.message; }
  });
}

function renderInfo(m, canSeeContacts, isLeader) {
  const rows = m.first_name || m.last_name
    ? [["Prenume", esc(m.first_name || "—")], ["Nume de familie", esc(m.last_name || "—")]]
    : [["Nume", esc(m.name)]];
  if (canSeeContacts) {
    if (m.phone) rows.push(["Telefon", `<a href="tel:+${esc((m.phone || "").replace(/\D/g, ""))}">${esc(fmtPhone(m.phone))}</a> · <a href="https://wa.me/${esc((m.phone || "").replace(/\D/g, ""))}" target="_blank">WhatsApp</a>`]);
    if (m.email) rows.push(["Email", esc(m.email)]);
    if (m.birthdate) rows.push(["Data nașterii", fmtDate(m.birthdate)]);
    if (m.school) rows.push(["Școală", esc(m.school)]);
    if (m.class) rows.push(["Clasă", esc(m.class)]);
  }
  rows.push(["Membru din", m.joined_at ? fmtDate(m.joined_at) : "—"]);
  if ("last_seen_at" in m) rows.push(["Văzut ultima dată", fmtSeen(m.last_seen_at)]);
  if (m.left_at) rows.push(["Ieșit la", fmtDate(m.left_at)]);
  if (m.pause_until) rows.push(["Pauză până la", fmtDate(m.pause_until)]);
  if (isLeader && m.notes) rows.push(["Note (interne)", esc(m.notes)]);
  if (!rows.length) return emptyHtml("Nicio informație de contact vizibilă pentru tine.");
  return `<div class="card"><table class="kv-table">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join("")}</table></div>`;
}

function renderTasks(tasks) {
  if (!tasks) return emptyHtml("Nu ai acces la taskurile acestui membru.");
  if (!tasks.length) return emptyHtml("Niciun task.");
  return `<div class="card"><div class="list">${tasks.map((t) => `
    <div class="list-item ${t.status === "done" ? "done" : ""}">
      <div class="list-item-main"><strong>${esc(t.title)}</strong></div>
      <div class="list-item-meta muted small">${t.due_date ? fmtDate(t.due_date) : ""} <span class="badge ${t.status === "done" ? "badge-ok" : ""}">${esc(TASK_STATUS_LABELS[t.status] || t.status)}</span></div>
    </div>`).join("")}</div></div>`;
}

async function loadGuardians(pane, id, canManage) {
  pane.innerHTML = loadingHtml();
  try {
    const guardians = await api.get(`/api/members/${id}/guardians`);
    pane.innerHTML = `
      <div class="card">
        <div class="card-header"><h4 class="mv-sub">Părinți/tutori</h4>${canManage ? `<button class="btn btn-small" id="add-guardian-btn">+ Adaugă</button>` : ""}</div>
        ${guardians.length ? `<div class="list">${guardians.map((g) => `
          <div class="list-item" data-g-id="${g.id}">
            <div class="list-item-main"><strong>${esc(g.name)}</strong><span class="muted small">${esc(g.relation || "")}</span></div>
            <div class="list-item-meta">
              ${g.phone ? `<a href="tel:+${esc(g.phone.replace(/\D/g, ""))}" class="small">${esc(fmtPhone(g.phone))}</a>` : ""}
              ${canManage ? `<button class="btn-icon" data-del-guardian>&times;</button>` : ""}
            </div>
          </div>`).join("")}</div>` : emptyHtml("Niciun părinte/tutore înregistrat.")}
      </div>`;
    if (canManage) {
      pane.querySelector("#add-guardian-btn").addEventListener("click", () => openGuardianModal(id, () => { pane.dataset.loaded = ""; loadGuardians(pane, id, canManage); }));
      pane.querySelectorAll("[data-del-guardian]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!(await confirmDialog("Ștergi acest părinte/tutore?", { danger: true }))) return;
          const gid = btn.closest("[data-g-id]").dataset.gId;
          try { await api.del(`/api/guardians/${gid}`); pane.dataset.loaded = ""; loadGuardians(pane, id, canManage); }
          catch (e) { toast(e.message, "error"); }
        });
      });
    }
  } catch (e) { pane.innerHTML = errorHtml(e); }
}
// Season attendance, from the profile row itself (`attendance_stats` is there only for who may see it).
function renderAttendance(stats) {
  return `<div class="card">
      <h4 class="mv-sub">Prezență — sezon ${esc(stats.season)}</h4>
      <div class="stats">
        <div class="stat"><span class="stat-value">${fmtPct(stats.pct)}</span><span class="stat-label">Procent</span></div>
        <div class="stat"><span class="stat-value">${stats.present}</span><span class="stat-label">Prezent</span></div>
        <div class="stat"><span class="stat-value">${stats.absent}</span><span class="stat-label">Absent</span></div>
        <div class="stat"><span class="stat-value">${stats.motivat}</span><span class="stat-label">Motivat</span></div>
      </div>
      ${stats.signals && stats.signals.length ? `<div class="signals">${stats.signals.map((s) => `<div class="signal-banner">${linkifyArticles(s.message)}</div>`).join("")}</div>` : ""}
    </div>`;
}

async function loadWarnings(pane, id, isLeader) {
  pane.innerHTML = loadingHtml();
  try {
    const warnings = await api.get(`/api/warnings/member/${id}`);
    pane.innerHTML = `
      <div class="card">
        <div class="card-header"><h4 class="mv-sub">Avertismente</h4>${isLeader ? `<button class="btn btn-small" id="add-warning-btn">+ Adaugă</button>` : ""}</div>
        ${warnings.length ? `<div class="list">${warnings.map((w) => `
          <div class="list-item">
            <div class="list-item-main"><strong>${esc(w.level)}</strong><span class="muted small">${esc(w.reason || "")}</span></div>
            <div class="list-item-meta muted small">${w.article ? esc(w.article) : ""} · ${fmtDate(w.created_at)}</div>
          </div>`).join("")}</div>` : emptyHtml("Niciun avertisment.")}
      </div>`;
    if (isLeader) {
      pane.querySelector("#add-warning-btn").addEventListener("click", () => openWarningModal(id, () => { pane.dataset.loaded = ""; loadWarnings(pane, id, isLeader); }));
    }
  } catch (e) { pane.innerHTML = errorHtml(e); }
}
async function loadOnboarding(pane, id, isLeader) {
  pane.innerHTML = loadingHtml();
  try {
    const o = await api.get(`/api/onboarding/${id}`);
    pane.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h4 class="mv-sub">Integrare (Art. 43)</h4>
          <span class="badge ${o.status === "complet" ? "badge-ok" : o.overdue ? "badge-danger" : "badge-warn"}">${o.status === "complet" ? "Complet" : o.overdue ? "Depășit (30+ zile)" : "În curs"}</span>
        </div>
        <div class="list">${o.checklist.map((c) => `
          <div class="list-item">
            <div class="list-item-main">
              ${isLeader ? `<input type="checkbox" data-step-key="${esc(c.step_key)}" ${c.done ? "checked" : ""}>` : ""}
              <strong>${esc(c.label)}</strong>
            </div>
            <div class="list-item-meta muted small">${c.article ? esc(c.article) : ""}</div>
          </div>`).join("")}</div>
        ${isLeader ? `<div class="modal-actions-row" style="margin-top:12px">
          <button class="btn btn-ghost btn-small" id="ob-restart-btn">Repornește integrarea</button>
          ${o.status === "activ" ? `<button class="btn btn-ghost btn-small" id="ob-cancel-btn">Anulează</button>` : ""}
        </div>` : ""}
      </div>`;
    if (isLeader) {
      pane.querySelectorAll("[data-step-key]").forEach((cb) => {
        cb.addEventListener("change", async () => {
          cb.disabled = true;
          try { await api.post(`/api/onboarding/${id}/checklist/${cb.dataset.stepKey}`, { done: cb.checked }); toast("Checklist actualizat", "success"); }
          catch (e) { cb.checked = !cb.checked; toast(e.message, "error"); }
          finally { cb.disabled = false; }
        });
      });
      pane.querySelector("#ob-restart-btn").addEventListener("click", async () => {
        if (!(await confirmDialog("Repornești procesul de integrare de la zero?"))) return;
        try { await api.post(`/api/onboarding/${id}/restart`); toast("Integrare repornită", "success"); pane.dataset.loaded = ""; loadOnboarding(pane, id, isLeader); }
        catch (e) { toast(e.message, "error"); }
      });
      const cancelBtn = pane.querySelector("#ob-cancel-btn");
      if (cancelBtn) cancelBtn.addEventListener("click", async () => {
        if (!(await confirmDialog("Anulezi procesul de integrare?", { danger: true }))) return;
        try { await api.post(`/api/onboarding/${id}/cancel`); toast("Integrare anulată", "success"); pane.dataset.loaded = ""; loadOnboarding(pane, id, isLeader); }
        catch (e) { toast(e.message, "error"); }
      });
    }
  } catch (e) {
    pane.innerHTML = e.status === 404 ? emptyHtml("Niciun proces de integrare pentru acest membru.") : errorHtml(e);
  }
}

