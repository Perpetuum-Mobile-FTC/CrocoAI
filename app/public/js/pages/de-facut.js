// De făcut: ONE page for teme, taskuri, remindere and the to-do points of group assignments (docs/design-de-facut.md).
// Same shape as Echipă: a toolbar (search + filters behind „Filtre” on a phone), one list, and a row opens a popup that is
// part of the address (Back closes it). What the viewer sees comes from the rows and `can(action)` / the server, never a role list.
import { api } from "../api.js";
import { esc, fmtDate, fmtDateTime, loadingHtml, errorHtml, emptyHtml, toast, openModal } from "../ui.js";
import { icon } from "../icons.js";
import * as router from "../router.js";
import { can, currentUser } from "../app.js";
import { deFacutState } from "../legacy-urls.js";
import { buildItems, view, availableScopes, defaultScope, hasReview, isOverdue, countLabel, KIND_LABELS, TYPE_OPTIONS, STATUS_OPTIONS, SORT_OPTIONS } from "../de-facut-model.js";
import { mountTema, openCreateModal } from "./teme.js";
import { openTaskModal, renderTaskPopup, renderBatchPopup, fmtRemind, AUDIENCE } from "./de-facut-task.js";

// A popup that is part of the page: wide dialog (full screen on a phone). `onClose` fires on X / Escape / backdrop.
function openWide(html, onClose) {
  const modal = openModal(html, { onClose });
  modal.el.querySelector(".modal").classList.add("modal-wide");
  return modal;
}

