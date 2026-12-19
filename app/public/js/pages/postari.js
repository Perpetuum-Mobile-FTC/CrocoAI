// Calendar → Postări (docs/design-program-lucru.md §2): the Media team's social media calendar. Week view (columns on
// desktop, stacked days on a phone), list with filters, „Responsabili” per platform, „De urmărit”. Platforms,
// statuses and rights come from the server (GET /api/posts/meta, per-post can_edit).
import { api } from "../api.js";
import { esc, loadingHtml, errorHtml, emptyHtml, toast, openModal, confirmDialog, busyOnClick, fmtDateTime } from "../ui.js";

const METRIC_LABELS = { views: "Vizualizări", likes: "Like-uri", shares: "Distribuiri", saves: "Salvări", comments: "Comentarii", follows: "Urmăritori noi" };
const DAY_NAMES = ["Luni", "Marți", "Miercuri", "Joi", "Vineri", "Sâmbătă", "Duminică"];
const pad = (n) => String(n).padStart(2, "0");
// Local calendar helpers (the browser runs in Romania for this team; the server stores UTC).
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function mondayOf(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
const localInput = (iso) => { if (!iso) return ""; const d = new Date(iso); return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const hhmm = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

let META = null;

export async function mountPostari(container) {
  container.innerHTML = `<div class="container posts">${loadingHtml()}</div>`;
  const root = container.firstElementChild;
  try { META = await api.get("/api/posts/meta"); }
  catch (e) { root.innerHTML = errorHtml(e); return; }
  const params = new URLSearchParams(location.search);
  const state = { view: ["lista", "responsabili"].includes(params.get("vedere")) ? params.get("vedere") : "saptamana", week: mondayOf(new Date()), filters: {} };
  root.innerHTML = `
    <div class="page-header"><h1>Calendar de postări</h1>${META.can_edit ? `<button class="btn" id="post-new">+ Postare</button>` : ""}</div>
    <div id="posts-overview"></div>
    <div class="filters" role="group" aria-label="Vedere">
      <button type="button" class="filter-btn" data-pview="saptamana">Săptămână</button>
      <button type="button" class="filter-btn" data-pview="lista">Listă</button>
      <button type="button" class="filter-btn" data-pview="responsabili">Responsabili</button>
    </div>
    <div id="posts-body"></div>`;
  const body = root.querySelector("#posts-body");
  const refresh = () => { loadOverview(root.querySelector("#posts-overview"), refresh); show(); };
  function show() {
    root.querySelectorAll("[data-pview]").forEach((b) => { const on = b.dataset.pview === state.view; b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on)); });
    const url = new URL(location.href);
    url.searchParams.set("vedere", state.view);
    url.searchParams.delete("post");
    history.replaceState({}, "", url.pathname + url.search);
    ({ saptamana: renderWeek, lista: renderList, responsabili: renderOwners })[state.view](body, state, refresh);
  }
  root.querySelectorAll("[data-pview]").forEach((b) => b.addEventListener("click", () => { state.view = b.dataset.pview; show(); }));
  root.querySelector("#post-new")?.addEventListener("click", () => openEditor(null, refresh));
  loadOverview(root.querySelector("#posts-overview"), refresh);
  show();
  // Deep link from a notification: /outreach?tab=postari&post=ID
  if (params.get("post")) {
    try { openPost(await api.get(`/api/posts/${encodeURIComponent(params.get("post"))}`), refresh); } catch (e) { toast(e.message, "error"); }
  }
}

function postChip(p, { withDate = false } = {}) {
  return `<button type="button" class="post-chip post-${esc(p.platform)}${p.status === "publicat" ? " is-published" : ""}" data-post="${p.id}">
      <span class="post-chip-top"><span class="post-platform">${esc(p.platform_label)}</span>${p.planned_at ? `<span class="muted small">${esc(withDate ? fmtDateTime(p.planned_at) : hhmm(p.planned_at))}</span>` : ""}</span>
      <strong>${esc(p.title)}</strong>
      <span class="post-chip-bottom"><span class="badge post-st-${esc(p.status)}">${esc(p.status_label)}</span>${p.is_example ? ` <span class="badge">exemplu</span>` : ""}${p.metrics_due.length ? ` <span class="badge badge-warn">metrici ${esc(p.metrics_due.join(", "))}</span>` : ""}
        ${p.owners.length ? `<span class="muted small">${esc(p.owners.map((o) => o.name.split(" ")[0]).join(", "))}</span>` : ""}</span>
    </button>`;
}

