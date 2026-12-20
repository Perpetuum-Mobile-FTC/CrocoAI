import { api } from "../api.js";
import { esc, toast, openModal, busyOnClick, fileField, showOneTimePassword } from "../ui.js";
import { ROLE_NAMES } from "../app.js";
import { DEPT_LABELS } from "./membri-labels.js";

// Dialogs of the leaders' tools on Echipă (js/pages/echipa.js): new member, CSV/vCard import, new volunteer (onboarding).

// ─── Onboarding (Art. 14, 43) ───
export function openStartOnboardingModal(members, onSaved) {
  const buddyOptions = members.filter((m) => m.status === "activ").map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("");
  const modal = openModal(`
    <h3>Voluntar nou — pornește integrarea</h3>
    <div class="form">
      <input class="input" id="ob-first" aria-label="Prenume" placeholder="Prenume" autocomplete="off">
      <input class="input" id="ob-last" aria-label="Nume de familie" placeholder="Nume de familie" autocomplete="off">
      <input class="input" id="ob-phone" aria-label="Telefon (WhatsApp)" placeholder="Telefon (WhatsApp)">
      <select class="input" id="ob-dept" aria-label="Departament"><option value="ambele">Ambele</option><option value="tehnic">Tehnic</option><option value="non-tehnic">Non-tehnic</option></select>
      <select class="input" id="ob-buddy" aria-label="Buddy"><option value="">Fără buddy</option>${buddyOptions}</select>
      <button class="btn" id="ob-save">Pornește onboarding</button>
      <div class="form-error" id="ob-error"></div>
    </div>`);
  busyOnClick(modal.el.querySelector("#ob-save"), async () => {
    const errEl = modal.el.querySelector("#ob-error");
    errEl.textContent = "";
    const phone = modal.el.querySelector("#ob-phone").value.trim();
    const buddyId = modal.el.querySelector("#ob-buddy").value;
    try {
      await api.post("/api/onboarding", {
        first_name: modal.el.querySelector("#ob-first").value.trim(),
        last_name: modal.el.querySelector("#ob-last").value.trim(),
        phone,
        department: modal.el.querySelector("#ob-dept").value,
        buddy_id: buddyId ? Number(buddyId) : undefined,
      });
      modal.close();
      toast("Onboarding pornit — botul i-a trimis un mesaj de bun venit pe WhatsApp.", "success");
      onSaved();
    } catch (e) { errEl.textContent = e.message; }
  });
}

export function openAddMemberModal(onSaved) {
  const modal = openModal(`
    <h3>Membru nou</h3>
    <div class="form">
      <input class="input" id="am-first" aria-label="Prenume" placeholder="Prenume" autocomplete="off">
      <input class="input" id="am-last" aria-label="Nume de familie" placeholder="Nume de familie" autocomplete="off">
      <input class="input" id="am-phone" aria-label="Telefon (opțional)" placeholder="Telefon (opțional)">
      <select class="input" id="am-role" aria-label="Rol">${Object.entries(ROLE_NAMES).map(([k, v]) => `<option value="${k}" ${k === "member" ? "selected" : ""}>${v}</option>`).join("")}</select>
      <select class="input" id="am-dept" aria-label="Departament"><option value="">Departament</option>${Object.entries(DEPT_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
      <button class="btn" id="am-save">Creează membru</button>
      <div class="form-error" id="am-error"></div>
    </div>`);
  busyOnClick(modal.el.querySelector("#am-save"), async () => {
    const errEl = modal.el.querySelector("#am-error");
    errEl.textContent = "";
    const body = {
      first_name: modal.el.querySelector("#am-first").value.trim(),
      last_name: modal.el.querySelector("#am-last").value.trim(),
      phone: modal.el.querySelector("#am-phone").value.trim() || undefined,
      role: modal.el.querySelector("#am-role").value,
      department: modal.el.querySelector("#am-dept").value || undefined,
    };
    try {
      const res = await api.post("/api/admin/members", body);
      modal.close();
      onSaved();
      await showOneTimePassword({ title: "Membru creat", intro: res.name, username: res.username, password: res.password });
    } catch (e) { errEl.textContent = e.message; }
  });
}

