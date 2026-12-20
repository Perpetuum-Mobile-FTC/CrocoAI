// Comportamente (pozitive / negative, ca la catalogul școlii + cele de robotică): the section in a member's card and the
// form that Echipă opens for one or several people (select mode of the list). The catalog and every right come from the server.
import { api } from "../api.js";
import { esc, fmtDate, loadingHtml, errorHtml, emptyHtml, toast, openModal, confirmDialog, busyOnClick } from "../ui.js";
import { currentUser } from "../app.js";
import { icon } from "../icons.js";

export function behaviorCountsHtml(c) {
  return `<div class="bh-counts"><span class="badge badge-ok">Pozitive: ${c.pozitiv}</span> <span class="badge ${c.negativ ? "badge-danger" : "bh-zero"}">Negative: ${c.negativ}</span></div>`;
}

// Art. 29.4: a TikTok for the team every `every` negative behaviours.
export function tiktokHtml(t, { own = false } = {}) {
  const next = `La ${t.every} comportamente negative se face un TikTok pentru echipă (Art. 29.4). Până la următorul: ${t.left}.`;
  return `${t.pending ? `<p class="bh-tiktok"><strong>${icon("clapperboard")} ${t.pending === 1 ? "Un TikTok de făcut" : `${t.pending} TikTok-uri de făcut`}</strong>${own ? ` <a href="/taskuri" data-link>Vezi în De făcut</a>` : ""}</p>` : ""}
    <p class="muted small">${next}${t.done ? ` Făcute: ${t.done}.` : ""}</p>`;
}

// Art. 29.9. The rights (can_contest, can_escalate, can_decide) come from the server.
const CONTEST = {
  deschisa: ["badge-warn", "Contestat, nu se numără"], la_mentor: ["badge-warn", "La mentor, nu se numără"], admisa: ["badge-ok", "Anulat"],
  respinsa: ["", "Contestație respinsă"], respinsa_mentor: ["", "Respinsă de mentor, decizie finală"],
};
function contestHtml(i, actions) {
  const c = i.contest;
  const [cls, label] = (c && CONTEST[c.status]) || [];
  const buttons = !actions ? "" : [
    i.can_contest && `<button class="btn btn-small btn-ghost" data-bh-contest>Contestă</button><span class="muted small">până pe ${esc(fmtDate(i.contest_until))}</span>`,
    i.can_escalate && `<button class="btn btn-small btn-ghost" data-bh-mentor>Cere decizia unui mentor</button>`,
    i.can_decide && `<button class="btn btn-small" data-bh-decide>Analizează contestația</button>`,
  ].filter(Boolean).join("");
  return `${c ? `<div class="bh-contest"><span class="badge ${cls}">${label}</span>
      <p class="bh-note"><span class="muted">Contestație:</span> ${esc(c.text)}</p>
      ${c.note ? `<p class="bh-note"><span class="muted">Răspuns${c.decided_by_name ? ` (${esc(c.decided_by_name)})` : ""}:</span> ${esc(c.note)}</p>` : ""}</div>` : ""}
    ${buttons ? `<div class="bh-actions">${buttons}</div>` : ""}`;
}

export function behaviorItemHtml(i, { actions = false } = {}) {
  return `<div class="list-item bh-item bh-${i.type}${i.contest && i.contest.status === "admisa" ? " bh-cancelled" : ""}" data-bh-id="${i.id}">
      <span class="bh-icon" aria-hidden="true">${icon(i.icon)}</span>
      <div class="bh-main"><strong>${esc(i.label)}</strong>
        ${i.note ? `<p class="bh-note">${esc(i.note)}</p>` : ""}
        <span class="muted small">${i.type === "pozitiv" ? "Pozitiv" : "Negativ"} · ${esc(i.recorded_by_name || "conducere")} · ${esc(fmtDate(i.created_at))}${i.article ? ` · ${esc(i.article)}` : ""}
          ${actions && i.can_delete ? ` · <button class="link-btn" data-bh-del>Șterge</button>` : ""}</span>
        ${contestHtml(i, actions)}</div>
    </div>`;
}

// ─── Member card → Comportamente ───
export async function loadMemberBehaviors(pane, member) {
  pane.innerHTML = loadingHtml();
  try {
    const b = await api.get(`/api/behaviors/member/${member.id}`);
    const reload = () => loadMemberBehaviors(pane, member);
    pane.innerHTML = `<div class="card">
        <div class="card-header"><h4 class="mv-sub">Sezonul ${esc(b.season)}</h4>${b.can_record ? `<button class="btn btn-small" data-bh-add>+ Adaugă</button>` : ""}</div>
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
    const on = (sel, fn) => pane.querySelectorAll(sel).forEach((btn) => {
      const item = b.items.find((i) => String(i.id) === btn.closest("[data-bh-id]").dataset.bhId);
      btn.addEventListener("click", () => fn(item));
    });
    on("[data-bh-contest]", (i) => textModal({
      title: "Contestă comportamentul", hint: `${i.label}. Cât timp e analizat, nu se numără. Poți contesta o singură dată.`, label: "De ce contești",
      buttons: [{ label: "Trimite contestația", send: (text) => api.post(`/api/behaviors/${i.id}/contest`, { text }) }], done: "Contestație trimisă", reload }));
    on("[data-bh-decide]", (i) => textModal({
      title: "Analizează contestația", hint: `${i.label}${i.note ? `: ${i.note}` : ""}. Contestație: ${i.contest.text}`, label: "Motivul deciziei",
      buttons: [
        { label: "Anulează comportamentul", send: (note) => api.post(`/api/behaviors/${i.id}/contest/decide`, { accept: true, note }) },
        { label: "Respinge contestația", secondary: true, send: (note) => api.post(`/api/behaviors/${i.id}/contest/decide`, { accept: false, note }) },
      ], done: "Decizie salvată", reload }));
    on("[data-bh-mentor]", async (i) => {
      if (!(await confirmDialog("Trimiți contestația la un mentor? Decizia lui e finală."))) return;
      try { await api.post(`/api/behaviors/${i.id}/contest/mentor`); toast("Trimis la mentor", "success"); reload(); } catch (e) { toast(e.message, "error"); }
    });
  } catch (e) { pane.innerHTML = errorHtml(e); }
}

// One text and one or two ways to send it.
function textModal({ title, hint, label, buttons, done, reload }) {
  const modal = openModal(`<h3>${esc(title)}</h3><p class="muted small bh-hint">${esc(hint)}</p>
    <div class="form"><label class="field-label">${esc(label)}<textarea class="input" id="bh-text" rows="3" maxlength="500"></textarea></label>
      <div class="bh-actions">${buttons.map((b, n) => `<button class="btn${b.secondary ? " btn-ghost" : ""}" data-send="${n}">${esc(b.label)}</button>`).join("")}</div>
      <div class="form-error" id="bh-text-error" role="alert"></div></div>`);
  const $ = (sel) => modal.el.querySelector(sel);
  buttons.forEach((b, n) => busyOnClick($(`[data-send="${n}"]`), async () => {
    $("#bh-text-error").textContent = "";
    try { await b.send($("#bh-text").value); modal.close(); toast(done, "success"); reload(); } catch (e) { $("#bh-text-error").textContent = e.message; }
  }));
}

// ─── Form: type, behaviour (grouped), note ───
export async function openBehaviorModal(members, onSaved) {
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
    $("#bh-note-label").textContent = !chosen.needs_note ? "Notă (opțional)" : chosen.type === "negativ" ? "Motivul: ce s-a întâmplat și când (obligatoriu)" : "Notă (obligatorie)";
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
