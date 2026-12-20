// Acasă = the personal page (docs/design-pachet-b.md B1, redesigned after the overview of the TMUN platform):
//   1. greeting + a row of number cards (each links to where the thing is done; urgent ones are marked by an icon and
//      a word, not only by colour; urgency is decided by the server),
//   2. „Ce ai de făcut”: ONE checklist with a progress bar over finite steps (profile, documents, Non-Tehnic role, then
//      the open assignments and to-dos),
//   3. announcements + upcoming meetings, compact,
//   4. „Vezi tot”: everything else the old page showed, closed by default.
// Everything comes from ONE call (GET /api/home); a card the user may not see arrives as null and is not drawn, a card
// that failed on the server is named in `errors` and drawn as „nu s-a putut încărca”.
import { api } from "../api.js";
import { esc, fmtDate, fmtDateTime, fmtPct, fmtTime, loadingHtml, errorHtml, linkifyArticles, toast, todayLocal } from "../ui.js";
import { currentUser, can } from "../app.js";
import { openAbsenceModal } from "./prezenta.js";
import { announcementHtml } from "./anunturi.js";
import { behaviorItemHtml, behaviorCountsHtml, tiktokHtml } from "./comportamente.js";
import { isNative } from "../native.js";
import { labTodayCardHtml } from "./laborator.js";
import { budgetHomeCardHtml } from "./buget.js";
import { icon } from "../icons.js";

const ATT_LABELS = { prezent: "Prezent", absent: "Absent", motivat: "Motivat", scutit: "Scutit" };
const ATT_BADGE = { prezent: "badge-ok", absent: "badge-danger", motivat: "", scutit: "" };
const SESSION_TYPES = { sedinta: "Ședință", urgenta: "Urgență", competitie: "Competiție", antrenament: "Antrenament", eveniment: "Eveniment" };
const CHECKLIST_VISIBLE = 6; // open steps shown at once; the rest sit under „Încă N”
const SOON_DAYS = 7; // deadlines this close stay visible outside „Vezi tot”

export async function mountAcasa(container) {
  const user = currentUser();
  container.innerHTML = `<div class="container home"><div id="home-main">${loadingHtml()}</div><div id="install-slot"></div></div>`;
  const main = container.querySelector("#home-main");
  let h;
  try {
    h = await api.get("/api/home");
    main.innerHTML = renderHome(h, user);
  } catch (e) {
    main.innerHTML = `<h1 class="sr-only">Acasă</h1>${errorHtml(e)}`;
    main.querySelector("[data-retry]")?.addEventListener("click", () => mountAcasa(container));
    return;
  }
  wireChecklist(main);
  wireMore(main, user);
  main.querySelector("#cere-motivare-btn")?.addEventListener("click", () => openAbsenceModal(() => mountAcasa(container)));
  main.querySelector("[data-open-attendance]")?.addEventListener("click", (e) => { e.preventDefault(); openMore(main, "#prezenta-mea"); });
  if (location.hash === "#prezenta-mea") openMore(main, "#prezenta-mea");
  renderInstall(container.querySelector("#install-slot"));
}

// Discreet „Instalează aplicația” (docs/design-pwa-ui.md §C): the browser's install prompt where there is one
// (js/pwa.js keeps the beforeinstallprompt event), the Share-menu hint on iPhone/iPad (dismissible), nothing
// once installed. One listener at a time: re-mounting Acasă drops the previous one.
const IOS_HINT_KEY = "crocoai.iosInstallHintDismissed";
let offInstall = null;
function iosHintDismissed() {
  try { return localStorage.getItem(IOS_HINT_KEY) === "1"; } catch (e) { return false; }
}
function renderInstall(slot) {
  if (offInstall) { offInstall(); offInstall = null; }
  const pwa = window.crocoPwa;
  if (!slot || !pwa || pwa.isStandalone() || isNative()) return; // the mobile app is already installed
  const paint = () => {
    if (!slot.isConnected) { if (offInstall) { offInstall(); offInstall = null; } return; }
    if (pwa.canPrompt()) {
      slot.innerHTML = `<div class="card install-card"><p class="muted">Pune CrocoAI pe ecranul principal, ca o aplicație.</p>
        <button class="btn btn-ghost btn-small" id="install-btn">Instalează aplicația</button></div>`;
      slot.querySelector("#install-btn").addEventListener("click", async () => {
        if (await pwa.prompt()) toast("CrocoAI a fost instalată", "success");
      });
    } else if (pwa.isIos() && !iosHintDismissed()) {
      slot.innerHTML = `<div class="card install-card"><p class="muted small">Pe iPhone / iPad: apasă <strong>Share</strong> (pătratul cu săgeată) → <strong>Adaugă pe ecranul principal</strong>, ca să ai CrocoAI ca aplicație.</p>
        <button class="btn-icon" id="install-hint-close" aria-label="Ascunde indicația" title="Ascunde">&times;</button></div>`;
      slot.querySelector("#install-hint-close").addEventListener("click", () => {
        try { localStorage.setItem(IOS_HINT_KEY, "1"); } catch (e) { /* private mode: hide for this visit only */ }
        slot.innerHTML = "";
      });
    } else {
      slot.innerHTML = "";
    }
  };
  paint();
  offInstall = pwa.onChange(paint);
}

