// Comportamente (pozitive / negative, ca la catalogul școlii + cele de robotică): the team page (Echipă →
// Comportamente) and the tab in a member's profile. The catalog and every right come from the server.
import { api } from "../api.js";
import { esc, fmtDate, loadingHtml, errorHtml, emptyHtml, toast, openModal, confirmDialog, busyOnClick } from "../ui.js";
import { ROLE_NAMES, currentUser } from "../app.js";
import { DEPT_LABELS } from "./membri-labels.js";
import { icon } from "../icons.js";

export function behaviorCountsHtml(c) {
  return `<div class="bh-counts"><span class="badge badge-ok">Pozitive: ${c.pozitiv}</span> <span class="badge ${c.negativ ? "badge-danger" : "bh-zero"}">Negative: ${c.negativ}</span></div>`;
}

// Art. 29.4: a TikTok for the team every `every` negative behaviours.
export function tiktokHtml(t, { own = false } = {}) {
  const next = `La ${t.every} comportamente negative se face un TikTok pentru echipă (Art. 29.4). Până la următorul: ${t.left}.`;
  return `${t.pending ? `<p class="bh-tiktok"><strong>${icon("clapperboard")} ${t.pending === 1 ? "Un TikTok de făcut" : `${t.pending} TikTok-uri de făcut`}</strong>${own ? ` <a href="/taskuri" data-link>Vezi la Taskuri</a>` : ""}</p>` : ""}
    <p class="muted small">${next}${t.done ? ` Făcute: ${t.done}.` : ""}</p>`;
}

export function behaviorItemHtml(i, { actions = false } = {}) {
  return `<div class="list-item bh-item bh-${i.type}" data-bh-id="${i.id}">
      <span class="bh-icon" aria-hidden="true">${icon(i.icon)}</span>
      <div class="bh-main"><strong>${esc(i.label)}</strong>
        ${i.note ? `<p class="bh-note">${esc(i.note)}</p>` : ""}
        <span class="muted small">${i.type === "pozitiv" ? "Pozitiv" : "Negativ"} · ${esc(i.recorded_by_name || "conducere")} · ${esc(fmtDate(i.created_at))}${i.article ? ` · ${esc(i.article)}` : ""}
          ${actions && i.can_delete ? ` · <button class="link-btn" data-bh-del>Șterge</button>` : ""}</span></div>
    </div>`;
}

// ─── Profil → tab Comportamente ───
export async function loadMemberBehaviors(pane, member) {
  pane.innerHTML = loadingHtml();
  try {
    const b = await api.get(`/api/behaviors/member/${member.id}`);
    const reload = () => loadMemberBehaviors(pane, member);
    pane.innerHTML = `<div class="card">
        <div class="card-header"><h2>Sezonul ${esc(b.season)}</h2>${b.can_record ? `<button class="btn btn-small" data-bh-add>+ Adaugă</button>` : ""}</div>
        ${behaviorCountsHtml(b.counts)}
        ${tiktokHtml(b.tiktok, { own: String(member.id) === String(currentUser().id) })}
        ${b.items.length ? `<div class="list">${b.items.map((i) => behaviorItemHtml(i, { actions: true })).join("")}</div>` : emptyHtml("Niciun comportament înregistrat.")}
      </div>`;
    pane.querySelector("[data-bh-add]")?.addEventListener("click", () => openBehaviorModal([member], reload));
    pane.querySelectorAll("[data-bh-del]").forEach((btn) => btn.addEventListener("click", async () => {
      if (!(await confirmDialog("Ștergi comportamentul? Folosește doar dacă a fost pus din greșeală.", { danger: true }))) return;
      try {
        await api.del(`/api/behaviors/${btn.closest("[data-bh-id]").dataset.bhId}`);
        toast("Comportament șters", "success");
        reload();
      } catch (e) { toast(e.message, "error"); }
    }));
  } catch (e) { pane.innerHTML = errorHtml(e); }
}