function wireChips(el, posts, refresh) {
  el.querySelectorAll("[data-post]").forEach((b) => b.addEventListener("click", () => {
    const p = posts.find((x) => String(x.id) === b.dataset.post);
    if (p) openPost(p, refresh);
  }));
}

async function loadOverview(el, refresh) {
  let o;
  try { o = await api.get("/api/posts/overview"); } catch (e) { el.innerHTML = ""; return; }
  if (!o.due.length && !o.metrics_due.length && !o.platforms.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="card card-warning">
      <div class="card-header"><h2>De urmărit</h2>${o.platforms.length ? `<span class="muted small">Ești responsabil de: ${esc(o.platforms.map((p) => p.label).join(", "))}</span>` : ""}</div>
      ${o.due.length ? `<h3>În următoarele 7 zile, încă neprogramate</h3><div class="post-chips">${o.due.map((p) => postChip(p, { withDate: true })).join("")}</div>` : `<p class="muted small">Nimic urgent în următoarele 7 zile.</p>`}
      ${o.metrics_due.length ? `<h3>De trecut metricile</h3><div class="post-chips">${o.metrics_due.map((p) => postChip(p, { withDate: true })).join("")}</div>` : ""}
    </div>`;
  wireChips(el, [...o.due, ...o.metrics_due], refresh);
}

async function renderWeek(body, state, refresh) {
  body.innerHTML = loadingHtml();
  const from = ymd(state.week), to = ymd(addDays(state.week, 6));
  let posts, ideas;
  try { [posts, ideas] = await Promise.all([api.get(`/api/posts?from=${from}&to=${to}`), api.get("/api/posts")]); }
  catch (e) { body.innerHTML = errorHtml(e); return; }
  ideas = ideas.filter((p) => !p.planned_at);
  const today = ymd(new Date());
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => { const d = addDays(state.week, i); return { date: ymd(d), label: DAY_NAMES[i], posts: posts.filter((p) => ymd(new Date(p.planned_at)) === ymd(d)) }; });
  body.innerHTML = `
    <div class="card">
      <div class="lab-weeknav">
        <button type="button" class="cal-arrow" data-pweek="-7" aria-label="Săptămâna anterioară">&#8592;</button>
        <div class="lab-weeklabel"><strong>${esc(from.slice(8))}.${esc(from.slice(5, 7))} – ${esc(to.slice(8))}.${esc(to.slice(5, 7))}.${esc(to.slice(0, 4))}</strong>
          <button type="button" class="link-btn small" data-pweek="0">Săptămâna asta</button></div>
        <button type="button" class="cal-arrow" data-pweek="7" aria-label="Săptămâna următoare">&#8594;</button>
      </div>
      <div class="post-week">${days.map((d) => `
        <section class="post-day${d.date === today ? " is-today" : ""}" aria-label="${esc(`${d.label} ${d.date}`)}">
          <div class="post-day-top"><h3 class="post-day-head">${esc(d.label)} <span class="muted small">${esc(d.date.slice(8))}.${esc(d.date.slice(5, 7))}</span></h3>
            ${META.can_edit ? `<button type="button" class="link-btn small" data-new-on="${d.date}" aria-label="${esc(`Adaugă postare ${d.label}`)}">+ adaugă</button>` : ""}</div>
          ${d.posts.map((p) => postChip(p)).join("") || `<p class="muted small post-empty">nimic planificat</p>`}
        </section>`).join("")}</div>
    </div>
    <div class="card">
      <div class="card-header"><h2>Idei fără dată (${ideas.length})</h2>
        ${META.can_edit && ideas.some((p) => p.is_example) ? `<button type="button" class="btn btn-ghost btn-small" id="del-examples">Șterge exemplele</button>` : ""}</div>
      ${ideas.length ? `<div class="post-chips">${ideas.map((p) => postChip(p)).join("")}</div>` : `<p class="muted small">Nicio idee în așteptare.</p>`}
    </div>`;
  body.querySelectorAll("[data-pweek]").forEach((b) => b.addEventListener("click", () => {
    state.week = +b.dataset.pweek === 0 ? mondayOf(new Date()) : addDays(state.week, +b.dataset.pweek);
    renderWeek(body, state, refresh);
  }));
  body.querySelectorAll("[data-new-on]").forEach((b) => b.addEventListener("click", () => openEditor({ planned_at_local: `${b.dataset.newOn}T18:00` }, refresh)));
  wireChips(body, [...posts, ...ideas], refresh);
  const del = body.querySelector("#del-examples");
  if (del) busyOnClick(del, async () => {
    if (!(await confirmDialog("Ștergi toate ideile marcate „exemplu”?", { danger: true }))) return;
    try { const r = await api.del("/api/posts/examples"); toast(`Am șters ${r.deleted} exemple`, "success"); refresh(); } catch (e) { toast(e.message, "error"); }
  });
}

async function renderList(body, state, refresh) {
  const f = state.filters;
  body.innerHTML = `<div class="card">
      <div class="post-filters">
        <select class="input input-small" id="pf-status" aria-label="Status"><option value="">Toate statusurile</option>${Object.entries(META.statuses).map(([k, l]) => `<option value="${k}"${f.status === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>
        <select class="input input-small" id="pf-platform" aria-label="Platformă"><option value="">Toate platformele</option>${Object.entries(META.platforms).map(([k, l]) => `<option value="${k}"${f.platform === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>
        <label class="post-mine"><input type="checkbox" id="pf-mine"${f.mine ? " checked" : ""}> Ale mele</label>
      </div>
      <div id="pf-list">${loadingHtml()}</div></div>`;
  const read = () => { f.status = body.querySelector("#pf-status").value; f.platform = body.querySelector("#pf-platform").value; f.mine = body.querySelector("#pf-mine").checked; };
  body.querySelectorAll("#pf-status, #pf-platform, #pf-mine").forEach((x) => x.addEventListener("change", () => { read(); renderList(body, state, refresh); }));
  const q = new URLSearchParams();
  if (f.status) q.set("status", f.status);
  if (f.platform) q.set("platform", f.platform);
  if (f.mine) q.set("mine", "1");
  const el = body.querySelector("#pf-list");
  try {
    const posts = await api.get(`/api/posts?${q}`);
    el.innerHTML = posts.length ? `<div class="post-chips post-chips-list">${posts.map((p) => postChip(p, { withDate: true })).join("")}</div>` : emptyHtml("Nicio postare.");
    wireChips(el, posts, refresh);
  } catch (e) { el.innerHTML = errorHtml(e); }
}

async function renderOwners(body, state, refresh) {
  body.innerHTML = loadingHtml();
  let o, members = [];
  try {
    o = await api.get("/api/posts/owners");
    if (o.can_manage) members = (await api.get("/api/members")).filter((m) => m.status === "activ");
  } catch (e) { body.innerHTML = errorHtml(e); return; }
  body.innerHTML = `<div class="card"><div class="card-header"><h2>Responsabili de platformă</h2></div>
      <p class="muted small">Responsabilul vede ce urmează pe platforma lui și primește remindere înainte de fiecare postare.</p>
      <div class="list">${o.platforms.map((p) => `
        <div class="list-item"><div class="list-item-main"><strong>${esc(p.label)}</strong></div>
          <div class="list-item-meta">${o.can_manage
            ? `<select class="input input-small" data-owner="${p.platform}" aria-label="Responsabil ${esc(p.label)}"><option value="">— nimeni —</option>${members.map((m) => `<option value="${m.id}"${p.owner && p.owner.id === m.id ? " selected" : ""}>${esc(m.name)}</option>`).join("")}</select>`
            : `<span>${p.owner ? esc(p.owner.name) : `<span class="muted">nimeni</span>`}</span>`}</div></div>`).join("")}</div></div>`;
  body.querySelectorAll("[data-owner]").forEach((s) => s.addEventListener("change", async () => {
    s.disabled = true;
    try { await api.put(`/api/posts/owners/${s.dataset.owner}`, { member_id: s.value || null }); toast("Responsabil salvat", "success"); refresh(); }
    catch (e) { toast(e.message, "error"); } finally { s.disabled = false; }
  }));
}

// ─── Detail (read-only) / editor ───
function openPost(p, refresh) {
  if (p.can_edit) return openEditor(p, refresh);
  const m = openModal(`<h3>${esc(p.title)}</h3>
    <p><span class="badge">${esc(p.platform_label)}</span> <span class="badge post-st-${esc(p.status)}">${esc(p.status_label)}</span>${p.format ? ` <span class="muted small">${esc(p.format)}</span>` : ""}</p>
    <p class="small">${p.planned_at ? `Planificată: ${esc(fmtDateTime(p.planned_at))}` : "Fără dată"}${p.owners.length ? ` · Responsabili: ${esc(p.owners.map((o) => o.name).join(", "))}` : ""}</p>
    ${p.hook ? `<h4>Hook</h4><p class="post-text">${esc(p.hook)}</p>` : ""}
    ${p.script ? `<h4>Script / descriere</h4><p class="post-text">${esc(p.script)}</p>` : ""}
    ${p.link ? `<p><a href="${esc(p.link)}" target="_blank" rel="noopener">Deschide postarea</a></p>` : ""}
    ${metricsTable(p)}`);
  return m;
}

function metricsTable(p) {
  if (!p.metrics["48h"] && !p.metrics["7d"]) return "";
  return `<h4>Metrici</h4><table class="data-table post-metrics"><thead><tr><th></th><th>48h</th><th>7 zile</th></tr></thead><tbody>
    ${META.metrics.map((k) => `<tr><td>${esc(METRIC_LABELS[k])}</td><td>${p.metrics["48h"]?.[k] ?? "—"}</td><td>${p.metrics["7d"]?.[k] ?? "—"}</td></tr>`).join("")}</tbody></table>`;
}

async function openEditor(p, refresh) {
  const isNew = !p || !p.id;
  const v = p || {};
  let members = [];
  try { members = (await api.get("/api/members")).filter((m) => m.status === "activ"); } catch (e) { /* the owner picker stays empty */ }
  const owners = new Set(v.owner_ids || []);
  const modal = openModal(`
    <h3>${isNew ? "Postare nouă" : "Postare"}</h3>
    <div class="form post-form">
      <label class="field-label">Idee / titlu<input class="input" id="pe-title" maxlength="200" value="${esc(v.title || "")}"></label>
      <div class="lab-form-row">
        <label class="field-label">Platformă<select class="input" id="pe-platform">${Object.entries(META.platforms).map(([k, l]) => `<option value="${k}"${v.platform === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
        <label class="field-label">Format<input class="input" id="pe-format" list="pe-formats" maxlength="60" value="${esc(v.format || "")}"></label>
        <datalist id="pe-formats">${META.formats.map((f) => `<option value="${esc(f)}">`).join("")}</datalist>
      </div>
      <label class="field-label">Data și ora planificate<input type="datetime-local" class="input" id="pe-when" value="${esc(v.planned_at ? localInput(v.planned_at) : v.planned_at_local || "")}"></label>
      <div class="field-label"><span>Status</span><div class="filters post-status" role="group" aria-label="Status">${Object.entries(META.statuses).map(([k, l]) => `<button type="button" class="filter-btn${(v.status || "idee") === k ? " active" : ""}" data-st="${k}" aria-pressed="${(v.status || "idee") === k}">${esc(l)}</button>`).join("")}</div></div>
      <label class="field-label">Hook (prima frază / primele 3 secunde)<textarea class="input" id="pe-hook" rows="2" maxlength="5000">${esc(v.hook || "")}</textarea></label>
      <label class="field-label">Script / descriere<textarea class="input" id="pe-script" rows="5" maxlength="5000">${esc(v.script || "")}</textarea></label>
      <div class="field-label"><span>Responsabili</span>
        <input class="input input-small" id="pe-owner-q" placeholder="Caută…" aria-label="Caută responsabil">
        <div class="post-owners">${members.map((m) => `<label class="post-owner" data-name="${esc(m.name.toLowerCase())}"><input type="checkbox" value="${m.id}"${owners.has(m.id) ? " checked" : ""}> ${esc(m.name)}</label>`).join("")}</div></div>
      <label class="field-label">Link după publicare<input class="input" id="pe-link" type="url" inputmode="url" placeholder="https://" value="${esc(v.link || "")}"></label>
      <label class="field-label">Etichete (separate prin virgulă)<input class="input" id="pe-tags" maxlength="200" value="${esc((v.tags || []).join(", "))}"></label>
      <div class="post-form-actions"><button type="button" class="btn" id="pe-save">Salvează</button>${!isNew ? `<button type="button" class="btn btn-ghost btn-small" id="pe-del">Șterge</button>` : ""}</div>
      <div class="form-error" id="pe-error" role="alert"></div>
    </div>
    ${!isNew && v.status === "publicat" ? metricsForm(v) : ""}`);
  const $ = (s) => modal.el.querySelector(s);
  let status = v.status || "idee";
  modal.el.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", () => {
    status = b.dataset.st;
    modal.el.querySelectorAll("[data-st]").forEach((x) => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", String(x === b)); });
  }));
  $("#pe-owner-q").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    modal.el.querySelectorAll(".post-owner").forEach((l) => l.classList.toggle("hidden", !!q && !l.dataset.name.includes(q) && !l.querySelector("input").checked));
  });
  busyOnClick($("#pe-save"), async () => {
    $("#pe-error").textContent = "";
    const data = {
      title: $("#pe-title").value, platform: $("#pe-platform").value, format: $("#pe-format").value, planned_at: $("#pe-when").value || null,
      status, hook: $("#pe-hook").value, script: $("#pe-script").value, link: $("#pe-link").value, tags: $("#pe-tags").value,
      owner_ids: [...modal.el.querySelectorAll(".post-owner input:checked")].map((c) => Number(c.value)),
    };
    try {
      if (isNew) await api.post("/api/posts", data); else await api.patch(`/api/posts/${v.id}`, data);
      modal.close();
      toast("Postare salvată", "success");
      refresh();
    } catch (e) { $("#pe-error").textContent = e.message; }
  });
  $("#pe-del")?.addEventListener("click", async () => {
    if (!(await confirmDialog("Ștergi postarea?", { danger: true }))) return;
    try { await api.del(`/api/posts/${v.id}`); modal.close(); toast("Postare ștearsă", "success"); refresh(); } catch (e) { $("#pe-error").textContent = e.message; }
  });
  modal.el.querySelectorAll("[data-metrics]").forEach((btn) => busyOnClick(btn, async () => {
    const cp = btn.dataset.metrics;
    const values = Object.fromEntries(META.metrics.map((k) => [k, $(`#pm-${cp}-${k}`).value]));
    try { await api.put(`/api/posts/${v.id}/metrics/${cp}`, values); toast(`Metrici ${cp} salvate`, "success"); refresh(); }
    catch (e) { toast(e.message, "error"); }
  }));
}

function metricsForm(p) {
  return `<h4>Metrici (le treci de mână)</h4>
    <div class="post-metrics-form">${META.checkpoints.map((cp) => `
      <fieldset class="post-metrics-col"><legend>${cp === "48h" ? "După 48 de ore" : "După 7 zile"}</legend>
        ${META.metrics.map((k) => `<label class="field-label">${esc(METRIC_LABELS[k])}<input class="input input-small" type="number" min="0" inputmode="numeric" id="pm-${cp}-${k}" value="${p.metrics[cp]?.[k] ?? ""}"></label>`).join("")}
        <button type="button" class="btn btn-ghost btn-small" data-metrics="${cp}">Salvează ${cp}</button>
      </fieldset>`).join("")}</div>`;
}