function renderHome(h, user) {
  const failed = new Set(h.errors || []);
  const soon = (h.deadlines || []).filter((d) => d.days_left != null && d.days_left <= SOON_DAYS);
  const later = (h.deadlines || []).filter((d) => !soon.includes(d));
  const stats = h.attendance && h.attendance.stats;
  return `<h1 class="home-title">Bun venit, ${esc(user.name.split(" ")[0])}</h1>
    ${renderNumbers(h, failed)}
    ${stats && stats.signals && stats.signals.length ? `<div class="signals">${stats.signals.map((s) => `<div class="signal-banner">${linkifyArticles(s.message)}</div>`).join("")}</div>` : ""}
    ${renderChecklist(h, failed)}
    ${soon.length ? `<section class="card" aria-labelledby="home-soon"><div class="card-header"><h2 id="home-soon">Termene apropiate</h2></div>${deadlineList(soon)}</section>` : ""}
    <div class="home-duo">
      ${renderAnnouncements(h.announcements, h.can_publish, failed.has("announcements"))}
      ${renderMeetings(h.meetings, failed.has("meetings"))}
    </div>
    <details class="home-more" id="home-more">
      <summary><span>Vezi tot</span><span class="muted small">termene, laborator, prezență, comportamente, buget…</span></summary>
      <div class="home-more-body">
        ${later.length ? `<section class="card"><div class="card-header"><h2>Termene</h2></div>${deadlineList(later)}</section>` : ""}
        ${labTodayCardHtml(h.lab_today)}
        ${renderInventory(h.inventory)}
        ${h.budget ? budgetHomeCardHtml(h.budget) : ""}
        ${renderPortfolio(h.portfolio)}
        ${renderMyAttendance(h.attendance, h.cards && h.cards.absence_request)}
        ${renderBehaviors(h.behaviors, user)}
        ${renderDocuments(h.documents)}
        ${can("attendance.view_all") ? `<div id="acasa-echipa"><p class="muted small">Se încarcă echipa…</p></div>` : ""}
      </div>
    </details>`;
}

// ── 1. Number cards ──────────────────────────────────────────────────────────────────────────
const NUMBER_META = {
  teme: { label: "Teme de făcut", failKey: "assignments" },
  todo: { label: "To-do", failKey: "todos" },
  sedinta: { label: "Următoarea ședință", failKey: "meetings" },
  prezenta: { label: "Prezența", failKey: "attendance" },
  documente: { label: "Documente lipsă", failKey: "documents" },
  de_verificat: { label: "De verificat", failKey: "review" },
  cereri_noi: { label: "Cereri noi", failKey: "review" },
  de_cumparat: { label: "De cumpărat", failKey: "inventory" },
};

const COUNT_KEYS = new Set(["teme", "todo", "documente", "de_verificat", "cereri_noi", "de_cumparat"]);

function dueText(days, noun = "termen") {
  if (days == null) return "fără termen";
  if (days < 0) return `${noun} depășit`;
  if (days === 0) return `${noun} azi`;
  if (days === 1) return `${noun} mâine`;
  return `${noun} în ${days} zile`;
}