// ─── Echipă → Comportamente ───
export async function mountComportamente(container) {
  container.innerHTML = `<div class="container"><div class="page-header"><h1>Comportamente</h1></div><div id="bh-team">${loadingHtml()}</div></div>`;
  const root = container.querySelector("#bh-team");
  let data;
  try { data = await api.get("/api/behaviors/summary"); } catch (e) { root.innerHTML = errorHtml(e); return; }
  if (!data.members.length) { root.innerHTML = emptyHtml("Niciun membru."); return; }
  const selectable = data.members.some((m) => m.can_record);
  root.innerHTML = `
    <p class="muted small" style="margin-bottom:12px">Sezonul ${esc(data.season)}. ${selectable ? "Bifează unul sau mai mulți membri, apoi alege comportamentul. Membrul primește o notificare." : ""} La fiecare 5 negative, membrul primește automat un task: un TikTok pentru echipă (Art. 29.4).</p>
    <input class="input" id="bh-search" aria-label="Caută după nume" placeholder="Caută după nume…" style="margin-bottom:12px">
    <div class="card"><div class="list">${data.members.map((m) => `
      <div class="list-item bh-row" data-name="${esc(m.name.toLowerCase())}">
        ${m.can_record ? `<input type="checkbox" value="${m.id}" data-bh-pick aria-label="Alege ${esc(m.name)}">` : ""}
        <div class="bh-main"><a href="/membri/${m.id}?tab=comportamente" data-link><strong>${esc(m.name)}</strong></a>
          <span class="muted small">${esc(ROLE_NAMES[m.role] || m.role)}${m.department ? ` · ${esc(DEPT_LABELS[m.department] || m.department)}` : ""}</span></div>
        <span class="bh-score">${m.tiktok_pending ? `<span class="badge badge-danger" title="TikTok de făcut" aria-label="${m.tiktok_pending} TikTok de făcut">${icon("clapperboard")} ${m.tiktok_pending}</span>` : ""}<span class="badge ${m.counts.pozitiv ? "badge-ok" : "bh-zero"}" title="Pozitive" aria-label="${m.counts.pozitiv} pozitive">+${m.counts.pozitiv}</span>
          <span class="badge ${m.counts.negativ ? "badge-danger" : "bh-zero"}" title="Negative" aria-label="${m.counts.negativ} negative">−${m.counts.negativ}</span></span>
      </div>`).join("")}</div></div>
    ${selectable ? `<div class="bh-bar"><button class="btn btn-full" id="bh-go" disabled>Alege membri</button></div>` : ""}`;

  root.querySelector("#bh-search").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    root.querySelectorAll(".bh-row").forEach((r) => r.classList.toggle("hidden", !r.dataset.name.includes(q)));
  });
  if (!selectable) return;
  const go = root.querySelector("#bh-go");
  const picked = () => [...root.querySelectorAll("[data-bh-pick]:checked")].map((c) => data.members.find((m) => String(m.id) === c.value));
  root.addEventListener("change", (e) => {
    if (!e.target.matches("[data-bh-pick]")) return;
    const n = picked().length;
    go.disabled = !n;
    go.textContent = n ? `Adaugă comportament (${n})` : "Alege membri";
  });
  go.addEventListener("click", () => openBehaviorModal(picked(), () => mountComportamente(container)));
}

// ─── Form: type, behaviour (grouped), note ───
async function openBehaviorModal(members, onSaved) {
  let cat;
  try { cat = await api.get("/api/behaviors/catalog"); } catch (e) { toast(e.message, "error"); return; }
  const names = members.map((m) => m.name);
  const modal = openModal(`
    <h3>Comportament nou</h3>
    <p class="muted small">${esc(names.slice(0, 4).join(", "))}${names.length > 4 ? ` și încă ${names.length - 4}` : ""}</p>
    <div class="filters" role="group" aria-label="Tip">${Object.entries(cat.types).map(([k, label]) => `<button type="button" class="filter-btn" data-bh-type="${k}">${esc(label)}</button>`).join("")}</div>
    <div id="bh-options"></div>
    <div class="form">
      <label class="field-label"><span id="bh-note-label">Notă (opțional)</span><textarea class="input" id="bh-note" rows="2" maxlength="${cat.note_max}"></textarea></label>
      <button class="btn" id="bh-save">Salvează</button>
      <div class="form-error" id="bh-error" role="alert"></div>
    </div>`);
  const $ = (sel) => modal.el.querySelector(sel);
  let chosen = null;
  function showType(type) {
    chosen = null;
    modal.el.querySelectorAll("[data-bh-type]").forEach((b) => { b.classList.toggle("active", b.dataset.bhType === type); b.setAttribute("aria-pressed", String(b.dataset.bhType === type)); });
    $("#bh-note-label").textContent = "Notă (opțional)";
    $("#bh-options").innerHTML = Object.entries(cat.groups).map(([g, label]) => `
      <h4 class="bh-group">${esc(label)}</h4>
      <div class="bh-grid">${cat.items.filter((i) => i.type === type && i.group === g).map((i) => `
        <button type="button" class="bh-option bh-${i.type}" data-bh-key="${i.key}" aria-pressed="false"><span class="bh-icon" aria-hidden="true">${icon(i.icon)}</span><span>${esc(i.label)}</span></button>`).join("")}</div>`).join("");
  }
  modal.el.addEventListener("click", (e) => {
    const t = e.target.closest("[data-bh-type]");
    if (t) showType(t.dataset.bhType);
    const o = e.target.closest("[data-bh-key]");
    if (!o) return;
    chosen = cat.items.find((i) => i.key === o.dataset.bhKey);
    modal.el.querySelectorAll("[data-bh-key]").forEach((b) => b.setAttribute("aria-pressed", String(b === o)));
    $("#bh-note-label").textContent = chosen.needs_note ? "Notă (obligatorie)" : "Notă (opțional)";
  });
  showType("pozitiv");
  busyOnClick($("#bh-save"), async () => {
    $("#bh-error").textContent = "";
    if (!chosen) { $("#bh-error").textContent = "Alege un comportament din listă."; return; }
    try {
      await api.post("/api/behaviors", { member_ids: members.map((m) => m.id), key: chosen.key, note: $("#bh-note").value });
      modal.close();
      toast(members.length === 1 ? "Comportament înregistrat" : `Comportament înregistrat pentru ${members.length} membri`, "success");
      onSaved();
    } catch (e) { $("#bh-error").textContent = e.message; }
  });
}
