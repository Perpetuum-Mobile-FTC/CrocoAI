// Calendar → Laborator (docs/design-program-lucru.md §1): „Programul meu” (weekly grid: tap a slot, drag with the
// mouse, long-press + drag on a phone) and „Echipa” (heatmap, who comes when, closures). Hours, step and every right
// come from the server (GET /api/lab/*, /api/auth/me permissions).
import { api } from "../api.js";
import { esc, loadingHtml, errorHtml, emptyHtml, toast, confirmDialog, busyOnClick } from "../ui.js";
import { can } from "../app.js";
import { icon } from "../icons.js";

const SHORT = { 1: "Lu", 2: "Ma", 3: "Mi", 4: "Jo", 5: "Vi", 6: "Sâ", 7: "Du" };
const DEPT = { tehnic: "Tehnic", "non-tehnic": "Non-Tehnic", ambele: "Ambele" };
const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const fmt = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const ddmm = (date) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
const ranges = (list) => list.map((i) => `${i.start}–${i.end}`).join(", ");
function weekLabel(ws, days) { return `${ddmm(ws)} – ${ddmm(days[6].date)}.${days[6].date.slice(0, 4)}`; }

// Slot starts of the grid, e.g. [600, 660, ...] for 10:00-21:00 / 60 min.
function slotStarts(cfg) {
  const out = [];
  for (let t = toMin(cfg.grid.start); t < toMin(cfg.grid.end); t += cfg.slot_min) out.push(t);
  return out;
}
// A slot is usable when inside the day's opening hours and not covered by a closure.
function slotState(day, t, step) {
  if (!day.open || t < toMin(day.open.start) || t + step > toMin(day.open.end)) return { closed: true };
  const c = day.closures.find((x) => !x.start || (toMin(x.start) < t + step && toMin(x.end) > t));
  return c ? { closed: true, reason: c.reason } : { closed: false };
}

export function mountLaborator(container) {
  const params = new URLSearchParams(location.search);
  const state = { view: params.get("vedere") === "echipa" ? "echipa" : "mine", week: null, offs: [] };
  container.innerHTML = `<div class="container lab">
      <div class="page-header"><h1>Program laborator</h1></div>
      <div class="filters" role="group" aria-label="Vedere">
        <button type="button" class="filter-btn" data-view="mine">Programul meu</button>
        <button type="button" class="filter-btn" data-view="echipa">Echipa</button>
      </div>
      <div id="lab-body"></div>
    </div>`;
  const body = container.querySelector("#lab-body");
  const cleanup = () => { state.offs.forEach((f) => f()); state.offs = []; };
  function show() {
    cleanup();
    container.querySelectorAll("[data-view]").forEach((b) => { const on = b.dataset.view === state.view; b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on)); });
    const url = new URL(location.href);
    url.searchParams.set("vedere", state.view);
    history.replaceState({}, "", url.pathname + url.search);
    (state.view === "mine" ? mountMine : mountTeam)(body, state);
  }
  container.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { state.view = b.dataset.view; show(); }));
  if (!can("lab.view")) { body.innerHTML = emptyHtml("Programul laboratorului îl văd membrii activi."); return; }
  show();
  return cleanup;
}