function numberCard(n, h) {
  const meta = NUMBER_META[n.key];
  let value = String(n.value);
  let sub = "";
  if (n.key === "teme") sub = n.value ? `cel mai apropiat: ${dueText(n.due_in_days)}` : "nimic de predat";
  else if (n.key === "todo") sub = n.value ? `cel mai apropiat: ${dueText(n.due_in_days)}` : "nimic de făcut";
  else if (n.key === "sedinta") {
    value = n.value === 0 ? "Azi" : n.value === 1 ? "Mâine" : `${n.value} zile`;
    sub = `${fmtDate(n.date)}${n.time ? `, ora ${fmtTime(n.time)}` : ""}`;
  } else if (n.key === "prezenta") {
    value = fmtPct(n.value);
    sub = n.signals ? `${n.signals} ${n.signals === 1 ? "semnal" : "semnale"} de atenție` : "în sezonul curent";
  } else if (n.key === "documente") {
    sub = n.value ? (n.rejected ? `${n.rejected} respinse, încarcă din nou` : "de încărcat") : "totul e la zi";
  } else if (n.key === "de_verificat" || n.key === "cereri_noi") {
    const keys = n.key === "de_verificat" ? ["predari", "motivari"] : ["roluri", "inscrieri"];
    const parts = (h.review || []).filter((i) => keys.includes(i.key)).map((i) => `${i.count} ${i.label.replace(/ de verificat$/, "")}`);
    sub = parts.length ? parts.join(" · ") : "nimic în așteptare";
  } else if (n.key === "de_cumparat") {
    const totals = Object.entries(n.totals || {}).map(([c, v]) => `~${Math.round(v)} ${c}`).join(" + ");
    sub = n.value ? (totals || "fără preț estimat") : "nimic de cumpărat";
  }
  const urgent = n.urgent && n.value !== 0;
  const calm = n.value === 0 && COUNT_KEYS.has(n.key); // a zero count is calm; „Azi” / 0% are not counts
  const attrs = n.link === "#prezenta-mea" ? `href="#prezenta-mea" data-open-attendance` : `href="${esc(n.link)}" data-link`;
  return `<li><a class="num-card${urgent ? " is-urgent" : ""}${calm ? " is-calm" : ""}" ${attrs}>
      <span class="num-value">${esc(value)}${urgent ? icon("alert-triangle", { cls: "icon num-flag", label: "Urgent" }) : calm ? icon("check", { cls: "icon num-flag" }) : ""}</span>
      <span class="num-label">${esc(meta.label)}</span>
      <span class="num-sub">${urgent ? `<strong>Urgent</strong> · ` : ""}${esc(sub)}</span>
    </a></li>`;
}

function renderNumbers(h, failed) {
  const shown = (h.numbers || []).map((n) => numberCard(n, h));
  // A source that failed on the server has no number: say so instead of silently dropping the card.
  const have = new Set((h.numbers || []).map((n) => NUMBER_META[n.key].failKey));
  const broken = [...new Set(Object.values(NUMBER_META).map((m) => m.failKey))].filter((k) => failed.has(k) && !have.has(k));
  const failLabel = { assignments: "Teme", todos: "To-do", meetings: "Ședințe", attendance: "Prezență", documents: "Documente", review: "De verificat", inventory: "De cumpărat" };
  const errors = broken.map((k) => `<li><div class="num-card is-error"><span class="num-value">—</span><span class="num-label">${esc(failLabel[k])}</span><span class="num-sub">nu s-a putut încărca</span></div></li>`);
  if (!shown.length && !errors.length) return "";
  return `<ul class="num-row" aria-label="Pe scurt">${shown.join("")}${errors.join("")}</ul>`;
}

// ── 2. „Ce ai de făcut” ──────────────────────────────────────────────────────────────────────
function checklistSteps(h) {
  const steps = []; // { kind, done, html }
  const link = (href, text, meta = "") => `<a class="check-main" href="${esc(href)}" data-link><span>${esc(text)}</span>${meta ? `<span class="muted small">${meta}</span>` : ""}</a>`;
  const su = h.setup || {};
  if (su.profile) {
    const miss = su.profile.missing;
    const ask = su.profile.by_leader || [];
    steps.push({ setup: true, done: !miss.length, html: link("/cont", "Completează-ți profilul", miss.length ? `lipsesc: ${esc(miss.join(", "))}${ask.length ? `. Pentru ${esc(ask.join(" și "))}, cere unui lider linkul de completare.` : ""}` : "") });
  }
  if (su.documents && su.documents.total) {
    const d = su.documents;
    steps.push({ setup: true, done: d.uploaded >= d.total, html: link("/documente", `Încarcă documentele (${d.uploaded} din ${d.total})`) });
  }
  if (su.nontech_role) {
    steps.push({ setup: true, done: su.nontech_role.chosen, html: link((h.nontech_role && h.nontech_role.link) || "/echipa?tab=rolul-meu", "Alege echipa și rolul în Non-Tehnic") });
  }
  (h.assignments || []).forEach((a) => steps.push({ done: false, html: link(`/teme/${a.id}`, a.title,
    `${a.status === "de_refacut" ? `<span class="badge badge-danger">De refăcut</span> ` : ""}${a.due_at ? esc(fmtDateTime(a.due_at)) : "fără termen"}`) }));
  (h.todos || []).forEach((t) => steps.push({ todo: t.id, done: false, html: `<span class="check-main"><span>${esc(t.title)}${t.remind_at && !t.reminded ? ` <span title="Reminder ${esc(fmtDateTime(t.remind_at))}">${icon("bell", { label: "Reminder" })}</span>` : ""}</span>${t.due_date ? `<span class="muted small">${esc(fmtDate(t.due_date))}</span>` : ""}</span>` }));
  return steps;
}