export function openImportModal(onSaved) {
  const modal = openModal(`
    <h3>Import membri (CSV/vCard)</h3>
    <p class="muted small">Fișier CSV cu coloane: name, phone, email — sau fișier .vcf.</p>
    <div class="form">
      ${fileField("import-file", { accept: ".csv,.vcf,text/csv,text/vcard" })}
      <button class="btn" id="import-preview-btn">Previzualizare</button>
      <div class="form-error" id="import-error"></div>
    </div>
    <div id="import-preview"></div>`);

  modal.el.querySelector("#import-preview-btn").addEventListener("click", async () => {
    const errEl = modal.el.querySelector("#import-error");
    errEl.textContent = "";
    const file = modal.el.querySelector("#import-file").files[0];
    if (!file) { errEl.textContent = "Alege un fișier."; return; }
    let rows;
    try {
      const text = await file.text();
      rows = file.name.toLowerCase().endsWith(".vcf") ? parseVcf(text) : parseCsv(text);
    } catch (e) { errEl.textContent = "Nu am putut citi fișierul."; return; }
    if (!rows.length) { errEl.textContent = "Niciun rând valid găsit."; return; }
    let preview;
    try {
      preview = await api.post("/api/admin/import/preview", { rows });
    } catch (e) { errEl.textContent = e.message; return; }
    const previewEl = modal.el.querySelector("#import-preview");
    previewEl.innerHTML = `
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>Nume</th><th>Telefon</th><th>Email</th><th>Acțiune</th></tr></thead>
        <tbody>${preview.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.phone)}</td><td>${esc(r.email || "")}</td><td><span class="badge ${r.action === "skip_invalid_phone" ? "badge-danger" : ""}">${esc(r.action)}</span></td></tr>`).join("")}</tbody>
      </table></div>
      <button class="btn" id="import-confirm-btn">Confirmă importul</button>`;
    busyOnClick(previewEl.querySelector("#import-confirm-btn"), async () => {
      try {
        const results = await api.post("/api/admin/import/commit", { rows });
        const created = results.filter((r) => r.password);
        toast("Import finalizat", "success");
        onSaved();
        if (!created.length) { modal.close(); return; }
        // Temporary passwords are shown only now (never stored in clear) - the leader copies them.
        previewEl.innerHTML = `
          <p><strong>Conturi create — notează parolele acum, nu mai pot fi afișate:</strong></p>
          <div class="table-scroll"><table class="data-table">
            <thead><tr><th>Nume</th><th>Username</th><th>Parolă temporară</th></tr></thead>
            <tbody>${created.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.username)}</td><td><code>${esc(r.password)}</code></td></tr>`).join("")}</tbody>
          </table></div>
          <p class="muted small">La prima autentificare li se cere să-și schimbe parola.</p>`;
      } catch (e) { errEl.textContent = e.message; }
    });
  });
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const header = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const iName = header.indexOf("name"), iPhone = header.indexOf("phone"), iEmail = header.indexOf("email");
  return lines.slice(1).map((line) => {
    const cols = line.split(",");
    return { name: (cols[iName] || "").trim(), phone: (cols[iPhone] || "").trim(), email: (cols[iEmail] || "").trim() || undefined };
  }).filter((r) => r.name);
}
function parseVcf(text) {
  const cards = text.split(/BEGIN:VCARD/i).slice(1);
  return cards.map((card) => {
    const nameMatch = card.match(/FN:(.*)/i);
    const telMatch = card.match(/TEL[^:]*:(.*)/i);
    const emailMatch = card.match(/EMAIL[^:]*:(.*)/i);
    return {
      name: nameMatch ? nameMatch[1].trim() : "",
      phone: telMatch ? telMatch[1].trim() : "",
      email: emailMatch ? emailMatch[1].trim() : undefined,
    };
  }).filter((r) => r.name);
}
