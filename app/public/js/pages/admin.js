// Admin (docs/design-calendar-caiet-admin.md): one page. At the top „De aprobat” - what waits for this person's decision (role
// requests, proposals from the WhatsApp reading, the other pending requests the server says they may decide); below, in
// groups: Termene, Membri, and the tools (WhatsApp groups, night reading, AI use, FTC manual, access log). Rights come from
// `can(action)` and from what the server returns; every action is re-checked there.
import { api } from "../api.js";
import { esc, fmtDate, fmtDateTime, loadingHtml, errorHtml, emptyHtml, toast, confirmDialog } from "../ui.js";
import { can } from "../app.js";
import { buildPending, decidedWaItems, proposedWaItems, countText } from "../admin-model.js";

let adminRefresh = () => {}; // reloads „De aprobat” and the night-reading tab after a decision (set by mountAdmin)

export async function mountAdmin(container) {
  const leader = can("members.manage");
  const termene = can("deadlines.manage");
  if (!leader && !termene) {
    container.innerHTML = `<div class="container">${emptyHtml("Nu ai acces la secțiunea Admin.")}</div>`;
    return;
  }
  container.innerHTML = `
    <div class="container ad-page">
      <h1>Admin</h1>
      <section class="card ad-pending" aria-labelledby="ad-pending-title">
        <h2 id="ad-pending-title">De aprobat <span class="badge badge-warn hidden" id="ad-pending-total"></span></h2>
        <div id="ad-pending">${loadingHtml()}</div>
      </section>
      ${termene ? `<h2 class="ad-group">Termene echipă</h2><div id="ad-termene"></div>` : ""}
      ${leader ? `<h2 class="ad-group">Membri</h2>
      <div class="card"><p class="muted">Creare, editare, resetare parolă și import se fac din <a href="/echipa" data-link>Echipă</a>.</p></div>` : ""}
      ${leader ? `<h2 class="ad-group">WhatsApp, AI și jurnale</h2>
      <div class="tabs" id="admin-tabs" role="tablist">
        <button class="tab-btn active" role="tab" aria-selected="true" aria-controls="tab-grupuri" data-tab="grupuri">Grupuri WhatsApp</button>
        ${can("wa_scan.manage") ? `<button class="tab-btn" role="tab" aria-selected="false" aria-controls="tab-noapte" data-tab="noapte">Din grupuri, peste noapte</button>` : ""}
        <button class="tab-btn" role="tab" aria-selected="false" aria-controls="tab-ai" data-tab="ai">Utilizare AI</button>
        <button class="tab-btn" role="tab" aria-selected="false" aria-controls="tab-ftc-manual" data-tab="ftc-manual">Manual FTC</button>
        ${can("audit_log.view") ? `<button class="tab-btn" role="tab" aria-selected="false" aria-controls="tab-jurnal" data-tab="jurnal">Jurnal acces date</button>` : ""}
      </div>
      <div id="tab-grupuri" class="tab-pane">${loadingHtml()}</div>
      <div id="tab-noapte" class="tab-pane hidden"></div>
      <div id="tab-ai" class="tab-pane hidden"></div>
      <div id="tab-ftc-manual" class="tab-pane hidden"></div>
      <div id="tab-jurnal" class="tab-pane hidden"></div>` : ""}
    </div>`;

  const pendingBox = container.querySelector("#ad-pending");
  adminRefresh = () => {
    if (!pendingBox.isConnected) return;
    loadPending(pendingBox);
    const night = container.querySelector("#tab-noapte");
    if (night && night.dataset.loaded) loadWaScan(night);
  };
  loadPending(pendingBox);
  if (termene) mountTermene(container.querySelector("#ad-termene"));
  if (!leader) return;

  container.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll(".tab-btn").forEach((b) => { b.classList.toggle("active", b === btn); b.setAttribute("aria-selected", String(b === btn)); });
      container.querySelectorAll(".tab-pane").forEach((p) => p.classList.add("hidden"));
      const pane = container.querySelector(`#tab-${btn.dataset.tab}`);
      pane.classList.remove("hidden");
      if (!pane.dataset.loaded) {
        pane.dataset.loaded = "1";
        if (btn.dataset.tab === "noapte") loadWaScan(pane);
        if (btn.dataset.tab === "ai") loadAiUsage(pane);
        if (btn.dataset.tab === "ftc-manual") loadFtcManual(pane);
        if (btn.dataset.tab === "jurnal") loadAuditLog(pane);
      }
    });
  });

  await loadGroups(container.querySelector("#tab-grupuri"));
  // The 08:00 notification links here (/admin?vedere=noapte).
  if (new URLSearchParams(location.search).get("vedere") === "noapte") container.querySelector('[data-tab="noapte"]')?.click();
}