// ─── Programul meu ───
async function mountMine(body, state) {
  body.innerHTML = loadingHtml();
  let w;
  try { w = await api.get(`/api/lab/me${state.week ? `?week=${state.week}` : ""}`); }
  catch (e) { body.innerHTML = errorHtml(e); body.querySelector("[data-retry]")?.addEventListener("click", () => mountMine(body, state)); return; }
  state.week = w.week_start;
  const cfg = w.config, step = cfg.slot_min, slots = slotStarts(cfg);
  // selection: day index -> Set of slot starts
  const toSet = (list) => new Set(list.flatMap((i) => slots.filter((t) => t >= toMin(i.start) && t + step <= toMin(i.end))));
  let sel = w.days.map((d) => toSet(d.intervals));
  let dirty = false;
  const editable = (i, t) => w.editable && !w.days[i].past && !slotState(w.days[i], t, step).closed;
  const sourceText = { saptamana: "Program setat pentru săptămâna asta", obisnuit: "Programul tău obișnuit (nesetat special)", gol: "Nimic trecut încă" }[w.source];

  body.innerHTML = `
    <div class="card lab-card">
      <div class="lab-weeknav">
        <button type="button" class="cal-arrow" data-week="${w.prev_week}" aria-label="Săptămâna anterioară">&#8592;</button>
        <div class="lab-weeklabel"><strong>${esc(weekLabel(w.week_start, w.days))}</strong><span class="muted small">${esc(sourceText)}</span></div>
        <button type="button" class="cal-arrow" data-week="${w.next_week}" aria-label="Săptămâna următoare">&#8594;</button>
      </div>
      ${w.editable ? `<div class="lab-actions">
        <button type="button" class="btn btn-ghost btn-small" data-act="copy">Copiază săptămâna trecută</button>
        <button type="button" class="btn btn-ghost btn-small" data-act="reset">Ca de obicei</button>
        <button type="button" class="btn btn-ghost btn-small" data-act="clear">Golește</button>
        <button type="button" class="btn btn-ghost btn-small" data-act="default">Salvează ca program obișnuit</button>
      </div>
      <p class="muted small lab-hint">Atinge o oră ca s-o marchezi. Pe telefon: ține apăsat, apoi trage peste ore. Cu mouse-ul: trage.</p>`
        : `<p class="muted small">${w.days[6].past ? "Săptămâna a trecut — doar de citit." : `Poți planifica cel mult ${cfg.weeks_ahead} săptămâni înainte.`}</p>`}
      <div class="lab-grid" role="grid" aria-label="Programul meu">${gridHead(w.days, w.editable)}${slots.map((t) => `
        <div class="lab-time" role="rowheader">${esc(fmt(t))}</div>${w.days.map((d, i) => {
          const st = slotState(d, t, step);
          const ok = editable(i, t);
          return `<button type="button" class="lab-cell${st.closed ? " is-closed" : ""}${st.reason ? " is-blocked" : ""}${d.past ? " is-past" : ""}" data-i="${i}" data-t="${t}"
            ${ok ? "" : "disabled"} aria-pressed="${sel[i].has(t)}" aria-label="${esc(`${d.label} ${fmt(t)}–${fmt(t + step)}`)}${st.reason ? ` — închis: ${esc(st.reason)}` : ""}"${st.reason ? ` title="Închis: ${esc(st.reason)}"` : ""}></button>`;
        }).join("")}`).join("")}
      </div>
      <div class="lab-summary" id="lab-summary" aria-live="polite"></div>
      ${w.days.some((d) => d.closures.length) ? `<ul class="plain-list small lab-closures">${w.days.filter((d) => d.closures.length).map((d) => `<li>${icon("lock")} ${esc(d.label)} ${esc(ddmm(d.date))}: ${d.closures.map((c) => `${c.start ? `${esc(c.start)}–${esc(c.end)} ` : ""}${esc(c.reason)}`).join("; ")}</li>`).join("")}</ul>` : ""}
    </div>
    <div class="sticky-save-bar lab-save hidden" id="lab-save"><span class="muted small">Ai modificări nesalvate</span>
      <button type="button" class="btn btn-ghost btn-small" id="lab-undo">Renunță</button><button type="button" class="btn" id="lab-save-btn">Salvează</button></div>`;

  const grid = body.querySelector(".lab-grid");
  const cell = (i, t) => grid.querySelector(`.lab-cell[data-i="${i}"][data-t="${t}"]`);
  function intervalsOf(set) {
    const out = [];
    for (const t of [...set].sort((a, b) => a - b)) {
      const last = out[out.length - 1];
      if (last && last.end === t) last.end = t + step; else out.push({ start: t, end: t + step });
    }
    return out.map((x) => ({ start: fmt(x.start), end: fmt(x.end) }));
  }
  function summary() {
    const hours = sel.reduce((n, s) => n + s.size, 0) * step / 60;
    const lines = w.days.map((d, i) => sel[i].size ? `<li><strong>${esc(d.label)}</strong> ${esc(ranges(intervalsOf(sel[i])))}</li>` : "").join("");
    body.querySelector("#lab-summary").innerHTML = lines ? `<ul class="plain-list small">${lines}</ul><p class="muted small">Total: ${hours} ${hours === 1 ? "oră" : "ore"}</p>` : `<p class="muted small">Nicio oră marcată în săptămâna asta.</p>`;
  }
  function set(i, t, on) {
    if (!editable(i, t) || sel[i].has(t) === on) return;
    if (on) sel[i].add(t); else sel[i].delete(t);
    cell(i, t).setAttribute("aria-pressed", String(on));
    if (!dirty) { dirty = true; body.querySelector("#lab-save").classList.remove("hidden"); }
    summary();
  }
  summary();

  // Tap / click / keyboard: toggle one slot. A paint gesture swallows the click that follows it.
  let suppressClick = false;
  grid.addEventListener("click", (e) => {
    const c = e.target.closest(".lab-cell");
    if (c && !suppressClick) set(+c.dataset.i, +c.dataset.t, c.getAttribute("aria-pressed") !== "true");
    const h = e.target.closest("[data-day]");
    if (h) { // day header: all open slots of the day on, or all off if already full
      const i = +h.dataset.day;
      const open = slots.filter((t) => editable(i, t));
      const full = open.length && open.every((t) => sel[i].has(t));
      open.forEach((t) => set(i, t, !full));
    }
  });
  let paint = null; // { on } while painting
  const paintAt = (x, y) => { const c = document.elementFromPoint(x, y)?.closest?.(".lab-cell"); if (c && grid.contains(c)) set(+c.dataset.i, +c.dataset.t, paint.on); };
  const startPaint = (c) => { paint = { on: c.getAttribute("aria-pressed") !== "true" }; set(+c.dataset.i, +c.dataset.t, paint.on); };
  const endPaint = () => { if (paint) { paint = null; suppressClick = true; setTimeout(() => { suppressClick = false; }, 350); } };
  // Mouse / pen: drag paints right away.
  grid.addEventListener("pointerdown", (e) => {
    const c = e.target.closest(".lab-cell");
    if (!c || c.disabled || e.pointerType === "touch" || e.button !== 0) return;
    e.preventDefault();
    startPaint(c);
  });
  grid.addEventListener("pointermove", (e) => { if (paint && e.pointerType !== "touch") paintAt(e.clientX, e.clientY); });
  const onUp = () => endPaint();
  document.addEventListener("pointerup", onUp);
  // Touch: a normal swipe scrolls; a long press (350 ms) starts painting, then the finger paints.
  let timer = null, start = null;
  grid.addEventListener("touchstart", (e) => {
    const c = e.target.closest(".lab-cell");
    if (!c || c.disabled || e.touches.length > 1) return;
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    timer = setTimeout(() => { timer = null; startPaint(c); if (navigator.vibrate) navigator.vibrate(15); }, 350);
  }, { passive: true });
  grid.addEventListener("touchmove", (e) => {
    const p = e.touches[0];
    if (paint) { e.preventDefault(); paintAt(p.clientX, p.clientY); return; }
    if (timer && start && Math.hypot(p.clientX - start.x, p.clientY - start.y) > 10) { clearTimeout(timer); timer = null; }
  }, { passive: false });
  grid.addEventListener("touchend", () => { if (timer) { clearTimeout(timer); timer = null; } endPaint(); });
  grid.addEventListener("contextmenu", (e) => { if (e.target.closest(".lab-cell")) e.preventDefault(); });
  state.offs.push(() => document.removeEventListener("pointerup", onUp));

  const reload = (week) => { state.week = week; mountMine(body, state); };
  const leave = async () => !dirty || confirmDialog("Ai modificări nesalvate. Le pierzi?");
  body.querySelectorAll("[data-week]").forEach((b) => b.addEventListener("click", async () => { if (await leave()) reload(b.dataset.week); }));
  body.querySelector("#lab-undo").addEventListener("click", () => reload(w.week_start));
  busyOnClick(body.querySelector("#lab-save-btn"), async () => {
    try {
      const days = Object.fromEntries(w.days.filter((d) => !d.past).map((d) => [d.date, intervalsOf(sel[w.days.indexOf(d)])]));
      const r = await api.put(`/api/lab/me/weeks/${w.week_start}`, { days });
      toast(r.clipped ? "Salvat. Am scos orele în care laboratorul e închis." : "Program salvat", "success");
      dirty = false;
      reload(w.week_start);
    } catch (e) { toast(e.message, "error"); }
  });
  const act = (name, fn) => { const b = body.querySelector(`[data-act="${name}"]`); if (b) busyOnClick(b, fn); };
  act("copy", async () => {
    if (!(await leave())) return;
    try { const r = await api.post(`/api/lab/me/weeks/${w.week_start}/copy-previous`); toast(r.clipped ? "Copiat, fără orele în care laboratorul e închis" : "Am copiat săptămâna trecută", "success"); dirty = false; reload(w.week_start); }
    catch (e) { toast(e.message, "error"); }
  });
  act("reset", async () => {
    if (!(await leave())) return;
    try { await api.del(`/api/lab/me/weeks/${w.week_start}`); toast("Săptămâna urmează programul obișnuit", "success"); dirty = false; reload(w.week_start); }
    catch (e) { toast(e.message, "error"); }
  });
  act("clear", async () => { w.days.forEach((d, i) => slots.forEach((t) => set(i, t, false))); });
  act("default", async () => {
    if (!(await confirmDialog("Folosești săptămâna asta ca program obișnuit? Se aplică tuturor săptămânilor pe care nu le setezi separat."))) return;
    try {
      const days = Object.fromEntries(w.days.map((d, i) => [d.weekday, intervalsOf(sel[i])]));
      await api.put("/api/lab/me/default", { days });
      toast("Program obișnuit salvat", "success");
    } catch (e) { toast(e.message, "error"); }
  });
}

