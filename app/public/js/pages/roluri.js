// Roluri în Departamentul Non-Tehnic (docs/design-roluri-nontehnic.md): panoul „Roluri Non-Tehnic” de pe Echipă - „Rolul meu”
// (members) and the round board (head / TL / co-leader). Catalog, choices and every right come from the server.
import { api } from "../api.js";
import { esc, fmtDateTime, loadingHtml, errorHtml, emptyHtml, toast, openModal, confirmDialog, busyOnClick } from "../ui.js";
import { icon } from "../icons.js";
const STAR = icon("star", { cls: "icon icon-star", label: "coordonator" }) + " ";

const roleLine = (c) => `${esc(c.primary.label)}${c.secondary ? ` + ${esc(c.secondary.label)}` : ""}`;

function roleCardHtml(r, { pressed = false, pick = false } = {}) {
  const body = `<strong>${esc(r.label)}</strong>
      <span class="nt-role-line">${esc(r.does)}</span>
      <span class="nt-role-line"><b>Livrabil:</b> ${esc(r.deliverable)}</span>
      <span class="nt-role-line"><b>Premiu:</b> ${esc(r.awards.join(", "))}</span>`;
  return pick ? `<button type="button" class="nt-role" data-nt-role="${r.key}" aria-pressed="${pressed}">${body}</button>`
    : `<div class="nt-role">${body}</div>`;
}

function rosterHtml(teams) {
  return teams.map((t) => `<div class="card">
      <div class="card-header"><h3>${esc(t.label)}</h3>${t.coordinator ? `<span class="badge badge-ok">${STAR}${esc(t.coordinator.name)}</span>` : ""}</div>
      ${t.areas.some((a) => a.lead) ? `<p class="muted small">${t.areas.filter((a) => a.lead).map((a) => `${esc(a.label)}: <strong>${esc(a.lead.name)}</strong>`).join(" · ")}</p>` : ""}
      ${t.members.length ? `<div class="list">${t.members.map((m) => `<div class="list-item nt-row">
          <a href="/membri/${m.id}" data-link><strong>${m.is_coordinator ? STAR : ""}${esc(m.name)}</strong></a>
          <span class="muted small">${esc(m.primary)}${m.secondary ? ` + ${esc(m.secondary)}` : ""}</span></div>`).join("")}</div>`
        : `<p class="muted small">Nimeni încă.</p>`}
      ${t.helpers.length ? `<p class="muted small">Ajută cu rol secundar: ${t.helpers.map((h) => `${esc(h.name)} (${esc(h.role)})`).join(", ")}</p>` : ""}
    </div>`).join("");
}