function stepRow(st) {
  if (st.todo) {
    return `<li class="check-item todo-item"><label><input type="checkbox" data-task-id="${st.todo}" aria-label="Marchează task finalizat">${st.html}</label></li>`;
  }
  return `<li class="check-item${st.done ? " is-done" : ""}"><span class="check-dot" aria-hidden="true">${st.done ? icon("check") : ""}</span>${st.done ? `<span class="sr-only">Făcut: </span>` : ""}${st.html}</li>`;
}

function renderChecklist(h, failed) {
  const steps = checklistSteps(h);
  const broken = ["assignments", "todos"].filter((k) => failed.has(k));
  const warn = broken.length ? `<p class="muted small" role="status">Nu s-au putut încărca: ${broken.map((k) => (k === "assignments" ? "temele" : "to-do-urile")).join(" și ")}. <a href="/teme" data-link>Deschide Temele</a>.</p>` : "";
  const open = steps.filter((s) => !s.done);
  const doneSetup = steps.filter((s) => s.done);
  const shown = open.slice(0, CHECKLIST_VISIBLE);
  const rest = open.slice(CHECKLIST_VISIBLE);
  return `<section class="card home-check" aria-labelledby="home-check-h" data-total="${steps.length}" data-done="${doneSetup.length}">
      <div class="card-header"><h2 id="home-check-h">Ce ai de făcut</h2>${steps.length ? `<span class="check-count small" aria-live="polite"></span>` : ""}</div>
      ${steps.length ? `<progress class="check-bar" max="${steps.length}" value="${doneSetup.length}" aria-label="Progres"></progress>` : ""}
      ${warn}
      <p class="check-allset" hidden>${icon("check-circle")} Totul e făcut. Bravo!</p>
      ${!steps.length && !warn ? `<p class="muted">Nimic de făcut acum.</p>` : ""}
      <ul class="check-list">${shown.map(stepRow).join("")}</ul>
      ${rest.length ? `<details class="more-list"><summary>Încă ${rest.length}</summary><ul class="check-list">${rest.map(stepRow).join("")}</ul></details>` : ""}
      ${doneSetup.length ? `<details class="more-list check-done"><summary>Făcute (${doneSetup.length})</summary><ul class="check-list">${doneSetup.map(stepRow).join("")}</ul></details>` : ""}
    </section>`;
}

// Progress bar + „totul e făcut” follow the ticks; the total stays fixed so ticking only moves the bar forward.
function updateChecklist(root) {
  const sec = root.querySelector(".home-check");
  if (!sec) return;
  const total = Number(sec.dataset.total);
  const done = Number(sec.dataset.done) + sec.querySelectorAll("[data-task-id]:checked").length;
  const bar = sec.querySelector(".check-bar");
  if (bar) bar.value = done;
  const count = sec.querySelector(".check-count");
  if (count) count.textContent = `${done} din ${total}`;
  const all = total > 0 && done >= total;
  sec.querySelector(".check-allset").hidden = !all;
  sec.classList.toggle("is-complete", all);
}

function wireChecklist(root) {
  updateChecklist(root);
  root.querySelectorAll("[data-task-id]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      cb.disabled = true;
      try {
        await api.patch(`/api/tasks/${cb.dataset.taskId}`, { status: cb.checked ? "done" : "pending" });
        cb.closest(".check-item").classList.toggle("is-done", cb.checked);
        updateChecklist(root);
        toast(cb.checked ? "Task bifat" : "Task redeschis", "success");
      } catch (e) {
        cb.checked = !cb.checked;
        toast(e.message, "error");
      } finally { cb.disabled = false; }
    });
  });
}