function gridHead(days, editable) {
  return `<div class="lab-corner"></div>${days.map((d, i) => `<${editable && !d.past ? `button type="button" data-day="${i}" aria-label="${esc(`${d.label} ${ddmm(d.date)}: marchează / golește ziua`)}"` : "div"} class="lab-dayhead${d.is_today ? " is-today" : ""}">
      <span>${esc(SHORT[d.weekday])}</span><span class="small">${esc(d.date.slice(8, 10))}</span></${editable && !d.past ? "button" : "div"}>`).join("")}`;
}

// ─── Echipa ───
async function mountTeam(body, state) {
  body.innerHTML = loadingHtml();
  const q = new URLSearchParams();
  if (state.week) q.set("week", state.week);
  if (state.dept) q.set("dept", state.dept);
  if (state.group) q.set("group", state.group);
  let t;
  try { t = await api.get(`/api/lab/team?${q}`); }
  catch (e) { body.innerHTML = errorHtml(e); body.querySelector("[data-retry]")?.addEventListener("click", () => mountTeam(body, state)); return; }
  state.week = t.week_start;
  const cfg = t.config, step = cfg.slot_min, slots = slotStarts(cfg);
  const max = Math.max(1, ...t.days.flatMap((d) => d.slots.map((s) => s.total)));
  const level = (n) => (n ? Math.min(5, Math.ceil((n / max) * 5)) : 0);
  if (state.dayIdx == null) state.dayIdx = Math.max(0, t.days.findIndex((d) => d.is_today));

  body.innerHTML = `
    <div class="card lab-card">
      <div class="lab-weeknav">
        <button type="button" class="cal-arrow" data-week="${t.prev_week}" aria-label="Săptămâna anterioară">&#8592;</button>
        <div class="lab-weeklabel"><strong>${esc(weekLabel(t.week_start, t.days))}</strong>
          <span class="muted small">${t.planned_count} din ${t.members_count} membri activi${t.filter.dept || t.filter.group ? " (filtrat)" : ""} și-au trecut programul</span></div>
        <button type="button" class="cal-arrow" data-week="${t.next_week}" aria-label="Săptămâna următoare">&#8594;</button>
      </div>
      <div class="filters lab-filters" role="group" aria-label="Filtru">
        <button type="button" class="filter-btn${!state.dept && !state.group ? " active" : ""}" data-dept="">Toți</button>
        <button type="button" class="filter-btn${state.dept === "tehnic" ? " active" : ""}" data-dept="tehnic">Tehnic</button>
        <button type="button" class="filter-btn${state.dept === "non-tehnic" ? " active" : ""}" data-dept="non-tehnic">Non-Tehnic</button>
        ${t.groups.length ? `<select class="input input-small lab-group" aria-label="Grup"><option value="">Grup…</option>${t.groups.map((g) => `<option value="${g.id}"${String(state.group) === String(g.id) ? " selected" : ""}>${esc(g.name)}</option>`).join("")}</select>` : ""}
      </div>
      <h2 class="lab-sub">Câți sunt la laborator</h2>
      <div class="lab-grid lab-heat" role="grid" aria-label="Câte persoane pe fiecare oră">${gridHead(t.days, false)}${slots.map((tm, si) => `
        <div class="lab-time" role="rowheader">${esc(fmt(tm))}</div>${t.days.map((d, i) => {
          const s = d.slots[si];
          return s.closed ? `<div class="lab-cell is-closed" aria-label="${esc(`${d.label} ${fmt(tm)}: închis`)}"></div>`
            : `<button type="button" class="lab-cell heat-${level(s.total)}" data-i="${i}" data-si="${si}" aria-label="${esc(`${d.label} ${fmt(tm)}: ${s.total} persoane`)}">${s.total || ""}</button>`;
        }).join("")}`).join("")}
      </div>
      <div id="lab-slot" aria-live="polite"></div>
    </div>
    <div class="card lab-card">
      <h2 class="lab-sub">Cine vine când</h2>
      <div class="filters lab-days" role="group" aria-label="Ziua">${t.days.map((d, i) => `<button type="button" class="filter-btn${i === state.dayIdx ? " active" : ""}" data-dayidx="${i}" aria-pressed="${i === state.dayIdx}">${esc(SHORT[d.weekday])} ${esc(ddmm(d.date))}</button>`).join("")}</div>
      <div id="lab-day"></div>
    </div>
    <div class="card lab-card" id="lab-closures"></div>`;

  const dayEl = body.querySelector("#lab-day");
  function renderDay() {
    const d = t.days[state.dayIdx];
    if (!d.open) { dayEl.innerHTML = `<p class="muted">Laboratorul e închis ${esc(d.label.toLowerCase())}.</p>`; return; }
    const o0 = toMin(d.open.start), o1 = toMin(d.open.end), span = o1 - o0;
    const whole = d.closures.find((c) => !c.start);
    dayEl.innerHTML = `${d.closures.length ? `<p class="small lab-closed-note">${icon("lock")} ${d.closures.map((c) => `${c.start ? `${esc(c.start)}–${esc(c.end)}: ` : ""}${esc(c.reason)}`).join("; ")}</p>` : ""}
      ${whole ? "" : d.people.length ? `<div class="lab-scale small muted"><span>${esc(d.open.start)}</span><span>${esc(d.open.end)}</span></div>
      <div class="list">${d.people.map((p) => `
        <div class="list-item lab-person">
          <div class="lab-person-head"><a href="/membri/${p.id}" data-link><strong>${esc(p.name)}</strong></a>
            <span class="badge lab-dept-${esc(p.department || "ambele")}">${esc(DEPT[p.department] || "Ambele")}</span>
            <span class="muted small">${esc(ranges(p.intervals))}</span></div>
          <div class="lab-bar" aria-hidden="true">${p.intervals.map((iv) => `<span style="left:${((toMin(iv.start) - o0) / span) * 100}%;width:${((toMin(iv.end) - toMin(iv.start)) / span) * 100}%"></span>`).join("")}</div>
        </div>`).join("")}</div>` : `<p class="muted">Nimeni nu și-a trecut programul pentru ${esc(d.label.toLowerCase())}.</p>`}`;
  }
  renderDay();
  const chip = body.querySelector(`[data-dayidx="${state.dayIdx}"]`); // the strip scrolls sideways, not the page
  if (chip) chip.parentElement.scrollLeft = chip.offsetLeft - chip.parentElement.offsetLeft - 40;

  body.querySelectorAll("[data-dayidx]").forEach((b) => b.addEventListener("click", () => {
    state.dayIdx = +b.dataset.dayidx;
    body.querySelectorAll("[data-dayidx]").forEach((x) => { const on = x === b; x.classList.toggle("active", on); x.setAttribute("aria-pressed", String(on)); });
    renderDay();
  }));
  body.querySelector(".lab-heat").addEventListener("click", (e) => {
    const c = e.target.closest("[data-si]");
    if (!c) return;
    const d = t.days[+c.dataset.i], s = d.slots[+c.dataset.si], tm = toMin(s.start);
    const who = d.people.filter((p) => p.intervals.some((iv) => toMin(iv.start) < tm + step && toMin(iv.end) > tm));
    body.querySelector("#lab-slot").innerHTML = `<div class="lab-slot-detail"><strong>${esc(d.label)} ${esc(ddmm(d.date))}, ${esc(s.start)}–${esc(fmt(tm + step))}: ${s.total} ${s.total === 1 ? "persoană" : "persoane"}</strong>
      <span class="muted small">Tehnic ${s.tehnic} · Non-Tehnic ${s.non_tehnic} · Ambele ${s.ambele}</span>
      ${who.length ? `<p class="small">${who.map((p) => esc(p.name)).join(", ")}</p>` : ""}</div>`;
  });
  body.querySelectorAll("[data-week]").forEach((b) => b.addEventListener("click", () => { state.week = b.dataset.week; state.dayIdx = null; mountTeam(body, state); }));
  body.querySelectorAll("[data-dept]").forEach((b) => b.addEventListener("click", () => { state.dept = b.dataset.dept || null; state.group = null; mountTeam(body, state); }));
  body.querySelector(".lab-group")?.addEventListener("change", (e) => { state.group = e.target.value || null; state.dept = null; mountTeam(body, state); });
  renderClosures(body.querySelector("#lab-closures"), t, () => mountTeam(body, state));
}

