// Calendar (docs/design-calendar-caiet-admin.md): the next 30 days as a list grouped by day (default on a phone) or the month
// grid (Listă / Lună, remembered on the device). Both come from GET /api/calendar/agenda - events, meetings and the due
// dates the viewer already sees (own tasks and assignments, team deadlines). A day or an event opens a pop-up.
import { api } from "../api.js";
import { esc, loadingHtml, errorHtml, emptyHtml, toast, openModal, confirmDialog, busyOnClick, dateLocal, competitionLevelField, wireCompetitionLevel, COMPETITION_LEVELS } from "../ui.js";
import { currentUser, can } from "../app.js";
import { icon } from "../icons.js";
import { agendaItems, groupByDay, dayLabel, startView, itemsByDay, isCompetition, VIEWS } from "../calendar-model.js";

const TYPE_LABELS = { sedinta: "Ședință", urgenta: "Urgență", competitie: "Competiție", antrenament: "Antrenament", eveniment: "Eveniment" };
const KIND_LABELS = { deadline: "Termen echipă", assignment: "Temă", task: "Task" };
const DAY_NAMES = ["Lu", "Ma", "Mi", "Jo", "Vi", "Sâ", "Du"];
const VIEW_KEY = "crocoai.calendar.view";

const stored = { get: () => { try { return localStorage.getItem(VIEW_KEY); } catch (e) { return null; } }, set: (v) => { try { localStorage.setItem(VIEW_KEY, v); } catch (e) { /* private mode: the choice just is not kept */ } } };

const kindLabel = (it) => (it.kind === "event" ? TYPE_LABELS[it.type] || it.type : KIND_LABELS[it.kind]);
const levelLabel = (level) => COMPETITION_LEVELS[level] || "";
const subLine = (it) => [kindLabel(it), it.location, it.kind !== "event" ? it.note : ""].filter(Boolean).map(esc).join(" · ");