// ─── Echipă → Rolul meu ───
export async function mountRolulMeu(container) {
  container.innerHTML = `<div class="container"><div class="page-header"><h3>Rolul meu</h3></div><div id="nt-me">${loadingHtml()}</div></div>`;
  const root = container.querySelector("#nt-me");
  let d;
  try { d = await api.get("/api/nontech-roles"); } catch (e) { root.innerHTML = errorHtml(e); return; }
  const reload = () => mountRolulMeu(container);
  const c = d.me.choice;
  const allRoles = d.teams.flatMap((t) => t.roles.map((r) => ({ ...r, team_label: t.label })));

  root.innerHTML = `
    <div class="card ${c ? "" : "card-warning"}">
      ${c ? `<h2>Ai ales: ${esc(c.team_label)}</h2>
          <p>${roleLine(c)}${c.is_coordinator ? ` · <span class="badge badge-ok">${STAR}Coordonator</span>` : ""}</p>
          ${c.areas.length ? `<p>${c.areas.map((a) => `<span class="badge">${esc(a.label)}</span>`).join(" ")}</p>` : ""}
          ${!c.chosen_by_self && c.chosen_by_name ? `<p class="muted small">Setat de ${esc(c.chosen_by_name)}.</p>` : ""}`
        : `<h2>Nu ți-ai ales încă rolul</h2><p class="muted">Alege o echipă prin rolul tău principal; rolul secundar e opțional.</p>`}
      ${d.locked ? `<p class="muted small">Runda de alegere e închisă. Pentru o schimbare, vorbește cu șeful Non-Tehnic.</p>`
        : d.me.can_choose && c ? `<p class="muted small">Poți schimba alegerea până se închide runda.</p>` : ""}
    </div>
    ${d.me.leads ? leadsHtml(d.me.leads) : ""}
    ${d.me.can_choose ? `<div id="nt-form">
      ${d.teams.map((t) => `<div class="card">
        <div class="card-header"><h3>${esc(t.label)}</h3></div>
        <p class="muted small">${esc(t.about)}</p>
        <div class="nt-grid">${t.roles.map((r) => roleCardHtml(r, { pick: true, pressed: !!c && c.primary.key === r.key })).join("")}</div>
      </div>`).join("")}
      <div class="card">
        <label class="field-label">Rol secundar (opțional, din orice echipă)
          <select class="input" id="nt-secondary"><option value="">Fără rol secundar</option>
            ${allRoles.map((r) => `<option value="${r.key}" ${c && c.secondary && c.secondary.key === r.key ? "selected" : ""}>${esc(r.label)} (${esc(r.team_label)})</option>`).join("")}</select></label>
      </div>
      <div class="card nt-bar">
        <p class="small" id="nt-picked">${c ? `Principal: ${esc(c.primary.label)}` : "Alege rolul principal din una dintre echipe."}</p>
        <button class="btn btn-full" id="nt-save">Salvează alegerea</button>
        <div class="form-error" id="nt-error" role="alert"></div>
      </div></div>`
      : `<h2 class="nt-section">Echipele</h2>${d.teams.map((t) => `<div class="card"><div class="card-header"><h3>${esc(t.label)}</h3></div>
          <div class="nt-grid">${t.roles.map((r) => roleCardHtml(r)).join("")}</div></div>`).join("")}`}
    <h2 class="nt-section">Cine e în fiecare echipă</h2>
    ${rosterHtml(d.roster)}`;

  if (d.me.leads) bindLeads(root, d.me.leads);
  if (!d.me.can_choose) return;
  let primary = c ? c.primary.key : null;
  root.querySelectorAll("[data-nt-role]").forEach((b) => b.addEventListener("click", () => {
    primary = b.dataset.ntRole;
    root.querySelectorAll("[data-nt-role]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    const r = allRoles.find((x) => x.key === primary);
    root.querySelector("#nt-picked").textContent = `Principal: ${r.label} (${r.team_label})`;
  }));
  busyOnClick(root.querySelector("#nt-save"), async () => {
    const err = root.querySelector("#nt-error");
    err.textContent = "";
    if (!primary) { err.textContent = "Alege rolul principal."; return; }
    const team = d.teams.find((t) => t.roles.some((r) => r.key === primary)).key;
    try {
      await api.put("/api/nontech-roles/me", { team, primary_role: primary, secondary_role: root.querySelector("#nt-secondary").value || null });
      toast("Alegerea a fost salvată", "success");
      reload();
    } catch (e) { err.textContent = e.message; }
  });
}

// Coordinator / area lead: the team's members, a task for one of them, teme through the team's group.
function leadsHtml(l) {
  const what = [l.is_coordinator ? "coordonator" : null, ...l.areas].filter(Boolean).join(", ");
  return `<div class="card">
      <div class="card-header"><h2>Echipa ta: ${esc(l.team_label)}</h2></div>
      <p class="muted small">Ești ${esc(what)}. Poți da taskuri membrilor echipei${l.group_id ? ", iar temele le dai grupului echipei din Teme → „+ Temă nouă”" : ""}.</p>
      ${l.members.length ? `<div class="list">${l.members.map((m) => `<div class="list-item nt-row">
          <strong>${esc(m.name)}</strong><button class="btn btn-small btn-ghost" data-nt-task="${m.id}">Task nou</button></div>`).join("")}</div>`
        : `<p class="muted small">Nimeni altcineva în echipă încă.</p>`}
      ${l.group_id ? `<a class="btn btn-ghost" href="/teme" data-link>Teme pentru echipă</a>` : ""}
    </div>`;
}

function bindLeads(root, l) {
  root.querySelectorAll("[data-nt-task]").forEach((b) => b.addEventListener("click", () => {
    const m = l.members.find((x) => String(x.id) === b.dataset.ntTask);
    const modal = openModal(`<h3>Task pentru ${esc(m.name)}</h3>
      <div class="form">
        <label class="field-label">Ce are de făcut<input class="input" id="nt-task-title" maxlength="200"></label>
        <label class="field-label">Termen (opțional)<input class="input" type="date" id="nt-task-due"></label>
        <button class="btn" id="nt-task-save">Trimite taskul</button>
        <div class="form-error" id="nt-task-error" role="alert"></div>
      </div>`);
    const $ = (s) => modal.el.querySelector(s);
    busyOnClick($("#nt-task-save"), async () => {
      try {
        await api.post("/api/tasks", { title: $("#nt-task-title").value, assigned_member_id: m.id, due_date: $("#nt-task-due").value || null });
        modal.close();
        toast("Task trimis", "success");
      } catch (e) { $("#nt-task-error").textContent = e.message; }
    });
  }));
}

// ─── Echipă → Roluri Non-Tehnic (head view) ───
export async function mountRoluriSef(container) {
  container.innerHTML = `<div class="container"><div class="page-header"><h3>Gestionează rolurile</h3></div><div id="nt-board">${loadingHtml()}</div></div>`;
  const root = container.querySelector("#nt-board");
  let b, cat;
  try { [b, cat] = await Promise.all([api.get("/api/nontech-roles/board"), api.get("/api/nontech-roles")]); } catch (e) { root.innerHTML = errorHtml(e); return; }
  const reload = () => mountRoluriSef(container);
  const nameOf = (id) => (b.members.find((m) => m.id === id) || {}).name || "";
  const select = (attr, value, options, empty) => `<select class="input" ${attr}><option value="">${empty}</option>
      ${options.map((m) => `<option value="${m.id}" ${m.id === value ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select>`;

  root.innerHTML = `
    <div class="card">
      <div class="nt-counts">
        <span class="badge badge-ok">Au ales: ${b.counts.chosen} din ${b.counts.eligible}</span>
        <span class="badge ${b.counts.without_choice ? "badge-warn" : ""}">Fără alegere: ${b.counts.without_choice}</span>
        <span class="badge ${b.empty_roles.length ? "badge-warn" : ""}">Roluri goale: ${b.empty_roles.length}</span>
        <span class="badge">${b.locked ? "Runda e închisă" : "Runda e deschisă"}</span>
      </div>
      ${b.changed_at ? `<p class="muted small">Ultima schimbare a rundei: ${esc(fmtDateTime(b.changed_at))}${b.changed_by_name ? `, ${esc(b.changed_by_name)}` : ""}.</p>` : ""}
      ${b.notified_at ? `<p class="muted small">Ultima notificare: ${esc(fmtDateTime(b.notified_at))}.</p>` : ""}
      <div class="nt-actions">
        <button class="btn ${b.locked ? "" : "btn-ghost"}" id="nt-lock">${b.locked ? "Redeschide runda" : "Închide runda"}</button>
        ${!b.locked && b.counts.without_choice ? `<button class="btn btn-ghost" id="nt-notify">Notifică pe cei fără alegere (${b.counts.without_choice})</button>` : ""}
        <button class="btn" id="nt-apply">Aplică în grupuri</button>
      </div>
    </div>
    ${b.without_choice.length ? `<div class="card card-warning"><div class="card-header"><h2>Fără alegere</h2></div>
      <div class="list">${b.without_choice.map((m) => `<div class="list-item nt-row"><strong>${esc(m.name)}</strong>
        <button class="btn btn-small btn-ghost" data-nt-set="${m.id}">Setează</button></div>`).join("")}</div></div>` : ""}
    ${b.empty_roles.length ? `<div class="card"><div class="card-header"><h2>Roluri goale</h2></div>
      <p class="muted small">${b.empty_roles.map((r) => `${esc(r.label)} (${esc(r.team_label)})`).join(" · ")}</p></div>` : ""}
    ${b.teams.map((t) => `<div class="card" data-nt-team="${t.key}">
      <div class="card-header"><h2>${esc(t.label)}</h2><span class="badge">${t.members.length} membri</span></div>
      <label class="field-label">Coordonator (lider al grupului)${select("data-nt-coord", t.coordinator_id, t.members, "Fără coordonator")}</label>
      ${t.areas.map((a) => `<label class="field-label">${esc(a.label)}${select(`data-nt-area="${a.key}"`, a.lead_id, t.members, "Nenumit")}</label>`).join("")}
      <div class="nt-table-wrap"><table class="data-table nt-table"><thead><tr><th>Rol</th><th>Principal</th><th>Secundar</th></tr></thead><tbody>
        ${t.roles.map((r) => `<tr class="${r.primary.length ? "" : "nt-empty"}"><td>${esc(r.label)}</td>
          <td>${r.primary.map((m) => esc(m.name)).join(", ") || "—"}</td><td>${r.secondary.map((m) => esc(m.name)).join(", ") || "—"}</td></tr>`).join("")}
      </tbody></table></div>
    </div>`).join("")}
    <div class="card"><div class="card-header"><h2>Toți membrii Non-Tehnic</h2></div>
      ${b.members.length ? `<div class="list">${b.members.map((m) => `<div class="list-item nt-row">
        <div class="nt-main"><a href="/membri/${m.id}" data-link><strong>${esc(m.name)}</strong></a>
          <span class="muted small">${m.choice ? `${esc(m.choice.team_label)}: ${roleLine(m.choice)}${m.choice.chosen_by_self ? "" : ` · setat de ${esc(m.choice.chosen_by_name || "conducere")}`}` : "Fără alegere"}</span></div>
        <button class="btn btn-small btn-ghost" data-nt-set="${m.id}">Setează</button></div>`).join("")}</div>` : emptyHtml("Niciun membru Non-Tehnic activ.")}
    </div>`;

  busyOnClick(root.querySelector("#nt-lock"), async () => {
    const lock = !b.locked;
    if (lock && !(await confirmDialog("Închizi runda? Membrii nu își mai pot schimba alegerea; tu poți seta în continuare."))) return;
    try { await api.post("/api/nontech-roles/lock", { locked: lock }); toast(lock ? "Runda e închisă" : "Runda e redeschisă", "success"); reload(); }
    catch (e) { toast(e.message, "error"); }
  });
  root.querySelector("#nt-notify")?.addEventListener("click", () => openNotifyModal(b.counts.without_choice, reload));
  busyOnClick(root.querySelector("#nt-apply"), async () => {
    if (!(await confirmDialog("Creez / actualizez câte un grup Non-Tehnic pentru fiecare echipă, cu membrii care au ales-o. Coordonatorul și responsabilii devin lideri ai grupului. Membrii adăugați manual în aceste grupuri sunt scoși."))) return;
    try {
      const res = await api.post("/api/nontech-roles/apply-groups");
      toast(`Grupuri actualizate: ${res.map((g) => `${g.group_name} (${g.members})`).join(", ")}`, "success");
      reload();
    } catch (e) { toast(e.message, "error"); }
  });
  root.querySelectorAll("[data-nt-coord]").forEach((s) => s.addEventListener("change", async () => {
    try { await api.put("/api/nontech-roles/coordinator", { team: s.closest("[data-nt-team]").dataset.ntTeam, member_id: Number(s.value) || null }); toast("Coordonator salvat", "success"); }
    catch (e) { toast(e.message, "error"); reload(); }
  }));
  root.querySelectorAll("[data-nt-area]").forEach((s) => s.addEventListener("change", async () => {
    try { await api.put("/api/nontech-roles/area-lead", { area: s.dataset.ntArea, member_id: Number(s.value) || null }); toast("Responsabil salvat", "success"); }
    catch (e) { toast(e.message, "error"); reload(); }
  }));
  root.querySelectorAll("[data-nt-set]").forEach((btn) => btn.addEventListener("click", () => {
    const id = Number(btn.dataset.ntSet);
    openAssignModal(id, nameOf(id), (b.members.find((m) => m.id === id) || {}).choice, cat.teams, reload);
  }));
}

function openNotifyModal(n, onDone) {
  const modal = openModal(`<h3>Alege-ți rolul în Non-Tehnic</h3>
    <p>${n === 1 ? "Un membru primește" : `${n} membri primesc`} o notificare în CrocoAI (și pe telefon, dacă au aplicația). Nu se trimite nimic pe WhatsApp.</p>
    <label class="nt-check"><input type="checkbox" id="nt-announce"> Publică și un anunț pentru Departamentul Non-Tehnic</label>
    <button class="btn" id="nt-send">Trimite</button>
    <div class="form-error" id="nt-send-error" role="alert"></div>`);
  busyOnClick(modal.el.querySelector("#nt-send"), async () => {
    try {
      const r = await api.post("/api/nontech-roles/notify", { announce: modal.el.querySelector("#nt-announce").checked });
      modal.close();
      toast(`Notificare trimisă la ${r.notified} membri${r.announcement_id ? " + anunț" : ""}`, "success");
      onDone();
    } catch (e) { modal.el.querySelector("#nt-send-error").textContent = e.message; }
  });
}

function openAssignModal(id, name, choice, teams, onSaved) {
  const all = teams.flatMap((t) => t.roles.map((r) => ({ ...r, team: t.key, team_label: t.label })));
  const modal = openModal(`<h3>${esc(name)}</h3>
    <div class="form">
      <label class="field-label">Rol principal (stabilește echipa)<select class="input" id="nt-a-primary"><option value="">Alege…</option>
        ${teams.map((t) => `<optgroup label="${esc(t.label)}">${t.roles.map((r) => `<option value="${r.key}" ${choice && choice.primary.key === r.key ? "selected" : ""}>${esc(r.label)}</option>`).join("")}</optgroup>`).join("")}</select></label>
      <label class="field-label">Rol secundar (opțional)<select class="input" id="nt-a-secondary"><option value="">Fără rol secundar</option>
        ${all.map((r) => `<option value="${r.key}" ${choice && choice.secondary && choice.secondary.key === r.key ? "selected" : ""}>${esc(r.label)} (${esc(r.team_label)})</option>`).join("")}</select></label>
      <button class="btn" id="nt-a-save">Salvează</button>
      ${choice ? `<button class="btn btn-ghost" id="nt-a-clear">Șterge alegerea</button>` : ""}
      <div class="form-error" id="nt-a-error" role="alert"></div>
    </div>`);
  const $ = (s) => modal.el.querySelector(s);
  const done = (msg) => { modal.close(); toast(msg, "success"); onSaved(); };
  busyOnClick($("#nt-a-save"), async () => {
    const p = all.find((r) => r.key === $("#nt-a-primary").value);
    if (!p) { $("#nt-a-error").textContent = "Alege rolul principal."; return; }
    try {
      await api.put(`/api/nontech-roles/member/${id}`, { team: p.team, primary_role: p.key, secondary_role: $("#nt-a-secondary").value || null });
      done("Rol salvat");
    } catch (e) { $("#nt-a-error").textContent = e.message; }
  });
  if (choice) busyOnClick($("#nt-a-clear"), async () => {
    try { await api.del(`/api/nontech-roles/member/${id}`); done("Alegere ștearsă"); } catch (e) { $("#nt-a-error").textContent = e.message; }
  });
}