// ─── De aprobat ───
async function loadPending(box) {
  const [roles, wa, review] = await Promise.allSettled([
    can("members.manage") ? api.get("/api/admin/role-requests") : Promise.resolve(null),
    can("wa_scan.manage") ? api.get("/api/admin/wa-scan") : Promise.resolve(null),
    api.get("/api/home/review"),
  ]);
  if (!box.isConnected) return;
  const val = (r) => (r.status === "fulfilled" ? r.value : null);
  const roleRows = val(roles);
  const waRows = val(wa) ? proposedWaItems(val(wa).items) : null;
  const pending = buildPending({ roles: roleRows, wa: waRows, review: val(review) ? val(review).items : [] });
  const failed = [roles, wa, review].some((r) => r.status === "rejected");

  const total = box.closest(".ad-pending").querySelector("#ad-pending-total");
  total.textContent = pending.total;
  total.classList.toggle("hidden", !pending.total);

  box.innerHTML = `${failed ? `<div class="state state-error" role="alert"><p>Unele cereri nu s-au putut încărca.</p><button type="button" class="btn btn-ghost" data-retry-pending>Reîncearcă</button></div>` : ""}
    ${pending.groups.length ? pending.groups.map((g) => `<div class="ad-pend-group" data-group="${esc(g.key)}">
        <h3>${esc(g.inline ? g.label : countText(g))}${g.inline ? ` <span class="badge">${g.count}</span>` : ""}</h3>
        ${g.key === "roluri" && g.inline ? `<div class="list">${roleRows.map(roleRequestHtml).join("")}</div>`
          : g.key === "wa" ? `<div class="list">${waRows.map(waItemHtml).join("")}</div>`
          : `<a class="btn btn-ghost ad-pend-link" href="${esc(g.link)}" data-link>Deschide</a>`}
      </div>`).join("") : failed ? "" : `<p class="muted">Nimic de aprobat acum.</p>`}`;
  box.querySelector("[data-retry-pending]")?.addEventListener("click", () => loadPending(box));
  wireRoleRequests(box);
  wireWaActions(box);
}

function roleRequestHtml(r) {
  return `<div class="list-item" data-member-id="${r.id}">
    <div class="list-item-main">
      <strong>${esc(r.name)}</strong>
      <span class="muted small">acum: ${esc(r.role_label)} → cere: <strong>${esc(r.requested_role_label)}</strong> ${r.joined_at ? ` · ${fmtDateTime(r.joined_at)}` : ""}</span>
    </div>
    <div class="list-item-meta">
      <button class="btn btn-small" data-approve="1">Confirmă</button>
      <button class="btn btn-small btn-ghost" data-approve="0">Respinge</button>
    </div>
  </div>`;
}

// Role requests from self-registration (docs/design-inregistrare.md §2): confirm or reject.
function wireRoleRequests(root) {
  root.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await api.post(`/api/admin/role-requests/${btn.closest("[data-member-id]").dataset.memberId}`, { approve: btn.dataset.approve === "1" });
        toast("Cerere actualizată", "success");
        adminRefresh();
      } catch (e) { toast(e.message, "error"); btn.disabled = false; }
    });
  });
}

// Admin -> "Din grupuri, peste noapte" (docs/design-citire-grupuri.md): what the nightly reading of the WhatsApp groups added
// or proposed. Rights come from the server (wa_scan.manage); every action is re-checked there.
const WA_STATUS = {
  added: ["Adăugat automat", "badge-ok"], proposed: ["Propunere", "badge-warn"], cancelled: ["Anulat", ""], kept: ["Păstrat (modificat între timp)", ""],
  approved: ["Adăugat de conducere", "badge-ok"], dismissed: ["Respins", ""],
};
const WA_RUN = { running: "în curs", done: "terminată", partial: "terminată parțial", failed: "eșuată", no_ai: "fără AI configurat" };
let waPoll = null;