export async function mountCalendar(container) {
  const user = currentUser();
  const canManage = can("events.manage") || can("events.manage_urgenta"); // a mentor: emergency meetings only
  let view = startView(stored.get(), window.innerWidth);
  const cursor = new Date();
  cursor.setDate(1);
  let seq = 0;

  container.innerHTML = `
    <div class="container cal-page">
      <div class="page-header"><h1>Calendar</h1>
        <div class="page-header-actions">
          <div class="cal-switch" role="group" aria-label="Mod afișare">
            ${VIEWS.map((v) => `<button type="button" class="cal-switch-btn" data-view="${v}">${v === "lista" ? "Listă" : "Lună"}</button>`).join("")}
          </div>
          ${canManage ? `<button class="btn" id="new-event-btn">+ Eveniment nou</button>` : ""}
        </div>
      </div>
      <div id="cal-view"></div>
    </div>`;
  const $ = (sel) => container.querySelector(sel);
  const viewEl = $("#cal-view");

  container.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
    if (view === b.dataset.view) return;
    view = b.dataset.view;
    stored.set(view);
    render();
  }));
  if (canManage) $("#new-event-btn").addEventListener("click", () => openEventModal(null, user, () => render()));

  async function render() {
    container.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
    const my = ++seq;
    viewEl.innerHTML = loadingHtml();
    try {
      if (view === "lista") {
        const items = agendaItems(await api.get("/api/calendar/agenda"));
        if (my === seq) renderList(items);
      } else {
        const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
        const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
        const items = agendaItems(await api.get(`/api/calendar/agenda?from=${dateLocal(first)}&to=${dateLocal(last)}`));
        if (my === seq) renderMonth(first, last, items);
      }
    } catch (e) {
      if (my !== seq) return;
      viewEl.innerHTML = errorHtml(e);
      viewEl.querySelector("[data-retry]")?.addEventListener("click", render);
    }
  }

  // ─── Listă: următoarele 30 de zile ───
  function renderList(items) {
    const today = dateLocal(new Date());
    const days = groupByDay(items);
    viewEl.innerHTML = `<p class="muted small cal-range">Următoarele 30 de zile</p>` + (days.length ? days.map((g) => {
      const l = dayLabel(g.day, today);
      return `<section class="cal-day${g.day === today ? " cal-day-today" : ""}" aria-label="${esc(`${l.lead}, ${l.date}`)}">
        <button type="button" class="cal-day-head" data-day="${g.day}"><span class="cal-day-lead">${esc(l.lead)}</span><span class="muted">${l.lead.toLowerCase() === l.weekday ? "" : `${esc(l.weekday)}, `}${esc(l.date)}</span></button>
        <ul class="cal-rows">${g.items.map(rowHtml).join("")}</ul></section>`;
    }).join("") : emptyHtml("Nimic planificat în următoarele 30 de zile."));
    wireOpeners(items);
  }

  function rowHtml(it) {
    const comp = isCompetition(it);
    const inner = `<span class="cal-row-time">${it.time ? esc(it.time) : icon(it.kind === "task" ? "clipboard" : "flag")}${it.time ? "" : `<span class="sr-only">toată ziua</span>`}</span>
      <span class="cal-row-body"><strong>${comp ? `${icon("trophy")} ` : ""}${esc(it.title)}</strong><span class="muted small">${subLine(it)}</span></span>
      ${comp && it.level ? `<span class="badge cal-row-badge">${esc(levelLabel(it.level))}</span>` : ""}`;
    const cls = `cal-row cal-row-${it.kind}${comp ? " cal-row-comp" : ""}`;
    if (it.kind === "event") return `<li><button type="button" class="${cls}" data-open="${esc(it.key)}">${inner}</button></li>`;
    if (it.href) return `<li><a class="${cls}" href="${esc(it.href)}" data-link>${inner}</a></li>`;
    return `<li><div class="${cls}">${inner}</div></li>`;
  }

  // ─── Lună ───
  function renderMonth(first, last, items) {
    const byDay = itemsByDay(items);
    const startWeekday = (first.getDay() + 6) % 7; // Monday = 0
    const cells = [];
    for (let i = 0; i < startWeekday; i++) cells.push(null);
    for (let d = 1; d <= last.getDate(); d++) cells.push(new Date(first.getFullYear(), first.getMonth(), d));
    const todayStr = dateLocal(new Date());
    viewEl.innerHTML = `<div class="card">
        <div class="cal-nav">
          <button type="button" class="cal-arrow" id="cal-prev" aria-label="Luna anterioară">&#8592;</button>
          <span class="cal-month-label" aria-live="polite">${esc(cursor.toLocaleDateString("ro-RO", { month: "long", year: "numeric" }))}</span>
          <button type="button" class="cal-arrow" id="cal-next" aria-label="Luna următoare">&#8594;</button>
        </div>
        <div class="cal-header">${DAY_NAMES.map((d) => `<div class="cal-day-name">${d}</div>`).join("")}</div>
        <div class="cal-body">${cells.map((d) => {
          if (!d) return `<div class="cal-cell empty"></div>`;
          const key = dateLocal(d);
          const list = byDay[key] || [];
          const comp = list.some(isCompetition);
          return `<div class="cal-cell${key === todayStr ? " today" : ""}${comp ? " comp" : ""}" data-day="${key}" role="button" tabindex="0" aria-label="${esc(d.toLocaleDateString("ro-RO", { day: "numeric", month: "long" }))}${comp ? ", zi de competiție" : ""}${list.length ? `, ${list.length} ${list.length === 1 ? "element" : "elemente"}` : ""}">
            <span class="cal-cell-num">${d.getDate()}${comp ? ` <span class="cal-cell-trophy">${icon("trophy")}</span>` : ""}</span>
            ${list.slice(0, 2).map((it) => `<div class="cal-event-dot${isCompetition(it) ? " cal-dot-comp" : it.kind === "event" ? "" : " cal-dot-other"}">${esc(it.title)}</div>`).join("")}
            ${list.length > 2 ? `<div class="cal-event-more">+${list.length - 2}</div>` : ""}
          </div>`;
        }).join("")}</div></div>`;
    $("#cal-prev").addEventListener("click", () => { cursor.setMonth(cursor.getMonth() - 1); render(); });
    $("#cal-next").addEventListener("click", () => { cursor.setMonth(cursor.getMonth() + 1); render(); });
    wireOpeners(items);
  }

  // A day (list heading, grid cell) or an event (list row) opens a pop-up.
  function wireOpeners(items) {
    const byKey = new Map(items.map((it) => [it.key, it]));
    const days = itemsByDay(items);
    viewEl.querySelectorAll("[data-day]").forEach((el) => {
      const open = () => openDay(el.dataset.day, days[el.dataset.day] || []);
      el.addEventListener("click", open);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
    viewEl.querySelectorAll("[data-open]").forEach((el) => el.addEventListener("click", () => openOne(byKey.get(el.dataset.open))));
  }

  // ─── Pop-ups ───
  function itemDetailHtml(it, i) {
    if (it.kind !== "event") {
      const body = `<strong>${esc(it.title)}</strong><span class="muted small">${subLine(it)}${it.time ? ` · ${esc(it.time)}` : ""}</span>`;
      return `<div class="list-item"><div class="list-item-main">${body}</div>${it.href ? `<div class="list-item-meta"><a class="btn btn-small btn-ghost" href="${esc(it.href)}" data-link>Deschide</a></div>` : ""}</div>`;
    }
    const ev = it.event;
    const label = ev.recurrence ? "seria" : "";
    return `<div class="list-item cal-detail${isCompetition(it) ? " cal-detail-comp" : ""}" data-ev="${i}">
      <div class="list-item-main">
        <strong>${isCompetition(it) ? `${icon("trophy")} ` : ""}${esc(ev.title)}</strong>
        <span class="muted small">${esc(it.time)} · ${esc(TYPE_LABELS[ev.type] || ev.type)}${ev.location ? " · " + esc(ev.location) : ""}</span>
        ${isCompetition(it) && it.level ? `<div class="small"><span class="badge">${esc(levelLabel(it.level))}</span></div>` : ""}
        ${ev.recurrence ? `<div class="muted small">Se repetă săptămânal</div>` : ""}
        ${ev.meeting_id && !ev.recurrence ? `<div class="muted small">Ședință — se modifică sau se anulează din Ședințe.</div>` : ""}
      </div>
      <div class="list-item-meta">
        ${ev.meeting_id && user.meetings_section ? `<a class="btn btn-small btn-ghost" href="/sedinte" data-link>Ședințe</a>` : ""}
        ${(ev.type === "sedinta" || ev.type === "urgenta") && user.meetings_section ? `<a class="btn btn-small btn-ghost" href="/sedinte?tab=prezenta" data-link>Prezență</a>` : ""}
        ${editable(ev) ? `<button type="button" class="btn-icon" data-edit-ev title="Editează ${label}" aria-label="Editează ${label} ${esc(ev.title)}">${icon("pencil")}</button><button type="button" class="btn-icon" data-del-ev title="Șterge ${label}" aria-label="Șterge ${label} ${esc(ev.title)}">&times;</button>` : ""}
      </div>
    </div>`;
  }

  function showModal(title, items) {
    const modal = openModal(`<h3>${esc(title)}</h3>${items.length ? `<div class="list cal-modal-list">${items.map(itemDetailHtml).join("")}</div>` : `<p class="muted">Nimic planificat în această zi.</p>`}`);
    modal.el.addEventListener("click", (e) => { if (e.target.closest("a[data-link]")) modal.close(); });
    modal.el.querySelectorAll("[data-edit-ev]").forEach((btn) => btn.addEventListener("click", () => {
      const ev = items[Number(btn.closest("[data-ev]").dataset.ev)].event;
      // An occurrence of a series edits the whole series: start from the series' first date, not this one.
      openEventModal(ev.series_start_time ? { ...ev, start_time: ev.series_start_time } : ev, user, () => { modal.close(); render(); });
    }));
    modal.el.querySelectorAll("[data-del-ev]").forEach((btn) => btn.addEventListener("click", async () => {
      const ev = items[Number(btn.closest("[data-ev]").dataset.ev)].event;
      if (!(await confirmDialog(ev.recurrence ? "Ștergi toată seria (toate aparițiile)?" : "Ștergi acest eveniment?", { danger: true }))) return;
      try { await api.del(`/api/events/${ev.id}`); toast("Eveniment șters", "success"); modal.close(); render(); }
      catch (e) { toast(e.message, "error"); }
    }));
  }
  function openDay(day, items) {
    const l = dayLabel(day, dateLocal(new Date()));
    const head = l.lead.toLowerCase() === l.weekday ? l.lead : `${l.lead}, ${l.weekday}`;
    showModal(`${head}, ${l.date}`, items);
  }
  function openOne(it) { if (it) showModal(it.title, [it]); }

  await render();
}

// Meeting events belong to Ședințe (the server refuses Calendar edits too, design-pachet-b.md B3).
function editable(ev, user, canManage) {
  if (ev.meeting_id && !ev.recurrence) return false;
  return can("events.manage") || (can("events.manage_urgenta") && ev.type === "urgenta");
}

// Stored instant (ISO) -> "YYYY-MM-DDTHH:MM" in the browser's local time, for <input type="datetime-local">.
function toLocalInput(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function openEventModal(ev, user, onSaved) {
  const urgentOnly = !can("events.manage"); // reached only with events.manage_urgenta (an active mentor)
  const canUrgent = can("events.manage_urgenta");
  const typeOptions = urgentOnly ? ["urgenta"] : Object.keys(TYPE_LABELS).filter((t) => t !== "urgenta" || canUrgent || (ev && ev.type === "urgenta"));
  const modal = openModal(`
    <h3>${ev ? "Editează eveniment" : "Eveniment nou"}</h3>
    <div class="form">
      <input class="input" id="ev-title" aria-label="Titlu" placeholder="Titlu" value="${ev ? esc(ev.title) : ""}">
      <label class="field-label">Tip<select class="input" id="ev-type">${typeOptions.map((t) => `<option value="${t}" ${ev && ev.type === t ? "selected" : ""}>${TYPE_LABELS[t]}</option>`).join("")}</select></label>
      ${competitionLevelField("ev-level", ev && ev.competition_level)}
      <label class="field-label">Data și ora<input class="input" type="datetime-local" id="ev-start" value="${ev ? esc(toLocalInput(ev.start_time)) : ""}"></label>
      <input class="input" id="ev-location" aria-label="Locație" placeholder="Locație" value="${ev && ev.location ? esc(ev.location) : ""}">
      ${!ev ? `<label class="checkbox-row"><input type="checkbox" id="ev-recurring"> Recurență săptămânală</label>
      <label class="field-label">Până la<input class="input" type="date" id="ev-recur-until" disabled></label>` : ""}
      <button class="btn" id="ev-save">${ev ? "Salvează" : "Creează"}</button>
      <div class="form-error" id="ev-error"></div>
    </div>`);

  wireCompetitionLevel(modal.el, "#ev-type", "ev-level");
  const recurCb = modal.el.querySelector("#ev-recurring");
  if (recurCb) recurCb.addEventListener("change", () => { modal.el.querySelector("#ev-recur-until").disabled = !recurCb.checked; });

  busyOnClick(modal.el.querySelector("#ev-save"), async () => {
    const errEl = modal.el.querySelector("#ev-error");
    const title = modal.el.querySelector("#ev-title").value.trim();
    const start = modal.el.querySelector("#ev-start").value;
    if (!title || !start) { errEl.textContent = "Titlul și data sunt obligatorii."; return; }
    const body = {
      title,
      type: modal.el.querySelector("#ev-type").value,
      start_time: new Date(start).toISOString(), // datetime-local is the browser's local time -> send an instant
      location: modal.el.querySelector("#ev-location").value.trim() || undefined,
    };
    if (body.type === "competitie") body.competition_level = modal.el.querySelector("#ev-level").value;
    if (recurCb && recurCb.checked) {
      body.recurrence = "weekly";
      body.recurrence_until = modal.el.querySelector("#ev-recur-until").value || undefined;
    }
    try {
      if (ev) await api.put(`/api/events/${ev.id}`, body);
      else await api.post("/api/events", body);
      toast("Eveniment salvat", "success");
      modal.close();
      onSaved();
    } catch (e) { errEl.textContent = e.message + (e.article ? ` (${e.article})` : ""); }
  });
}
