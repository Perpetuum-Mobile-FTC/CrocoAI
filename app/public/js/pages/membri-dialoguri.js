// Dialogs of a member's card (js/pages/membri-profil.js): edit own data, change password, edit a member, remove from the team,
// add a parent/guardian, record a warning. The server decides who may do what; the buttons that open these come from the row.
import { api } from "../api.js";
import { esc, toast, openModal, confirmDialog, busyOnClick, showOneTimePassword } from "../ui.js";
import { ROLE_NAMES } from "../app.js";
import { DEPT_LABELS } from "./membri-labels.js";

// Prenume / Nume de familie for an edit form: the stored parts, or (not split yet) a guess - last word = family
// name - that the person checks before saving (the server never splits a name on its own).
function namePrefill(m) {
  if (m.first_name || m.last_name) return { first: m.first_name || "", last: m.last_name || "" };
  const words = String(m.name || "").trim().split(/\s+/).filter(Boolean);
  return words.length < 2 ? { first: words[0] || "", last: "" } : { first: words.slice(0, -1).join(" "), last: words[words.length - 1] };
}

function nameFields(prefix, m) {
  const n = namePrefill(m);
  return `<label class="field-label" for="${prefix}-first">Prenume</label>
      <input class="input" id="${prefix}-first" autocomplete="given-name" maxlength="60" value="${esc(n.first)}">
      <label class="field-label" for="${prefix}-last">Nume de familie</label>
      <input class="input" id="${prefix}-last" autocomplete="family-name" maxlength="60" value="${esc(n.last)}">
      ${m.first_name || m.last_name ? "" : `<p class="muted small">Prenumele și numele de familie sunt propuse din numele complet — verifică-le, se salvează așa.</p>`}`;
}

// „Contul meu”: the fields a member edits on themselves (server: members.updateOwn / profile.OWN_EDITABLE).
export function openEditOwnModal(m, onSaved) {
  const modal = openModal(`
    <h3>Datele mele</h3>
    <form class="form" id="own-form">
      ${nameFields("own", m)}
      <label class="field-label">Email<input class="input" type="email" id="own-email" autocomplete="email" value="${esc(m.email || "")}"></label>
      <label class="field-label">Școală<input class="input" id="own-school" value="${esc(m.school || "")}"></label>
      <label class="field-label">Clasă<input class="input" id="own-class" value="${esc(m.class || "")}"></label>
      <p class="muted small">Numele se scrie „Prenume Nume”, cu majusculă doar la început. Telefonul, data nașterii și departamentul le schimbă un lider al echipei.</p>
      <button class="btn" type="submit" id="own-save">Salvează</button>
      <div class="form-error" id="own-error" role="alert"></div>
    </form>`);
  const el = modal.el;
  el.querySelector("#own-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = el.querySelector("#own-save");
    if (btn.disabled) return;
    btn.disabled = true;
    el.querySelector("#own-error").textContent = "";
    try {
      await api.patch("/api/members/me", {
        first_name: el.querySelector("#own-first").value.trim(),
        last_name: el.querySelector("#own-last").value.trim(),
        email: el.querySelector("#own-email").value.trim(),
        school: el.querySelector("#own-school").value.trim(),
        class: el.querySelector("#own-class").value.trim(),
      });
      modal.close();
      toast("Datele au fost salvate.", "success");
      onSaved();
    } catch (err) { el.querySelector("#own-error").textContent = err.message; }
    finally { btn.disabled = false; }
  });
}

export function openChangePasswordModal(m) {
  const modal = openModal(`
    <h3>Schimbă parola</h3>
    <form class="form" id="cpw-form">
      <input type="text" autocomplete="username" value="${esc(m.username || "")}" hidden>
      <label class="field-label">Parola actuală<input class="input" type="password" id="cpw-current" autocomplete="current-password" required></label>
      <label class="field-label">Parola nouă (minim 8 caractere)<input class="input" type="password" id="cpw-new" autocomplete="new-password" minlength="8" required></label>
      <label class="field-label">Confirmă parola nouă<input class="input" type="password" id="cpw-confirm" autocomplete="new-password" required></label>
      <p class="muted small">După schimbare te conectezi din nou cu parola nouă (pe toate dispozitivele).</p>
      <button class="btn" type="submit" id="cpw-save">Schimbă parola</button>
      <div class="form-error" id="cpw-error" role="alert"></div>
    </form>`);
  const el = modal.el;
  el.querySelector("#cpw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = el.querySelector("#cpw-error");
    const current = el.querySelector("#cpw-current").value;
    const next = el.querySelector("#cpw-new").value;
    errEl.textContent = "";
    if (next !== el.querySelector("#cpw-confirm").value) { errEl.textContent = "Parolele nu coincid."; return; }
    const btn = el.querySelector("#cpw-save");
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      // The server checks the current password and the password rules (rules.passwordError).
      await api.post("/api/auth/change-password", { current_password: current, new_password: next });
      modal.close();
      toast("Parola a fost schimbată. Conectează-te cu parola nouă.", "success");
      setTimeout(() => { location.href = "/login"; }, 1500);
    } catch (err) { errEl.textContent = err.message; }
    finally { btn.disabled = false; }
  });
}