async function loadWaScan(pane) {
  clearTimeout(waPoll);
  if (!pane.dataset.rendered) pane.innerHTML = loadingHtml();
  let d;
  try { d = await api.get("/api/admin/wa-scan"); } catch (e) { pane.innerHTML = errorHtml(e); return; }
  pane.dataset.rendered = "1";
  const r = d.last_run;
  const runLine = r ? `Ultima rulare: <strong>${fmtDateTime(r.started_at)}</strong> (${r.mode === "auto" ? "automată" : "manuală"}) - ${esc(WA_RUN[r.status] || r.status)}.
      ${r.status === "running" ? "" : `${r.groups_new} ${r.groups_new === 1 ? "grup cu mesaje noi" : "grupuri cu mesaje noi"}, ${r.groups_scanned} citite cu AI, ${r.items_added} adăugate, ${r.items_proposed} propuneri${r.groups_failed ? `, <span class="stats-warn">${r.groups_failed} eșuate (se reîncearcă)</span>` : ""}.`}
      ${r.note ? `<span class="muted">${esc(r.note)}</span>` : ""}` : "Nicio rulare încă.";
  const nights = new Map();
  const shown = decidedWaItems(d.items); // proposals waiting for a decision are under „De aprobat”
  for (const it of shown) {
    const k = it.created_at.slice(0, 10);
    if (!nights.has(k)) nights.set(k, []);
    nights.get(k).push(it);
  }
  const blocked = !d.enabled ? "Citirea e oprită (WA_SCAN_ENABLED)." : !d.ai_configured ? "Asistentul AI nu e configurat." : "";
  pane.innerHTML = `
    <div class="card">
      <h2>Din grupuri, peste noapte</h2>
      <p class="muted small">În fiecare noapte, în jurul orei ${esc(d.run_at)}, AI-ul citește mesajele noi din grupurile urmărite și adaugă ce e clar și complet (evenimente, taskuri, linkuri, contacte STEM, sponsori potențiali). Ce e nesigur apare mai jos ca propunere. Sursa e scrisă pe fiecare element. Nu trimite nimic în grupuri.</p>
      <p class="wa-scan-run">${runLine}</p>
      <p class="muted small">Ce așteaptă decizia ta apare sus, la „De aprobat”.</p>
      <button class="btn" id="wa-scan-run" ${r && r.running || blocked ? "disabled" : ""}>${r && r.running ? "Se citește…" : "Rulează acum"}</button>
      ${blocked ? `<span class="muted small"> ${esc(blocked)}</span>` : ""}
    </div>
    ${shown.length ? [...nights.entries()].map(([day, items]) => `
      <div class="card wa-scan-night"><h3>${esc(fmtDate(day))}</h3><div class="list">${items.map(waItemHtml).join("")}</div></div>`).join("")
      : `<div class="card">${emptyHtml("Nimic adăugat automat în ultimele 14 zile.")}</div>`}`;

  if (r && r.running) waPoll = setTimeout(() => { if (pane.isConnected) loadWaScan(pane); }, 4000);

  pane.querySelector("#wa-scan-run")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try { await api.post("/api/admin/wa-scan/run", {}); toast("Citirea a pornit", "success"); }
    catch (err) { toast(err.message, "error"); }
    loadWaScan(pane);
  });
  wireWaActions(pane);
}

// Approve / dismiss / undo buttons of the night reading's items (in „De aprobat” and in the night tab): decide, then reload both.
function wireWaActions(root) {
  root.querySelectorAll("[data-wa-act]").forEach((btn) => btn.addEventListener("click", async () => {
    const row = btn.closest("[data-wa-id]");
    const id = row.dataset.waId, act = btn.dataset.waAct;
    if (act === "undo" && !(await confirmDialog("Anulezi? Elementul adăugat automat se șterge din platformă (dacă nu l-a modificat nimeni între timp)."))) return;
    const body = act === "approve" ? { date: row.querySelector("[data-wa-date]")?.value || undefined, time: row.querySelector("[data-wa-time]")?.value || undefined } : {};
    btn.disabled = true;
    try {
      const res = await api.post(`/api/admin/wa-scan/items/${id}/${act}`, body);
      if (act === "undo") toast(res.message, res.ok ? "success" : "error");
      else toast(act === "approve" ? "Adăugat" : "Respins", "success");
    } catch (err) { toast(err.message, "error"); }
    adminRefresh();
  }));
}