// ── 3. Announcements + meetings ──────────────────────────────────────────────────────────────
function renderAnnouncements(list, canPublish, failed) {
  if (!list && !failed) return "";
  return `<section class="card" aria-labelledby="home-ann">
      <div class="card-header"><h2 id="home-ann">Anunțuri</h2><a href="/anunturi" data-link class="small">${canPublish ? "Publică / vezi toate →" : "Vezi toate →"}</a></div>
      ${failed ? `<p class="muted" role="status">Anunțurile nu s-au putut încărca.</p>`
        : list.length ? list.slice(0, 2).map((a) => announcementHtml(a)).join("") : `<p class="muted">Niciun anunț.</p>`}
    </section>`;
}

function meetingRow(m) {
  return `<li class="meeting-row">
      <strong>${esc(m.title)}</strong>${m.type === "urgenta" ? ` <span class="badge badge-danger">Urgență</span>` : ""}
      <div class="muted small">${esc(fmtDate(m.date))}${m.time ? `, ora ${esc(fmtTime(m.time))}` : ""}${m.duration_min ? ` · ${esc(m.duration_min)} min` : ""}
        · ${m.mode === "online" && m.meet_link ? `<a href="${esc(m.meet_link)}" target="_blank" rel="noopener">Link Meet</a>` : esc(m.location || "loc nespecificat")}
        · ${esc(m.audience ? m.audience.label || "Toată echipa" : "Toată echipa")}</div>
      ${m.agenda && m.agenda.length ? `<details class="meeting-agenda"><summary class="small">Ordinea de zi</summary><ol class="small meeting-mine-agenda">${m.agenda.map((a) => `<li>${esc(a)}</li>`).join("")}</ol></details>` : ""}
    </li>`;
}

function renderMeetings(items, failed) {
  if (failed) return `<section class="card"><div class="card-header"><h2>Ședințe</h2></div><p class="muted" role="status">Ședințele nu s-au putut încărca.</p></section>`;
  if (!items) return "";
  const today = todayLocal();
  const scanToday = items.some((m) => m.date === today && m.mode !== "online");
  return `<section class="card" aria-labelledby="home-meet"><div class="card-header"><h2 id="home-meet">Ședințe viitoare</h2>${scanToday ? `<a class="btn btn-small" href="/scaneaza" data-link>Scanează prezența</a>` : ""}</div>
    ${items.length ? `<ul class="meeting-list">${items.slice(0, 3).map(meetingRow).join("")}</ul>
      ${items.length > 3 ? `<details class="more-list"><summary>Încă ${items.length - 3}</summary><ul class="meeting-list">${items.slice(3).map(meetingRow).join("")}</ul></details>` : ""}`
      : `<p class="muted">Nicio ședință programată.</p>`}</section>`;
}

// ── 4. „Vezi tot” ────────────────────────────────────────────────────────────────────────────
function openMore(root, targetSel) {
  const more = root.querySelector("#home-more");
  if (!more) return;
  more.open = true;
  loadTeamOnce(more);
  root.querySelector(targetSel)?.scrollIntoView();
}

// The team overview is only fetched when „Vezi tot” is opened (3 calls less on every visit).
let teamUser = null;
function wireMore(root, user) {
  teamUser = user;
  const more = root.querySelector("#home-more");
  more?.addEventListener("toggle", () => { if (more.open) loadTeamOnce(more); });
}
function loadTeamOnce(more) {
  const el = more.querySelector("#acasa-echipa");
  if (!el || el.dataset.loaded) return;
  el.dataset.loaded = "1";
  loadTeam(el, teamUser);
}

function deadlineList(list) {
  return `<div class="deadline-list">${list.map((d) => `
        <div class="deadline ${d.days_left === 0 ? "deadline-today" : ""}">
          <div class="deadline-main"><strong>${esc(d.title)}</strong>
            <span class="muted small">${d.date ? esc(fmtDate(d.date)) : esc(d.date_text || "")}</span></div>
          <span class="deadline-count ${d.date ? "" : "deadline-unknown"}">${d.days_left != null && d.days_left > 1 ? `Mai sunt <b>${esc(d.days_left)}</b> zile` : esc(d.countdown)}</span>
        </div>`).join("")}</div>`;
}