export function openGuardianModal(memberId, onSaved) {
  const modal = openModal(`
    <h3>Părinte/tutore nou</h3>
    <div class="form">
      <input class="input" id="g-name" aria-label="Nume" placeholder="Nume">
      <input class="input" id="g-relation" aria-label="Relație (ex: mamă, tată, tutore)" placeholder="Relație (ex: mamă, tată, tutore)">
      <input class="input" id="g-phone" aria-label="Telefon" placeholder="Telefon">
      <input class="input" id="g-email" aria-label="Email" placeholder="Email">
      <button class="btn" id="g-save">Salvează</button>
      <div class="form-error" id="g-error"></div>
    </div>`);
  busyOnClick(modal.el.querySelector("#g-save"), async () => {
    const errEl = modal.el.querySelector("#g-error");
    const name = modal.el.querySelector("#g-name").value.trim();
    if (!name) { errEl.textContent = "Numele e obligatoriu."; return; }
    try {
      await api.post(`/api/members/${memberId}/guardians`, {
        name,
        relation: modal.el.querySelector("#g-relation").value.trim() || undefined,
        phone: modal.el.querySelector("#g-phone").value.trim() || undefined,
        email: modal.el.querySelector("#g-email").value.trim() || undefined,
      });
      modal.close();
      onSaved();
    } catch (e) { errEl.textContent = e.message; }
  });
}

export function openWarningModal(memberId, onSaved) {
  const modal = openModal(`
    <h3>Avertisment nou (Art. 30.1)</h3>
    <div class="form">
      <select class="input" id="w-level" aria-label="Nivel avertisment">
        <option value="verbal">Avertisment verbal</option>
        <option value="scris">Avertisment scris</option>
        <option value="suspendare">Suspendare</option>
        <option value="excludere">Excludere</option>
      </select>
      <textarea class="input" id="w-reason" rows="3" aria-label="Motiv" placeholder="Motiv"></textarea>
      <button class="btn" id="w-save">Înregistrează</button>
      <div class="form-error" id="w-error"></div>
    </div>`);
  busyOnClick(modal.el.querySelector("#w-save"), async () => {
    try {
      await api.post("/api/warnings", { member_id: Number(memberId), level: modal.el.querySelector("#w-level").value, reason: modal.el.querySelector("#w-reason").value });
      modal.close();
      onSaved();
    } catch (e) { modal.el.querySelector("#w-error").textContent = e.message; }
  });
}

// Remove from the team (policy members.remove): status 'iesit' + out of the team's WhatsApp groups.
export function openRemoveMemberModal(m, onDone) {
  const modal = openModal(`
    <h3>Elimină din echipă</h3>
    <p><strong>${esc(m.name)}</strong> nu se va mai putea conecta la CrocoAI și va fi scos din toate grupurile de WhatsApp
      ale echipei. Fișa medicală se șterge (Art. 41.8). Poate fi readus mai târziu din Editează → status, dar fișa nu revine.</p>
    <div class="form">
      <input class="input" id="rm-reason" maxlength="500" aria-label="Motiv (opțional)" placeholder="Motiv (opțional)">
      <div class="modal-actions-row">
        <button class="btn btn-danger" id="rm-confirm">Elimină</button>
        <button class="btn btn-ghost" id="rm-cancel">Renunță</button>
      </div>
      <div class="form-error" id="rm-error" role="alert"></div>
    </div>`);
  modal.el.querySelector("#rm-cancel").addEventListener("click", () => modal.close());
  busyOnClick(modal.el.querySelector("#rm-confirm"), async () => {
    const errEl = modal.el.querySelector("#rm-error");
    errEl.textContent = "";
    try {
      const r = await api.post(`/api/members/${m.id}/remove`, { reason: modal.el.querySelector("#rm-reason").value.trim() || undefined });
      const failed = r.whatsapp.filter((w) => !w.ok);
      toast(failed.length ? `${m.name} a fost eliminat. Nu l-am putut scoate din: ${failed.map((w) => w.group).join(", ")}.` : `${m.name} a fost eliminat din echipă și din grupuri.`, failed.length ? "info" : "success");
      modal.close();
      onDone();
    } catch (e) { errEl.textContent = e.message; }
  });
}