function waItemHtml(it) {
  const [label, cls] = WA_STATUS[it.status] || [it.status, ""];
  return `<div class="list-item wa-scan-item" data-wa-id="${it.id}">
    <div class="list-item-main">
      <span class="muted small">${esc(it.kind_label)}</span>
      <strong>${esc(it.title)}</strong>
      ${it.summary ? `<span class="muted small">${esc(it.summary)}</span>` : ""}
      <span class="muted small">din grupul ${esc(it.group_name || "?")}, ${esc(fmtDate(it.source_date))}</span>
      ${it.reason ? `<span class="small">De ce e doar propunere: ${esc(it.reason)}.</span>` : ""}
      ${it.note ? `<span class="small">${esc(it.note)}</span>` : ""}
      ${it.needs ? `<span class="wa-scan-complete">${it.needs.date ? `<label class="field-label">Data<input class="input input-small" type="date" data-wa-date></label>` : ""}${it.needs.time ? `<label class="field-label">Ora<input class="input input-small" type="time" data-wa-time></label>` : ""}</span>` : ""}
    </div>
    <div class="list-item-meta">
      <span class="badge ${cls}">${esc(label)}</span>
      ${it.link ? `<a class="btn btn-small btn-ghost" href="${esc(it.link)}" data-link>Vezi elementul</a>` : ""}
      ${it.can_undo ? `<button class="btn btn-small btn-ghost" data-wa-act="undo">Anulează</button>` : ""}
      ${it.can_decide ? `<button class="btn btn-small" data-wa-act="approve">Adaugă</button><button class="btn btn-small btn-ghost" data-wa-act="dismiss">Renunță</button>` : ""}
    </div>
  </div>`;
}

async function loadGroups(pane) {
  pane.innerHTML = loadingHtml();
  try {
    // Gateway down: the server says so (gateway_error) and still sends the groups already known.
    const { groups, gateway_error: gatewayError } = await api.get("/api/wa-groups/overview");
    pane.innerHTML = (gatewayError ? `<div class="state state-error" role="alert"><p>${esc(gatewayError)}</p><button class="btn btn-ghost" data-retry-groups>Reîncearcă</button></div>` : "") + (groups.length ? `<div class="card"><div class="list">${groups.map((g) => `
      <div class="list-item wa-group-item" data-group-id="${esc(g.group_id)}">
        <div class="list-item-main"><strong>${esc(g.name || g.group_id)}</strong></div>
        <div class="list-item-meta">
          <label class="switch"><input type="checkbox" data-tracked-toggle ${g.tracked ? "checked" : ""}><span class="switch-slider"></span></label>
          <span class="muted small">${g.tracked ? "urmărit" : "neurmărit"}</span>
        </div>
        <div class="list-item-meta wa-group-invite">
          <input class="input input-small" data-invite-link aria-label="Link invitație manual (https://chat.whatsapp.com/...)" placeholder="Link invitație manual (https://chat.whatsapp.com/...)" value="${esc(g.invite_link || "")}">
          <button class="btn btn-small btn-ghost" data-save-invite>Salvează link</button>
        </div>
      </div>`).join("")}</div></div>` : gatewayError ? "" : emptyHtml("Niciun grup înregistrat încă."));
    pane.querySelector("[data-retry-groups]")?.addEventListener("click", () => loadGroups(pane));
    pane.querySelectorAll("[data-tracked-toggle]").forEach((cb) => {
      cb.addEventListener("change", async () => {
        const groupId = cb.closest("[data-group-id]").dataset.groupId;
        cb.disabled = true;
        try {
          await api.post(`/api/wa-groups/${encodeURIComponent(groupId)}/tracked`, { tracked: cb.checked });
          toast("Grup actualizat", "success");
          cb.closest(".list-item").querySelector(".muted").textContent = cb.checked ? "urmărit" : "neurmărit";
        } catch (e) { cb.checked = !cb.checked; toast(e.message, "error"); }
        finally { cb.disabled = false; }
      });
    });
    pane.querySelectorAll("[data-save-invite]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const item = btn.closest("[data-group-id]");
        const groupId = item.dataset.groupId;
        const link = item.querySelector("[data-invite-link]").value.trim();
        btn.disabled = true;
        try {
          await api.post(`/api/wa-groups/${encodeURIComponent(groupId)}/invite-link`, { link });
          toast("Link de invitație salvat", "success");
        } catch (e) { toast(e.message, "error"); }
        finally { btn.disabled = false; }
      });
    });
  } catch (e) { pane.innerHTML = errorHtml(e); }
}