// „De cumpărat” for the robot (docs/design-inventar.md §6): count + cost estimate + the most expensive lines.
function renderInventory(inv) {
  if (!inv) return "";
  const nf = new Intl.NumberFormat("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const totals = Object.entries(inv.totals || {}).map(([c, v]) => `${nf.format(v)} ${c}`).join(" + ");
  return `<div class="card">
      <div class="card-header"><h2>De cumpărat · robot ${esc(inv.robot)}</h2><a href="${esc(inv.link)}" data-link class="small">Lista →</a></div>
      ${inv.count ? `<p><strong>${esc(inv.count)}</strong> ${inv.count === 1 ? "poziție" : "poziții"}${totals ? ` · <strong>~${esc(totals)}</strong>` : ""}${inv.unpriced ? ` <span class="muted small">(+${esc(inv.unpriced)} fără preț)</span>` : ""}</p>
        <div class="list">${inv.top.map((t) => `<a class="list-item" href="${esc(inv.link)}" data-link>
          <div class="list-item-main"><span>${t.packs != null ? `${esc(t.packs)} ${esc(t.unit || "")} · ` : ""}${esc(t.name)}</span></div>
          <div class="list-item-meta muted small">${t.cost != null ? `${esc(nf.format(t.cost))} ${esc(t.currency)}` : ""}</div></a>`).join("")}</div>`
        : `<p class="muted">Nimic de cumpărat acum.</p>`}
      ${inv.to_verify ? `<p class="small"><span class="badge badge-warn">${esc(inv.to_verify)} de verificat</span> înainte de comandă.</p>` : ""}
    </div>`;
}

// Portofoliu: the member's own pages that are not done yet (docs/design-portofoliu.md §5).
function renderPortfolio(list) {
  if (!list || !list.length) return "";
  return `<div class="card">
      <div class="card-header"><h2>Paginile mele din portofoliu</h2><a href="/portofoliu" data-link class="small">Portofoliu →</a></div>
      <div class="list">${list.slice(0, 6).map((p) => `
        <a class="list-item" href="/portofoliu" data-link>
          <div class="list-item-main"><strong>${p.number ? `${esc(p.number)}. ` : ""}${esc(p.title)}</strong></div>
          <div class="list-item-meta"><span class="badge">${esc(p.status_label)}</span>
            <span class="muted small">${p.due_date ? esc(fmtDate(p.due_date)) : "fără termen"}</span></div>
        </a>`).join("")}</div>
    </div>`;
}

// „Prezența mea”: own attendance + absence requests (the percentage is already in the greeting stats).
function renderMyAttendance(att, canRequest) {
  if (!att) return "";
  const { stats, pending_absences: absences } = att;
  const recent = (stats && stats.recent) || [];
  return `<div class="card" id="prezenta-mea">
      <div class="card-header"><h2>Prezența mea</h2>${canRequest ? `<button class="btn btn-small" id="cere-motivare-btn">Cere motivare</button>` : ""}</div>
      ${stats ? `<div class="stats">
        <div class="stat"><span class="stat-value">${stats.present}</span><span class="stat-label">Prezent</span></div>
        <div class="stat"><span class="stat-value">${stats.absent}</span><span class="stat-label">Absent</span></div>
        <div class="stat"><span class="stat-value">${stats.motivat}</span><span class="stat-label">Motivat</span></div>
      </div>` : ""}
      ${recent.length ? `<h3>Ultimele sesiuni</h3><div class="list">${recent.map((r) => `
        <div class="list-item"><div class="list-item-main"><strong>${fmtDate(r.date)}</strong>
          <span class="muted small">${esc(r.title || SESSION_TYPES[r.type] || r.type)}</span></div>
          <div class="list-item-meta"><span class="badge ${ATT_BADGE[r.status] || ""}">${esc(ATT_LABELS[r.status] || r.status)}</span></div></div>`).join("")}</div>`
        : `<p class="muted">Nicio sesiune marcată încă în acest sezon.</p>`}
      ${(absences || []).length ? `<h3>Cereri de motivare în așteptare</h3>
      <ul class="plain-list">
        ${absences.map((a) => `<li>${fmtDate(a.date)}${a.tardiva ? ' <span class="badge badge-warn">Târzie</span>' : ""}${a.ulterioara ? ' <span class="badge badge-warn">Motivare ulterioară</span>' : ""} — ${esc(a.reason || "")}</li>`).join("")}
      </ul>` : ""}
    </div>`;
}

function renderBehaviors(b, user) {
  if (!b || !b.items.length) return "";
  return `<div class="card">
      <div class="card-header"><h2>Comportamentele mele</h2><a href="/membri/${user.id}?tab=comportamente" data-link class="small">Toate →</a></div>
      ${behaviorCountsHtml(b.counts)}
      ${tiktokHtml(b.tiktok, { own: true })}
      <div class="list">${b.items.map((i) => behaviorItemHtml(i)).join("")}</div>
    </div>`;
}

function renderDocuments(list) {
  if (!list || !list.length) return "";
  return `<div class="card card-warning">
      <div class="card-header"><h2>Documente lipsă</h2><a href="/documente" data-link class="btn btn-small">Completează</a></div>
      <div class="doc-chips">${list.map((d) => `<span class="doc-chip">${esc(d.title)} ${d.status === "respins" ? '<span class="badge badge-danger">Respins</span>' : ""}</span>`).join("")}</div>
    </div>`;
}

// Long team lists show the first SHOWN rows; the rest open on demand so Acasă stays short on a phone.
const SHOWN = 5;
const more = (rows, what, render) => rows.length > SHOWN
  ? `<details class="more-list"><summary>Vezi toți (${rows.length} ${what})</summary>${render(rows.slice(SHOWN))}</details>` : "";
const signalRow = (s) => `
        <div class="list-item">
          <div class="list-item-main"><a href="/membri/${s.member_id}" data-link><strong>${esc(s.member_name)}</strong></a></div>
          <div class="list-item-meta">${s.signals.map((sig) => `<span class="badge badge-warn" title="${esc(sig.article || "")}">${esc(sig.message.split(" — ")[0] || sig.message)}</span>`).join(" ")}</div>
        </div>`;
const overdueRow = (o) => `<li><a href="/membri/${o.member_id}" data-link>${esc(o.member_name)}</a></li>`;

// Team overview (oversight): members with attendance signals + overdue onboarding. Pending decisions are in
// „De verificat” above (no duplicates).
async function loadTeam(teamEl, user) {
  if (!teamEl) return;
  const isManager = can("onboarding.manage");
  const isLeader = can("members.manage");
  const [statsAll, onboardingOverdue, missingData] = await Promise.allSettled([
    api.get("/api/attendance/stats"),
    isManager ? api.get("/api/onboarding/signals/overdue") : Promise.resolve([]),
    isLeader ? api.get("/api/members/missing-data") : Promise.resolve([]),
  ]);
  const all = statsAll.status === "fulfilled" ? statsAll.value : [];
  const overdue = onboardingOverdue.status === "fulfilled" ? onboardingOverdue.value : [];
  const missing = missingData.status === "fulfilled" ? missingData.value : [];
  const withSignals = all.filter((s) => s.signals && s.signals.length);
  teamEl.innerHTML = `
    <div class="card">
      <h2>Echipa</h2>
      <div class="stats">
        <div class="stat"><span class="stat-value">${all.length}</span><span class="stat-label">Membri activi</span></div>
        <div class="stat"><span class="stat-value">${withSignals.length}</span><span class="stat-label">Cu semnale</span></div>
        <div class="stat"><span class="stat-value">${overdue.length}</span><span class="stat-label">Integrare depășită</span></div>
      </div>
      ${withSignals.length ? `<div class="list">${withSignals.slice(0, SHOWN).map(signalRow).join("")}</div>
        ${more(withSignals, "membri cu semnale", (rest) => `<div class="list">${rest.map(signalRow).join("")}</div>`)}` : ""}
      ${isLeader && missing.length ? `<p class="small"><a href="/echipa?tab=cereri" data-link>${esc(missing.length)} ${missing.length === 1 ? "membru are" : "membri au"} date de profil incomplete →</a></p>` : ""}
      ${overdue.length ? `<h3>Integrare depășită (Art. 43.3)</h3>
        <p class="muted small">Peste 30 de zile de la intrare, checklist incomplet.</p>
        <ul class="plain-list">${overdue.slice(0, SHOWN).map(overdueRow).join("")}</ul>
        ${more(overdue, "membri", (rest) => `<ul class="plain-list">${rest.map(overdueRow).join("")}</ul>`)}` : ""}
    </div>`;
}