const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`;
const fsel = (k, label, opts) => `<label class="ep-f"><span>${esc(label)}</span><select class="input" data-f="${k}">${opts}</select></label>`;

export async function mountDeFacut(container) {
  const me = currentUser();
  const isManager = can("tasks.assign"); // the assignee picker of the task form
  container.innerHTML = `
    <div class="df">
      <div class="container df-page">
        <div class="page-header">
          <h1>De făcut</h1>
          <div class="page-header-actions" id="df-tools"></div>
        </div>
        <div id="df-filters"></div>
        <div id="df-list">${loadingHtml()}</div>
      </div>
    </div>`;
  const $ = (sel) => container.querySelector(sel);

  const st = {
    data: { tasks: [], assignments: [], todos: [] }, items: [], targets: { departments: [], groups: [] }, members: [], audiences: [],
    f: { q: "", scope: "mine", type: "", status: "", sort: "termen" }, scopeChosen: false, restOpen: false, ready: false,
  };
  let disposed = false;
  let seq = 0;

  // ─── Data ───
  async function loadData() {
    const my = ++seq;
    const jobs = {
      tasks: api.get("/api/tasks"),
      mine: api.get("/api/assignments?scope=mine"),
      given: api.get("/api/assignments?scope=given"),
      review: api.get("/api/assignments?scope=review"),
      all: can("assignments.view_dept") ? api.get("/api/assignments?scope=all") : Promise.resolve([]), // a department head: the department's teme
      todos: api.get("/api/assignments/my-todos"),
    };
    const keys = Object.keys(jobs);
    const res = await Promise.allSettled(Object.values(jobs));
    if (my !== seq) return false;
    const out = Object.fromEntries(keys.map((k, i) => [k, res[i]]));
    if (out.tasks.status !== "fulfilled") throw out.tasks.reason;
    const ok = (k) => (out[k].status === "fulfilled" ? out[k].value : []);
    const byId = new Map();
    for (const [list, flag] of [[ok("all"), null], [ok("given"), "__given"], [ok("mine"), "__mine"]]) {
      for (const a of list) byId.set(a.id, { ...(byId.get(a.id) || {}), ...a, ...(flag ? { [flag]: true } : {}) });
    }
    for (const r of ok("review")) byId.set(r.id, { ...(byId.get(r.id) || {}), ...r }); // adds `waiting`
    st.data = { tasks: out.tasks.value, assignments: [...byId.values()], todos: ok("todos") };
    rebuild();
    return true;
  }
  function rebuild() { st.items = buildItems({ ...st.data, meId: me.id }); }

  async function loadExtras() {
    const [t, m, a] = await Promise.allSettled([
      api.get("/api/assignments/targets"),
      isManager ? api.get("/api/members") : Promise.resolve([]),
      can("reminders.create_group") ? api.get("/api/reminders/audiences") : Promise.resolve([]),
    ]);
    if (t.status === "fulfilled") st.targets = t.value;
    if (m.status === "fulfilled") st.members = m.value;
    if (a.status === "fulfilled") st.audiences = a.value;
  }
  const canGive = () => st.targets.departments.length > 0 || st.targets.groups.length > 0;

  // ─── Tools: + Nou ───
  function renderTools() {
    $("#df-tools").innerHTML = `<details class="ep-menu df-new"><summary class="btn">+ Nou</summary>
        <div class="ep-menu-list">
          <button type="button" class="btn btn-ghost" data-new="task">Task</button>
          <button type="button" class="btn btn-ghost" data-new="reminder">${icon("bell")} Reminder</button>
          ${canGive() ? `<button type="button" class="btn btn-ghost" data-new="tema">Temă</button>` : ""}
        </div></details>`;
    $("#df-tools").querySelectorAll("[data-new]").forEach((b) => b.addEventListener("click", () => {
      const d = $(".df-new"); if (d) d.open = false;
      const kind = b.dataset.new;
      if (kind === "tema") openCreateModal(st.targets);
      else openTaskModal(null, st.members, isManager, () => refresh(), { kind, audiences: st.audiences });
    }));
  }

  // ─── Toolbar ───
  const wide = window.matchMedia("(min-width: 641px)");
  wide.addEventListener("change", () => { const d = $(".ep-fmore"); if (d) d.open = wide.matches; });

  function renderFilters() {
    const scopes = availableScopes(st.items, { canGive: canGive() });
    if (!scopes.some(([k]) => k === st.f.scope)) st.f.scope = scopes[0][0];
    const review = hasReview(st.items);
    const archived = st.items.some((i) => i.state === "archived");
    const statuses = STATUS_OPTIONS.filter(([v]) => (v !== "de_verificat" || review) && (v !== "arhiva" || archived));
    if (!statuses.some(([v]) => v === st.f.status)) st.f.status = "";
    $("#df-filters").innerHTML = `<div class="ep-fbar" role="search">
        <label class="ep-search"><span class="sr-only">Caută</span>
          <input class="input" type="search" data-f="q" autocomplete="off" placeholder="Caută după titlu, tip sau persoană…" value="${esc(st.f.q)}"></label>
        <details class="ep-fmore"${wide.matches ? " open" : ""}><summary class="btn btn-ghost" id="df-fsum"></summary><div class="ep-fgrid">
          ${scopes.length > 1 ? fsel("scope", "Arată", scopes.map(([v, l]) => opt(v, l, st.f.scope)).join("")) : ""}
          ${fsel("type", "Tip", TYPE_OPTIONS.map(([v, l]) => opt(v, l, st.f.type)).join(""))}
          ${fsel("status", "Status", statuses.map(([v, l]) => opt(v, l, st.f.status)).join(""))}
          ${fsel("sort", "Sortare", SORT_OPTIONS.map(([v, l]) => opt(v, l, st.f.sort)).join(""))}
        </div></details>
        <span class="ep-count" id="df-count" role="status" aria-live="polite"></span>
      </div>`;
    $("#df-filters").querySelectorAll("[data-f]").forEach((el) =>
      el.addEventListener(el.tagName === "INPUT" ? "input" : "change", () => {
        st.f[el.dataset.f] = el.value;
        if (el.dataset.f === "scope") st.scopeChosen = true;
        renderList();
      }));
    summarizeFilters();
  }
  function summarizeFilters() {
    const sum = $("#df-fsum");
    if (!sum) return;
    const n = ["type", "status"].filter((k) => st.f[k]).length + (st.f.sort !== "termen" ? 1 : 0) + (st.f.scope !== defaultScope(st.items) ? 1 : 0);
    sum.textContent = n ? `Filtre (${n} active)` : "Filtre";
  }

  // ─── List ───
  const hrefOf = (it) => (it.kind === "tema" ? `/teme/${it.id}` : it.kind === "punct" ? `/teme/${it.raw.assignment_id}` : it.kind === "batch" ? `/teme?grup=${it.id}` : `/teme?task=${it.id}`);

  function whenHtml(it) {
    const out = [];
    if (it.atKind === "due") {
      const txt = it.dueAt ? fmtDateTime(it.dueAt) : fmtDate(it.dueDate);
      out.push(isOverdue(it) ? `<span class="badge badge-danger">Termen depășit: ${esc(txt)}</span>` : `<span class="df-when">Termen: ${esc(txt)}</span>`);
    }
    if (it.remindAt) out.push(`<span class="df-when" title="${it.reminded ? "Reminder trimis" : "Reminder"}">${icon("bell")} ${esc(fmtRemind(it.remindAt))}${it.reminded ? ` ${icon("check")}` : ""}</span>`);
    if (!out.length && (it.kind === "tema" || it.kind === "task")) out.push(`<span class="df-when df-dim">fără termen</span>`);
    return out.join("");
  }

  function rowHtml(it) {
    const who = it.kind === "batch" ? AUDIENCE[it.raw.batch_audience] || "Grup" : it.who;
    const meta = [who, it.action, it.progressText].filter(Boolean);
    return `<article class="df-row${it.state === "done" ? " df-done" : ""}" data-key="${esc(it.key)}" role="listitem">
        ${it.checkable ? `<label class="check-hit"><input type="checkbox" data-toggle ${it.state === "done" ? "checked" : ""} aria-label="Gata: ${esc(it.title)}"></label>` : ""}
        <div class="ep-main df-main">
          <a class="df-open" href="${esc(hrefOf(it))}" data-link>${esc(it.title)}</a>
          ${meta.map((m) => `<span class="ep-meta">${esc(m)}</span>`).join("")}
        </div>
        <div class="ep-pills">
          <span class="badge df-type">${esc(KIND_LABELS[it.kind])}</span>
          ${whenHtml(it)}
          ${it.waiting ? `<span class="badge badge-warn">${it.waiting === 1 ? "1 de verificat" : `${it.waiting} de verificat`}</span>` : ""}
          ${it.status ? `<span class="badge ${it.status.cls}"><span class="sr-only">Status: </span>${esc(it.status.text)}</span>` : ""}
        </div>
      </article>`;
  }

  function renderList() {
    summarizeFilters();
    const { main, rest } = view(st.items, st.f);
    const count = $("#df-count");
    if (count) count.textContent = `${countLabel(main.length)}${rest.length ? ` · ${rest.length} terminate` : ""}`;
    const listEl = $("#df-list");
    if (!main.length && !rest.length) {
      const filtered = st.f.q || st.f.type || st.f.status;
      listEl.innerHTML = `${emptyHtml(filtered ? "Nimic nu corespunde filtrelor." : "Nimic de făcut. Bravo!")}${filtered ? `<p class="ep-reset"><button type="button" class="btn btn-ghost" id="df-reset">Șterge filtrele</button></p>` : ""}`;
      listEl.querySelector("#df-reset")?.addEventListener("click", () => { st.f = { ...st.f, q: "", type: "", status: "" }; renderFilters(); renderList(); });
      return;
    }
    listEl.innerHTML = `${main.length ? `<div class="ep-list" role="list">${main.map(rowHtml).join("")}</div>` : emptyHtml("Nimic de făcut. Bravo!")}
      ${rest.length ? `<details class="df-rest"${st.restOpen ? " open" : ""}><summary>Terminate (${rest.length})</summary><div class="ep-list" role="list">${rest.map(rowHtml).join("")}</div></details>` : ""}`;
    listEl.querySelector(".df-rest")?.addEventListener("toggle", (e) => { st.restOpen = e.target.open; });
  }

  // One tap: a task / a to-do point of a group assignment is done.
  $("#df-list").addEventListener("change", async (e) => {
    const box = e.target.closest("[data-toggle]");
    if (!box) return;
    const key = box.closest(".df-row").dataset.key;
    const it = st.items.find((i) => i.key === key);
    if (!it) return;
    box.disabled = true;
    try {
      if (it.kind === "punct") {
        await api.patch(`/api/submissions/${it.raw.submission_id}/todos/${it.raw.todo_id}`, { done: true });
        st.data.todos = st.data.todos.filter((p) => !(p.submission_id === it.raw.submission_id && p.todo_id === it.raw.todo_id));
        toast("Punct bifat", "success");
      } else {
        const status = box.checked ? "done" : "pending";
        await api.patch(`/api/tasks/${it.id}`, { status });
        st.data.tasks = st.data.tasks.map((t) => (t.id === it.id ? { ...t, status } : t));
        toast(box.checked ? "Task gata" : "Task redeschis", "success");
      }
      rebuild();
      renderFilters(); renderList();
      const again = $(`.df-row[data-key="${CSS.escape(key)}"] [data-toggle]`);
      if (again) again.focus();
    } catch (err) { box.checked = !box.checked; box.disabled = false; toast(err.message, "error"); }
  });

  // Row click opens the popup too (the title link stays the keyboard / new-tab way in).
  $("#df-list").addEventListener("click", (e) => {
    if (e.target.closest("a, button, input, label, summary")) return;
    const row = e.target.closest(".df-row");
    const it = row && st.items.find((i) => i.key === row.dataset.key);
    if (it) router.navigate(hrefOf(it));
  });

  // ─── Popup, driven by the address ───
  let current = null; // { key, modal, root, kind }
  let depth = 0; // history entries added by the popup since the list: closing goes back that far
  let lastDepth = null;
  let silent = false;

  function closeCurrent() {
    if (!current) return;
    const c = current;
    current = null;
    silent = true;
    try { c.modal.close(); } finally { silent = false; }
  }
  // The user closed the popup (X, Escape, backdrop, deleted item): leave its history entry; the list reloads (anything may have changed inside).
  function leavePopup() {
    if (silent || disposed) return;
    current = null;
    refresh();
    if (depth > 0) history.back();
    else history.replaceState({ df: 0 }, "", "/teme");
  }

  async function openPopup(kind, id) {
    const key = `${kind}:${id}`;
    if (current && current.key === key) return;
    closeCurrent();
    const modal = openWide(`<div class="df-popup" id="df-pop">${loadingHtml()}</div>`, leavePopup);
    const mine = { key, modal, root: modal.el.querySelector("#df-pop"), kind };
    current = mine;
    const dialog = modal.el.querySelector(".modal");
    if (kind === "a") {
      dialog.setAttribute("aria-label", "Temă");
      await mountTema(mine.root, id, { onDeleted: () => modal.close() });
      const h1 = mine.root.querySelector("h1");
      if (h1 && current === mine) { h1.id = h1.id || "df-pop-title"; dialog.setAttribute("aria-labelledby", h1.id); }
      return;
    }
    const draw = () => {
      if (current !== mine) return;
      const ctx = { members: st.members, isManager, audiences: st.audiences, changed: async () => { await refresh(); draw(); }, close: () => modal.close() };
      if (kind === "t") {
        const t = st.data.tasks.find((x) => String(x.id) === String(id));
        if (!t) { mine.root.innerHTML = `<h2 class="df-pop-title" tabindex="-1">Task negăsit</h2>${emptyHtml("Taskul nu mai există sau nu ai acces la el.")}`; return; }
        renderTaskPopup(mine.root, t, ctx);
      } else {
        const tasks = st.data.tasks.filter((x) => String(x.batch_id) === String(id));
        if (!tasks.length) { mine.root.innerHTML = `<h2 class="df-pop-title" tabindex="-1">Reminder negăsit</h2>${emptyHtml("Reminderul nu mai există sau nu ai acces la el.")}`; return; }
        renderBatchPopup(mine.root, tasks, ctx);
      }
      mine.root.querySelector(".df-pop-title").id = "df-pop-title";
      dialog.setAttribute("aria-labelledby", "df-pop-title");
    };
    draw();
    mine.root.querySelector(".df-pop-title")?.focus({ preventScroll: true });
  }

  function apply(s) {
    if (s.type) st.f.type = s.type;
    if (s.status) { st.f.status = s.status; st.f.scope = "all"; st.scopeChosen = true; }
    if (s.type || s.status) { renderFilters(); renderList(); }
    if (s.assignmentId) openPopup("a", s.assignmentId);
    else if (s.taskId) openPopup("t", s.taskId);
    else if (s.batchId) openPopup("b", s.batchId);
    else closeCurrent();
  }

  // Router hook (router.js): same page, other address -> handled here without remounting (Back closes the popup).
  let pending = null;
  function onLocation(pathname, search) {
    const s = deFacutState(pathname, search);
    if (!s) return false;
    const popup = !!(s.assignmentId || s.taskId || s.batchId);
    const marked = history.state && Number.isInteger(history.state.df);
    if (marked) depth = history.state.df;
    else depth = lastDepth === null || !popup ? 0 : lastDepth + 1;
    lastDepth = depth;
    history.replaceState({ ...(history.state || {}), df: depth }, "", s.canonical || undefined);
    if (st.ready) apply(s); else pending = s;
    return true;
  }

  // Reload the data behind the list without blanking it.
  async function refresh() {
    try { if (await loadData()) { renderFilters(); renderList(); } }
    catch (e) { toast(e.message, "error"); }
  }

  // ─── Boot ───
  const cleanup = () => { disposed = true; closeCurrent(); };
  cleanup.onLocation = onLocation;
  onLocation(location.pathname, location.search); // the address we were mounted at (popup, legacy ?tab=)

  async function boot() {
    try { await Promise.all([loadData(), loadExtras()]); }
    catch (e) {
      $("#df-list").innerHTML = errorHtml(e);
      $("#df-list").querySelector("[data-retry]")?.addEventListener("click", boot);
      return;
    }
    if (disposed) return;
    st.ready = true;
    if (!st.scopeChosen) st.f.scope = defaultScope(st.items);
    renderTools(); renderFilters(); renderList();
    if (pending) { const s = pending; pending = null; apply(s); }
  }
  boot();
  return cleanup;
}