const FLAG_CATEGORY_LABELS = {
  off_topic: "În afara scopului",
  periculos: "Cerere periculoasă",
  date_personale: "Date personale",
  injectie: "Injecție de instrucțiuni",
  criza: "Criză",
  limita: "Limită atinsă",
};

async function loadAiUsage(pane) {
  pane.innerHTML = loadingHtml();
  try {
    const [data, byMember, flags] = await Promise.all([
      api.get("/api/admin/ai-usage"),
      api.get("/api/admin/ai-usage/by-member?days=7"),
      api.get("/api/admin/ai-flags?days=7"),
    ]);
    pane.innerHTML = `
      <div class="card">
        <h2>Totaluri</h2>
        <div class="stats">
          <div class="stat"><span class="stat-value">${data.totals.calls || 0}</span><span class="stat-label">Apeluri</span></div>
          <div class="stat"><span class="stat-value">${data.totals.input_tokens || 0}</span><span class="stat-label">Input tokeni</span></div>
          <div class="stat"><span class="stat-value">${data.totals.output_tokens || 0}</span><span class="stat-label">Output tokeni</span></div>
          <div class="stat"><span class="stat-value">$${(data.totals.cost_usd || 0).toFixed(2)}</span><span class="stat-label">Cost estimat</span></div>
        </div>
      </div>

      <div class="card">
        <h2>Consum per membru (ultimele 7 zile)</h2>
        ${byMember.length ? `<div class="table-scroll"><table class="data-table">
          <thead><tr><th>Membru</th><th>Apeluri azi</th><th>Apeluri 7 zile</th><th>Tokeni 7 zile</th><th>Cost 7 zile</th></tr></thead>
          <tbody>${byMember.map((m) => `<tr>
            <td>${esc(m.member_name)}</td><td>${m.calls_today || 0}</td><td>${m.calls_period || 0}</td>
            <td>${m.tokens_period || 0}</td><td>$${(m.cost_period || 0).toFixed(4)}</td>
          </tr>`).join("")}</tbody>
        </table></div>` : emptyHtml("Niciun apel AI în ultimele 7 zile.")}
      </div>

      <div class="card">
        <h2>Refuzuri și limite (ultimele 7 zile)</h2>
        ${flags.byCategory.length ? `<div class="stats">${flags.byCategory.map((c) => `
          <div class="stat"><span class="stat-value">${c.count}</span><span class="stat-label">${esc(FLAG_CATEGORY_LABELS[c.category] || c.category)}</span></div>
        `).join("")}</div>` : `<p class="muted">Niciun refuz sau limită atinsă.</p>`}
      </div>

      <div class="card">
        <h2>Membri care au atins limita (ultimele 7 zile)</h2>
        ${flags.limitHits.length ? `<div class="list">${flags.limitHits.map((l) => `
          <div class="list-item"><div class="list-item-main">${esc(l.member_name)} <span class="muted small">× ${l.count}</span></div></div>
        `).join("")}</div>` : `<p class="muted">Nimeni nu a atins limita.</p>`}
      </div>

      <div class="card">
        <h2>Semnale de criză (ultimele 7 zile)</h2>
        <p class="muted small">Doar număr + dată + membru — conținutul conversației NU e păstrat niciodată.</p>
        ${flags.crisisSignals.length ? `<div class="list">${flags.crisisSignals.map((s) => `
          <div class="list-item"><div class="list-item-main">${esc(s.member_name || "membru necunoscut")} — ${esc(s.channel)} <span class="muted small">${fmtDateTime(s.created_at)}</span></div></div>
        `).join("")}</div>` : `<p class="muted">Niciun semnal înregistrat.</p>`}
      </div>

      ${data.rows && data.rows.length ? `
      <div class="card"><h2>Istoric apeluri</h2><div class="table-scroll"><table class="data-table">
        <thead><tr><th>Dată</th><th>Membru</th><th>Canal</th><th>Model</th><th>Tokeni</th><th>Cost</th></tr></thead>
        <tbody>${data.rows.map((r) => `<tr>
          <td>${fmtDateTime(r.created_at)}</td><td>${esc(r.member_name || r.member_id || "")}</td>
          <td>${esc(r.channel || "")}</td><td>${esc(r.model || "")}</td>
          <td>${(r.input_tokens || 0) + (r.output_tokens || 0)}</td><td>$${(r.cost_usd || 0).toFixed(4)}</td>
        </tr>`).join("")}</tbody>
      </table></div></div>` : `<div class="card">${emptyHtml("Niciun apel AI înregistrat încă.")}</div>`}
    `;
  } catch (e) { pane.innerHTML = errorHtml(e); }
}