function renderClosures(el, t, reload) {
  el.innerHTML = `<div class="card-header"><h2>Închideri laborator</h2></div>
    ${t.closures.length ? `<div class="list">${t.closures.map((c) => `
      <div class="list-item"><div class="list-item-main"><span>${icon("lock")} <strong>${esc(ddmm(c.date_from))}${c.date_to !== c.date_from ? ` – ${esc(ddmm(c.date_to))}` : ""}</strong>
        ${c.start ? `${esc(c.start)}–${esc(c.end)}` : "toată ziua"} · ${esc(c.reason)}</span></div>
        ${c.can_delete ? `<div class="list-item-meta"><button type="button" class="btn btn-ghost btn-small" data-del-closure="${c.id}">Șterge</button></div>` : ""}</div>`).join("")}</div>`
      : `<p class="muted small">Nicio închidere în săptămâna asta.</p>`}
    ${t.can_manage_closures ? `<details class="lab-closure-form"><summary class="btn btn-ghost btn-small">+ Închide laboratorul</summary>
      <div class="form">
        <div class="lab-form-row"><label class="field-label">De la<input type="date" class="input" id="cl-from" value="${esc(t.week_start)}"></label>
          <label class="field-label">Până la<input type="date" class="input" id="cl-to"></label></div>
        <div class="lab-form-row"><label class="field-label">Ora (opțional)<input type="time" class="input" id="cl-start" step="${t.config.slot_min * 60}"></label>
          <label class="field-label">până la<input type="time" class="input" id="cl-end" step="${t.config.slot_min * 60}"></label></div>
        <label class="field-label">Motiv<input class="input" id="cl-reason" maxlength="200" placeholder="ex. vacanță, școala închisă"></label>
        <button type="button" class="btn" id="cl-save">Închide</button>
        <p class="muted small">Membrii care și-au planificat ore atunci primesc o notificare în aplicație.</p>
        <div class="form-error" id="cl-error" role="alert"></div>
      </div></details>` : ""}`;
  el.querySelectorAll("[data-del-closure]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmDialog("Ștergi închiderea? Laboratorul redevine disponibil atunci."))) return;
    try { await api.del(`/api/lab/closures/${b.dataset.delClosure}`); toast("Închidere ștearsă", "success"); reload(); } catch (e) { toast(e.message, "error"); }
  }));
  const save = el.querySelector("#cl-save");
  if (save) busyOnClick(save, async () => {
    const v = (id) => el.querySelector(id).value;
    el.querySelector("#cl-error").textContent = "";
    try {
      const r = await api.post("/api/lab/closures", { date_from: v("#cl-from"), date_to: v("#cl-to") || v("#cl-from"), start: v("#cl-start") || null, end: v("#cl-end") || null, reason: v("#cl-reason") });
      toast(r.notified ? `Laborator închis. Am anunțat ${r.notified} ${r.notified === 1 ? "membru" : "membri"}.` : "Laborator închis", "success");
      reload();
    } catch (e) { el.querySelector("#cl-error").textContent = e.message; }
  });
}