export function openEditMemberModal(m, onSaved) {
  const modal = openModal(`
    <h3>Editează membru</h3>
    <div class="form">
      ${nameFields("em", m)}
      <input class="input" id="em-phone" value="${esc(m.phone || "")}" aria-label="Telefon" placeholder="Telefon">
      <input class="input" id="em-email" value="${esc(m.email || "")}" aria-label="Email" placeholder="Email">
      <select class="input" id="em-role" aria-label="Rol">${Object.entries(ROLE_NAMES).map(([k, v]) => `<option value="${k}" ${k === m.role ? "selected" : ""}>${v}</option>`).join("")}</select>
      <select class="input" id="em-dept" aria-label="Departament"><option value="">Departament</option>${Object.entries(DEPT_LABELS).map(([d, l]) => `<option value="${d}" ${m.department === d ? "selected" : ""}>${l}</option>`).join("")}</select>
      <input class="input" id="em-class" value="${esc(m.class || "")}" aria-label="Clasă" placeholder="Clasă">
      <input class="input" id="em-school" value="${esc(m.school || "")}" aria-label="Școală" placeholder="Școală">
      <input class="input" type="date" id="em-birthdate" value="${m.birthdate || ""}">
      <select class="input" id="em-status" aria-label="Status">${["activ", "pauza", "iesit", "alumni"].map((s) => `<option value="${s}" ${m.status === s ? "selected" : ""}>${s}</option>`).join("")}</select>
      <input class="input" id="em-status-reason" aria-label="Motiv schimbare status (opțional)" placeholder="Motiv schimbare status (opțional)">
      <input class="input" type="date" id="em-pause-until" aria-label="Pauză până la" placeholder="Pauză până la" value="${m.pause_until || ""}">
      <textarea class="input" id="em-notes" rows="2" aria-label="Note interne" placeholder="Note interne">${esc(m.notes || "")}</textarea>
      <div class="modal-actions-row">
        <button class="btn" id="em-save">Salvează</button>
        <button class="btn btn-ghost" id="em-reset-pw">Resetează parola</button>
      </div>
      <div class="form-error" id="em-error"></div>
    </div>`);

  busyOnClick(modal.el.querySelector("#em-save"), async () => {
    const errEl = modal.el.querySelector("#em-error");
    errEl.textContent = "";
    const body = {
      first_name: modal.el.querySelector("#em-first").value.trim(),
      last_name: modal.el.querySelector("#em-last").value.trim(),
      phone: modal.el.querySelector("#em-phone").value.trim() || undefined,
      email: modal.el.querySelector("#em-email").value.trim() || undefined,
      role: modal.el.querySelector("#em-role").value,
      department: modal.el.querySelector("#em-dept").value || undefined,
      class: modal.el.querySelector("#em-class").value.trim() || undefined,
      school: modal.el.querySelector("#em-school").value.trim() || undefined,
      birthdate: modal.el.querySelector("#em-birthdate").value || undefined,
      notes: modal.el.querySelector("#em-notes").value.trim() || undefined,
    };
    try {
      await api.put(`/api/admin/members/${m.id}`, body);
      const newStatus = modal.el.querySelector("#em-status").value;
      if (newStatus !== m.status) {
        await api.post(`/api/admin/members/${m.id}/status`, {
          status: newStatus,
          reason: modal.el.querySelector("#em-status-reason").value.trim() || undefined,
          pause_until: newStatus === "pauza" ? (modal.el.querySelector("#em-pause-until").value || undefined) : undefined,
        });
      }
      toast("Membru actualizat", "success");
      modal.close();
      onSaved();
    } catch (e) { errEl.textContent = e.message; }
  });

  busyOnClick(modal.el.querySelector("#em-reset-pw"), async () => {
    if (!(await confirmDialog("Resetezi parola acestui membru?"))) return;
    try {
      const res = await api.post(`/api/admin/members/${m.id}/reset-password`);
      await showOneTimePassword({ title: "Parolă resetată", intro: m.name, username: m.username, password: res.password });
    } catch (e) { toast(e.message, "error"); }
  });
}
