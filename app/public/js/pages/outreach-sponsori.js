// Outreach → Sponsori (docs/design-caiet-outreach.md §3, Sustain). Levels, benefits and the amount visibility come from
// the server (rules.js / policy sponsors.view_amounts): a hidden amount arrives as null with amount_hidden.
import { api } from "../api.js";
import { esc, fmtDate, loadingHtml, errorHtml, emptyHtml, toast, openModal, busyOnClick, confirmDialog } from "../ui.js";

const ron = new Intl.NumberFormat("ro-RO", { maximumFractionDigits: 0 });
const LEVEL_BADGE = { gold: "badge-warn", silver: "", bronze: "badge-danger" };

export async function mountSponsori(container) {
  container.innerHTML = `<div class="container">
    <div class="page-header"><h1>Sponsori</h1><div class="page-header-actions" id="sp-actions"></div></div>
    <div id="sp-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#sp-body");
  let data;
  async function load() {
    try { data = await api.get("/api/outreach/sponsors"); } catch (e) { body.innerHTML = errorHtml(e); return; }
    container.querySelector("#sp-actions").innerHTML = data.can_manage ? `<button class="btn" id="sp-add">+ Sponsor</button>` : "";
    container.querySelector("#sp-add")?.addEventListener("click", () => openForm(data, null, load));
    const levels = data.levels.slice().reverse().map((l, i, a) => `${l.label} ${ron.format(l.min)}${a[i + 1] ? `–${ron.format(a[i + 1].min - 1)}` : "+"} RON`).join(" · ");
    body.innerHTML = `<div class="card"><div class="stats or-stats">
        ${data.statuses.map((s) => `<div class="stat"><span class="stat-value">${data.summary.by_status[s.key]}</span><span class="stat-label">${esc(s.label)}</span></div>`).join("")}
        ${data.can_view_amounts ? `<div class="stat"><span class="stat-value">${ron.format(data.summary.signed_total)}</span><span class="stat-label">RON semnați</span></div>` : ""}
      </div><p class="muted small">Niveluri: ${esc(levels)}.${data.can_view_amounts ? "" : " Sumele le văd doar conducerea și mentorii."}</p></div>
      ${data.sponsors.length ? data.sponsors.map((s) => `<div class="card sp-card">
        <div class="card-header"><h2>${esc(s.company)}</h2><span><span class="badge">${esc(s.status_label)}</span>
          ${s.level ? ` <span class="badge ${LEVEL_BADGE[s.level] || ""}">${esc(s.level_label)}</span>` : ""}</span></div>
        <p class="muted small">${s.contact_person ? `Contact: ${esc(s.contact_person)} · ` : ""}${s.amount_hidden ? "" : `Sumă: ${s.amount === null ? "—" : `${ron.format(s.amount)} RON`} · `}Responsabil: ${esc(s.owner_name || "—")}${s.follow_up_date ? ` · Follow-up: ${esc(fmtDate(s.follow_up_date))}` : ""}</p>
        ${s.notes ? `<p class="cj-text small">${esc(s.notes)}</p>` : ""}
        ${s.benefits.length ? `<div class="sp-benefits">${s.benefits.map((b) => `<label class="checkbox-row cj-check"><input type="checkbox" data-benefit="${esc(b.key)}" data-id="${s.id}"${b.done ? " checked" : ""}${data.can_manage ? "" : " disabled"}> ${esc(b.label)}: ${esc(b.detail)}</label>`).join("")}</div>`
          : `<p class="muted small">Beneficiile apar după ce sponsorul are un nivel (sumă ≥ ${ron.format(data.levels[data.levels.length - 1].min)} RON).</p>`}
        ${data.can_manage ? `<div class="modal-actions-row"><button class="btn btn-ghost btn-small" data-edit="${s.id}">Editează</button><button class="btn btn-ghost btn-small" data-del="${s.id}">Șterge</button></div>` : ""}
      </div>`).join("") : emptyHtml("Niciun sponsor încă.")}`;
  }
  body.addEventListener("change", async (e) => {
    const c = e.target.closest("[data-benefit]");
    if (!c) return;
    try { await api.put(`/api/outreach/sponsors/${c.dataset.id}/benefits`, { key: c.dataset.benefit, done: c.checked }); } catch (err) { c.checked = !c.checked; toast(err.message, "error"); }
  });
  body.addEventListener("click", async (e) => {
    if (e.target.closest("[data-retry]")) return load();
    const ed = e.target.closest("[data-edit]");
    if (ed) return openForm(data, data.sponsors.find((s) => String(s.id) === ed.dataset.edit), load);
    const del = e.target.closest("[data-del]");
    if (del && (await confirmDialog("Ștergi sponsorul? Taskul de follow-up nefăcut se șterge și el.", { danger: true }))) {
      try { await api.del(`/api/outreach/sponsors/${del.dataset.del}`); load(); } catch (err) { toast(err.message, "error"); }
    }
  });
  await load();
}

function openForm(data, s, reload) {
  const v = s || { status: "de_contactat" };
  const modal = openModal(`<h3>${s ? "Editează sponsorul" : "Sponsor nou"}</h3><div class="form cj-form">
    <label class="field-label">Firmă<input class="input" id="sf-company" maxlength="200" value="${esc(v.company || "")}"></label>
    <label class="field-label">Persoană de contact<input class="input" id="sf-contact" maxlength="120" value="${esc(v.contact_person || "")}"></label>
    <label class="field-label">Status<select class="input" id="sf-status">${data.statuses.map((x) => `<option value="${esc(x.key)}"${x.key === v.status ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select></label>
    ${data.can_view_amounts ? `<label class="field-label">Sumă (RON)<input class="input" type="number" min="0" step="1" id="sf-amount" value="${esc(v.amount ?? "")}"></label>` : ""}
    <div class="cj-row"><label class="field-label">Responsabil<select class="input" id="sf-owner"><option value="">—</option>${data.members.map((m) => `<option value="${m.id}"${m.id === v.owner_id ? " selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label>
      <label class="field-label">Următorul follow-up<input class="input" type="date" id="sf-follow" value="${esc(v.follow_up_date || "")}"></label></div>
    <p class="muted small">Cu responsabil și dată, responsabilul primește un task (cu reminder la 09:00 în ziua respectivă).</p>
    <label class="field-label">Notițe<textarea class="input" id="sf-notes" rows="3">${esc(v.notes || "")}</textarea></label>
    <div class="form-error" id="sf-err" role="alert"></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="sf-cancel">Anulează</button><button type="button" class="btn" id="sf-save">Salvează</button></div></div>`);
  const $ = (q) => modal.el.querySelector(q);
  $("#sf-cancel").addEventListener("click", () => modal.close());
  busyOnClick($("#sf-save"), async () => {
    const body = { company: $("#sf-company").value, contact_person: $("#sf-contact").value, status: $("#sf-status").value,
      owner_id: $("#sf-owner").value || null, follow_up_date: $("#sf-follow").value || null, notes: $("#sf-notes").value };
    if ($("#sf-amount")) body.amount = $("#sf-amount").value === "" ? null : $("#sf-amount").value;
    try {
      if (s) await api.put(`/api/outreach/sponsors/${s.id}`, body); else await api.post("/api/outreach/sponsors", body);
      toast("Sponsor salvat.", "success"); modal.close(); reload();
    } catch (e) { $("#sf-err").textContent = e.message; }
  });
}