// Acasă card „Cine e azi la laborator” (GET /api/home → lab_today).
export function labTodayCardHtml(d) {
  if (!d) return "";
  const whole = d.closures.find((c) => !c.start);
  const closedNote = !d.open ? esc("Laboratorul e închis azi.") : whole ? `${icon("lock")} Închis azi: ${esc(whole.reason)}` : d.closures.map((c) => `${icon("lock")} ${esc(c.start)}–${esc(c.end)}: ${esc(c.reason)}`).join("; ");
  return `<div class="card lab-today">
      <div class="card-header"><h2>Cine e azi la laborator</h2><a href="/calendar?tab=laborator&vedere=echipa" data-link class="small">Toată săptămâna →</a></div>
      ${closedNote ? `<p class="small lab-closed-note">${closedNote}</p>` : ""}
      ${d.open && !whole ? `${d.people.length ? `<p class="small muted">${d.people.length} ${d.people.length === 1 ? "persoană" : "persoane"} azi${d.now_count ? ` · <strong>${d.now_count} acum</strong>` : ""}</p>
        <div class="list">${d.people.slice(0, 12).map((p) => `<div class="list-item"><div class="list-item-main"><strong>${esc(p.name)}</strong></div>
          <div class="list-item-meta muted small">${esc(ranges(p.intervals))}</div></div>`).join("")}</div>
        ${d.people.length > 12 ? `<p class="small muted">și încă ${d.people.length - 12}</p>` : ""}`
        : `<p class="muted">Nimeni nu și-a trecut programul pentru azi.</p>`}` : ""}
      ${d.can_plan ? `<p class="small">${d.mine.length ? `Tu: <strong>${esc(ranges(d.mine))}</strong> · ` : ""}<a href="/calendar?tab=laborator" data-link>${d.mine.length ? "Schimbă programul" : "Trece-ți programul"} →</a></p>` : ""}
    </div>`;
}