// Manual FTC (docs/design-ai-hardening.md §2 update): current version, last check, history +
// force-check now (LEADERS, same `ftc_manual.manage` permission the routes enforce server-side).
// Who opened another member's medical sheet (Team Leader only, Art. 41.2 / 41.4) - no content, just the access.
const AUDIT_ACTIONS = { "fisa_medicala.open": "a deschis fișa medicală a lui", "medical_destroyed": "a distrus fișa medicală (Art. 41.8) a lui", "profile.self_edit": "a modificat datele de profil ale lui",
  "budget.create": "a adăugat în buget", "budget.update": "a modificat în buget", "budget.file": "a atașat un document în buget",
  "budget.delete": "a șters din buget", "budget.plan": "a schimbat bugetul pe sezon" };
async function loadAuditLog(pane) {
  pane.innerHTML = loadingHtml();
  try {
    const rows = await api.get("/api/admin/audit-log");
    pane.innerHTML = `<div class="card"><h2>Jurnal acces date</h2>
      <p class="muted small">Fiecare deschidere a fișei medicale a altui membru (Art. 41.4) și fiecare modificare din buget. Vizibil doar Team Leader-ului.</p>
      ${rows.length ? `<div class="list">${rows.map((r) => `
        <div class="list-item"><div class="list-item-main">
          <strong>${esc(r.actor_name || `#${r.actor_id}`)}</strong>
          <span class="muted small">${esc(AUDIT_ACTIONS[r.action] || r.action)} ${esc(r.member_id ? r.member_name || `#${r.member_id}` : r.object_id ? `#${r.object_id}` : "")}${r.object_type && r.object_type.startsWith("budget") && r.detail ? ` (${esc(r.detail)})` : ""} · ${fmtDateTime(r.created_at)}</span>
        </div></div>`).join("")}</div>` : emptyHtml("Nicio intrare.")}</div>`;
  } catch (e) { pane.innerHTML = errorHtml(e); }
}

async function loadFtcManual(pane) {
  pane.innerHTML = loadingHtml();
  try {
    await renderFtcManual(pane);
  } catch (e) { pane.innerHTML = errorHtml(e); }
}

async function renderFtcManual(pane) {
  const status = await api.get("/api/ftc-docs/manual-status");
  const c = status.current;
  pane.innerHTML = `
    <div class="card">
      <h2>Versiune curentă</h2>
      ${c ? `
        <div class="stats">
          <div class="stat"><span class="stat-value">${esc(c.season || "")}</span><span class="stat-label">Sezon</span></div>
          <div class="stat"><span class="stat-value">${esc(c.version || "")}</span><span class="stat-label">Versiune</span></div>
          <div class="stat"><span class="stat-value">${fmtDateTime(c.fetched_at)}</span><span class="stat-label">Preluată la</span></div>
        </div>
        <p class="muted small">Ultima verificare: ${fmtDateTime(c.last_checked_at)} — ${esc(c.last_check_result || "")}</p>
      ` : emptyHtml("Niciun manual preluat încă.")}
      <button class="btn" id="ftc-check-now">Verifică acum</button>
    </div>
    <div class="card">
      <h2>Istoric versiuni</h2>
      ${status.history.length ? `<div class="list">${status.history.map((h) => `
        <div class="list-item">
          <div class="list-item-main">
            <strong>${esc(h.version)}</strong> <span class="muted small">${fmtDateTime(h.fetched_at)}</span>
            <p class="small">${esc(h.summary || "(fără rezumat)")}</p>
            <p class="muted small">+${h.added.length} / -${h.removed.length} / ~${h.changed.length} reguli</p>
          </div>
        </div>`).join("")}</div>` : emptyHtml("Nicio schimbare de versiune înregistrată încă.")}
    </div>`;

  pane.querySelector("#ftc-check-now").addEventListener("click", async (e) => {
    e.target.disabled = true;
    e.target.textContent = "Se verifică…";
    try {
      const result = await api.post("/api/ftc-docs/check", {});
      if (result.error) toast(result.error, "error");
      else toast(result.changed ? `Manual actualizat la ${result.version || ""}.` : "Nicio schimbare.", "success");
      await renderFtcManual(pane);
    } catch (e2) { toast(e2.message, "error"); e.target.disabled = false; e.target.textContent = "Verifică acum"; }
  });
}

// Admin → Termene (docs/design-pachet-b.md B1): the countdown deadlines shown on Acasă. TL / co-leader / heads
// (deadlines.manage on the server); a deadline has a date, or a text while the date is not announced yet.
export async function mountTermene(container) {
  container.innerHTML = `
      <div class="card">
        <h2>Termen nou</h2>
        <div class="form" id="dl-form">
          <input class="input" id="dl-title" aria-label="Titlu (ex. Etapa Regională)" placeholder="Titlu (ex. Etapa Regională)" maxlength="200">
          <label class="field-label">Data<input class="input" type="date" id="dl-date"></label>
          <input class="input" id="dl-text" aria-label="Sau, dacă data nu e anunțată: ex. ianuarie–februarie 2027" placeholder="Sau, dacă data nu e anunțată: ex. ianuarie–februarie 2027" maxlength="100">
          <button class="btn" id="dl-save">Adaugă</button>
          <div class="form-error" id="dl-error"></div>
        </div>
      </div>
      <div class="card"><h2>Termene</h2><div id="dl-list">${loadingHtml()}</div></div>`;
  const listEl = container.querySelector("#dl-list");
  const errEl = container.querySelector("#dl-error");

  async function load() {
    try {
      const rows = await api.get("/api/deadlines?all=1");
      listEl.innerHTML = rows.length ? `<div class="list">${rows.map((d) => `
        <div class="list-item" data-dl-id="${d.id}">
          <div class="list-item-main"><div><strong>${esc(d.title)}</strong>
            <div class="muted small">${d.date ? esc(d.date.split("-").reverse().join(".")) : esc(d.date_text || "dată neanunțată")} · ${esc(d.days_left != null && d.days_left < 0 ? "trecut" : d.countdown)}</div></div></div>
          <div class="list-item-meta"><button class="btn btn-small btn-ghost" data-dl-del>Șterge</button></div>
        </div>`).join("")}</div>` : emptyHtml("Niciun termen.");
      listEl.querySelectorAll("[data-dl-del]").forEach((btn) => btn.addEventListener("click", async () => {
        const id = btn.closest("[data-dl-id]").dataset.dlId;
        try { await api.del(`/api/deadlines/${id}`); toast("Termen șters", "success"); load(); }
        catch (e) { toast(e.message, "error"); }
      }));
    } catch (e) { listEl.innerHTML = errorHtml(e); }
  }

  container.querySelector("#dl-save").addEventListener("click", async () => {
    errEl.textContent = "";
    const body = {
      title: container.querySelector("#dl-title").value.trim(),
      date: container.querySelector("#dl-date").value || null,
      date_text: container.querySelector("#dl-text").value.trim() || null,
    };
    try {
      await api.post("/api/deadlines", body);
      toast("Termen adăugat", "success");
      container.querySelector("#dl-title").value = "";
      container.querySelector("#dl-date").value = "";
      container.querySelector("#dl-text").value = "";
      load();
    } catch (e) { errEl.textContent = e.message; }
  });
  await load();
}
