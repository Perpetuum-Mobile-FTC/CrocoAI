// Inventar (docs/design-inventar.md §2, §5, §9): „De cumpărat” and „Adaugă din poză” tabs.
import { api } from "../api.js";
import { esc, loadingHtml, errorHtml, emptyHtml, toast, openModal, busyOnClick, confirmDialog, fileField, fmtDateTime } from "../ui.js";
import { money, totalsText, loadCatalog, itemOptions } from "./inventar.js";

const fieldErr = (modal) => modal.el.querySelector(".form-error");

// ─── De cumpărat ──────────────────────────────────────────────────────────────────────────────
export async function mountInventarCumparat(container) {
  const state = { robot: "", data: null, meta: null };
  container.innerHTML = `<div class="container"><div class="page-header"><h1>De cumpărat</h1><div class="page-header-actions" id="sh-actions"></div></div>
    <div id="sh-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#sh-body");
  const actions = container.querySelector("#sh-actions");

  const unitOf = (l) => (l.pack_size > 1 ? `${l.packs === 1 ? "pachet" : "pachete"} × ${l.pack_size} buc.` : "buc.");
  const cost = (l) => (l.cost != null ? `<span class="inv-cost">${money(l.cost, l.currency)}</span>` : `<span class="muted small">fără preț</span>`);

  function computedHtml(l, d) {
    return `<div class="inv-row" data-line="bom-${l.bom_id}">
      <div class="inv-main"><strong>${esc(l.packs)} ${unitOf(l)} · ${esc(l.item.name)}</strong>
        <span class="res-meta">${l.item.sku ? `${esc(l.item.sku)} · ` : ""}${l.item.vendor ? `${esc(l.item.vendor)} · ` : ""}necesar ${esc(l.needed)}, avem ${esc(l.usable)}${l.on_order ? `, vin ${esc(l.on_order)}` : ""} → lipsesc ${esc(l.missing)}</span></div>
      <div class="inv-row-side">${cost(l)}${d.can_order ? `<button class="btn btn-small" data-order-item="${l.item_id}">Comandat</button>` : ""}</div>
    </div>`;
  }

  function orderHtml(o, d) {
    const qty = o.quantity != null ? `${esc(o.quantity)}${o.unit ? ` ${esc(o.unit)}` : ""} · ` : "";
    const when = o.status === "comandat" && o.ordered_at ? ` · comandat ${esc(fmtDateTime(o.ordered_at))}` : o.status === "primit" && o.received_at ? ` · primit ${esc(fmtDateTime(o.received_at))}` : "";
    const btns = !d.can_order ? "" : o.status === "de_comandat"
      ? `<button class="btn btn-small" data-status="comandat" data-order="${o.id}">Comandat</button><button class="btn btn-ghost btn-small" data-edit-order="${o.id}">Editează</button>`
      : o.status === "comandat"
        ? `<button class="btn btn-small" data-status="primit" data-order="${o.id}">Primit</button><button class="btn btn-ghost btn-small" data-status="de_comandat" data-order="${o.id}">Necomandat</button>`
        : "";
    return `<div class="inv-row" data-line="o-${o.id}">
      <div class="inv-main"><strong>${qty}${esc(o.description)}</strong>
        <span class="res-meta">${o.item && o.item.sku ? `${esc(o.item.sku)} · ` : ""}${o.notes ? esc(o.notes) : ""}${when}</span></div>
      <div class="inv-row-side">${o.status === "primit" ? `<span class="badge badge-ok">primit</span>` : cost(o)}${btns}</div>
    </div>`;
  }

  function verifyHtml(l, d) {
    return `<div class="inv-row">
      <div class="inv-main"><strong>${esc(l.item.name)}</strong>
        <span class="res-meta">${esc(l.check_note || "De verificat dacă există deja.")} Dacă lipsește: ${esc(l.packs)} ${unitOf(l)}${l.cost != null ? ` ≈ ${money(l.cost, l.currency)}` : ""}.</span></div>
      <div class="inv-row-side">${d.can_edit ? `<button class="btn btn-ghost btn-small" data-confirm-need="${l.bom_id}">E de cumpărat</button>
        <a class="btn btn-ghost btn-small" href="/inventar?tab=stoc" data-link>O avem → Stoc</a>` : ""}</div>
    </div>`;
  }

  function render() {
    const d = state.data;
    actions.innerHTML = `${d.robots.length > 1 ? `<select class="input" id="sh-robot" aria-label="Versiunea robotului">${d.robots.map((r) => `<option${r === d.robot ? " selected" : ""}>${esc(r)}</option>`).join("")}</select>` : `<span class="badge">Robot ${esc(d.robot)}</span>`}
      ${d.can_order ? `<button class="btn" id="sh-add">+ Linie manuală</button>` : ""}`;
    const computed = d.lines.filter((l) => l.kind === "calculat");
    const manual = d.lines.filter((l) => l.kind !== "calculat");
    body.innerHTML = `
      <div class="card inv-summary">
        <p class="inv-total"><strong>${esc(d.count)}</strong> poziții de comandat · <strong>~${esc(totalsText(d.totals))}</strong>${d.unpriced ? ` <span class="muted small">(+${esc(d.unpriced)} fără preț)</span>` : ""}</p>
        ${d.ordered.length ? `<p class="muted small">Comandate, încă neprimite: ${esc(d.ordered.length)} · ${esc(totalsText(d.ordered_totals))}</p>` : ""}
        <p class="muted small">Calculat din necesarul robotului minus stocul utilizabil (inclusiv „neverificat”), rotunjit la pachete.</p>
      </div>
      ${d.to_verify.length ? `<section class="res-group"><h2>De verificat <span class="muted small">(nu intră în total)</span></h2>${d.to_verify.map((l) => verifyHtml(l, d)).join("")}</section>` : ""}
      <section class="res-group"><h2>Piese</h2>${computed.length ? computed.map((l) => computedHtml(l, d)).join("") : emptyHtml("Toate piesele cumpărate din necesar sunt acoperite.")}</section>
      <section class="res-group"><h2>Consumabile și linii manuale</h2>${manual.length ? manual.map((o) => orderHtml(o, d)).join("") : emptyHtml("Nicio linie manuală.")}</section>
      ${d.ordered.length ? `<section class="res-group"><h2>Comandate</h2>${d.ordered.map((o) => orderHtml(o, d)).join("")}</section>` : ""}
      ${d.received.length ? `<details class="res-group inv-received"><summary>Primite (${esc(d.received.length)})</summary>${d.received.map((o) => orderHtml(o, d)).join("")}</details>` : ""}`;
  }

  async function load() {
    try {
      const [d, cat] = await Promise.all([api.get(`/api/inventory/shopping${state.robot ? `?robot=${encodeURIComponent(state.robot)}` : ""}`), state.meta ? null : loadCatalog()]);
      if (cat) state.meta = cat;
      state.data = d;
      render();
    } catch (e) {
      body.innerHTML = errorHtml(e);
      body.querySelector("[data-retry]")?.addEventListener("click", () => load());
    }
  }
  const order = (id) => [...state.data.lines, ...state.data.ordered].find((o) => o.kind === "comanda" && o.id === Number(id));

  actions.addEventListener("change", (e) => { if (e.target.id === "sh-robot") { state.robot = e.target.value; load(); } });
  actions.addEventListener("click", (e) => { if (e.target.closest("#sh-add")) manualForm(null); });
  body.addEventListener("click", async (e) => {
    const oi = e.target.closest("[data-order-item]");
    if (oi) return orderComputed(state.data.lines.find((l) => l.kind === "calculat" && l.item_id === Number(oi.dataset.orderItem)));
    const st = e.target.closest("[data-status]");
    if (st) return changeStatus(order(st.dataset.order), st.dataset.status);
    const eo = e.target.closest("[data-edit-order]");
    if (eo) return manualForm(order(eo.dataset.editOrder));
    const cn = e.target.closest("[data-confirm-need]");
    if (cn) {
      try { await api.put(`/api/inventory/bom/${cn.dataset.confirmNeed}`, { needs_check: false }); toast("Mutat în lista de cumpărat.", "success"); load(); }
      catch (err) { toast(err.message, "error"); }
    }
  });

  function orderComputed(l) {
    const modal = openModal(`<h3>Comandat: ${esc(l.item.name)}</h3>
      <div class="form">
        <label class="field-label">${l.pack_size > 1 ? `Pachete (de ${esc(l.pack_size)} buc.)` : "Bucăți"}<input class="input" id="oc-q" type="number" min="1" inputmode="numeric" value="${esc(l.packs)}"></label>
        <label class="field-label">Preț / ${l.pack_size > 1 ? "pachet" : "bucată"} (${esc(l.currency)})<input class="input" id="oc-price" type="number" min="0" step="0.01" inputmode="decimal" value="${l.unit_price == null ? "" : esc(l.unit_price)}"></label>
        <label class="field-label">Note (furnizor, nr. comandă)<input class="input" id="oc-notes" maxlength="1000"></label>
        <div class="form-error" role="alert"></div>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" id="oc-cancel">Anulează</button><button type="button" class="btn" id="oc-save">Marchează comandat</button></div>
      </div>`);
    const $ = (s) => modal.el.querySelector(s);
    $("#oc-cancel").addEventListener("click", () => modal.close());
    busyOnClick($("#oc-save"), async () => {
      try {
        await api.post("/api/inventory/orders", { robot: state.data.robot, item_id: l.item_id, quantity: Number($("#oc-q").value), price: $("#oc-price").value, notes: $("#oc-notes").value, status: "comandat" });
        modal.close();
        toast("Marcat ca comandat.", "success");
        load();
      } catch (e) { fieldErr(modal).textContent = e.message; }
    });
  }

  async function changeStatus(o, status) {
    if (status === "primit" && o.item_id) {
      const meta = state.meta;
      const modal = openModal(`<h3>Primit: ${esc(o.description)}</h3>
        <div class="form"><p class="muted small">Se adaugă în stoc ${esc(o.units)} bucăți.</p>
          <label class="field-label">Locație (cutie / raft)<input class="input" id="pr-loc" maxlength="120"></label>
          <label class="field-label">Stare<select class="input" id="pr-cond">${meta.conditions.map((c) => `<option value="${c.key}"${c.key === "ok" ? " selected" : ""}>${esc(c.label)}</option>`).join("")}</select></label>
          <div class="form-error" role="alert"></div>
          <div class="modal-actions"><button type="button" class="btn btn-ghost" id="pr-cancel">Anulează</button><button type="button" class="btn" id="pr-save">Adaugă în stoc</button></div></div>`);
      const $ = (s) => modal.el.querySelector(s);
      $("#pr-cancel").addEventListener("click", () => modal.close());
      busyOnClick($("#pr-save"), async () => {
        try {
          await api.put(`/api/inventory/orders/${o.id}`, { status, location: $("#pr-loc").value, condition: $("#pr-cond").value });
          modal.close();
          toast("Primit și adăugat în stoc.", "success");
          load();
        } catch (e) { fieldErr(modal).textContent = e.message; }
      });
      return;
    }
    if (status === "primit" && !(await confirmDialog(`Marchezi „${o.description}” ca primit?`))) return;
    try { await api.put(`/api/inventory/orders/${o.id}`, { status }); toast("Stare salvată.", "success"); load(); }
    catch (e) { toast(e.message, "error"); }
  }

  function manualForm(o) {
    const curs = state.meta.currencies;
    const modal = openModal(`<h3>${o ? "Editează linia" : "Linie manuală (consumabile etc.)"}</h3>
      <div class="form">
        ${o && o.item_id ? `<p><strong>${esc(o.description)}</strong></p>` : `<label class="field-label">Ce cumpărăm<input class="input" id="mf-desc" maxlength="300" value="${esc(o ? o.description : "")}"></label>`}
        <div class="inv-form-row">
          <label class="field-label">Cantitate<input class="input" id="mf-q" type="number" min="0" step="any" inputmode="decimal" value="${o && o.quantity != null ? esc(o.quantity) : ""}"></label>
          ${o && o.item_id ? "" : `<label class="field-label">Unitate<input class="input" id="mf-unit" maxlength="30" placeholder="buc., kg, role" value="${esc(o && o.unit ? o.unit : "")}"></label>`}
        </div>
        <div class="inv-form-row">
          <label class="field-label">Preț / unitate<input class="input" id="mf-price" type="number" min="0" step="0.01" inputmode="decimal" value="${o && o.unit_price != null ? esc(o.unit_price) : ""}"></label>
          <label class="field-label">Monedă<select class="input" id="mf-cur">${curs.map((c) => `<option${o && o.currency === c ? " selected" : ""}>${c}</option>`).join("")}</select></label>
        </div>
        <label class="field-label">Note<input class="input" id="mf-notes" maxlength="1000" value="${esc(o && o.notes ? o.notes : "")}"></label>
        <div class="form-error" role="alert"></div>
        <div class="modal-actions">${o ? `<button type="button" class="btn btn-ghost" id="mf-del">Șterge</button>` : ""}
          <button type="button" class="btn btn-ghost" id="mf-cancel">Anulează</button><button type="button" class="btn" id="mf-save">Salvează</button></div>
      </div>`);
    const $ = (s) => modal.el.querySelector(s);
    $("#mf-cancel").addEventListener("click", () => modal.close());
    $("#mf-del")?.addEventListener("click", async () => {
      if (!(await confirmDialog(`Ștergi „${o.description}” din listă?`, { danger: true }))) return;
      try { await api.del(`/api/inventory/orders/${o.id}`); modal.close(); load(); } catch (e) { fieldErr(modal).textContent = e.message; }
    });
    busyOnClick($("#mf-save"), async () => {
      const body = { quantity: $("#mf-q").value, price: $("#mf-price").value, currency: $("#mf-cur").value, notes: $("#mf-notes").value };
      if ($("#mf-desc")) Object.assign(body, { description: $("#mf-desc").value, unit: $("#mf-unit").value });
      try {
        if (o) await api.put(`/api/inventory/orders/${o.id}`, body);
        else await api.post("/api/inventory/orders", { ...body, robot: state.data.robot });
        modal.close();
        toast("Linia a fost salvată.", "success");
        load();
      } catch (e) { fieldErr(modal).textContent = e.message; }
    });
  }

  await load();
}

// ─── Adaugă din poză ──────────────────────────────────────────────────────────────────────────
export async function mountInventarPoza(container) {
  const state = { catalog: null, draft: null };
  container.innerHTML = `<div class="container">
    <div class="page-header"><h1>Adaugă din poză</h1></div>
    <div class="card">
      <p>Întinde piesele pe masă, fă o poză clară și trimite-o. AI-ul propune piesele și cantitățile; <strong>nimic nu intră în stoc până nu confirmi</strong>.</p>
      <p class="muted small">Și pe WhatsApp: trimite-i lui CrocoAI în privat poza cu descrierea <code>inventar cutia 3</code> (restul textului = locația).</p>
      <div class="form">
        <div class="field-label">Poza ${fileField("ph-file", { accept: "image/*", label: "Fă / alege poza" })}</div>
        <img id="ph-preview" class="inv-preview hidden" alt="Poza aleasă">
        <label class="field-label">Locație (opțional)<input class="input" id="ph-loc" maxlength="120" placeholder="ex. cutia 3, raftul de sus"></label>
        <div class="form-error" id="ph-err" role="alert"></div>
        <div class="modal-actions"><button type="button" class="btn" id="ph-go">Analizează poza</button></div>
      </div>
    </div>
    <div id="ph-draft"></div>
    <section class="res-group"><h2>Ciorne deschise</h2><div id="ph-list">${loadingHtml()}</div></section>
  </div>`;
  const $ = (s) => container.querySelector(s);
  const draftBox = $("#ph-draft");

  $("#ph-file").addEventListener("change", () => {
    const f = $("#ph-file").files[0];
    const img = $("#ph-preview");
    if (!f) { img.classList.add("hidden"); return; }
    const reader = new FileReader(); // data: URL (CSP allows data: images, not blob:)
    reader.onload = () => { img.src = reader.result; img.classList.remove("hidden"); };
    reader.readAsDataURL(f);
  });

  busyOnClick($("#ph-go"), async () => {
    const err = $("#ph-err");
    err.textContent = "";
    const f = $("#ph-file").files[0];
    if (!f) { err.textContent = "Alege o poză."; return; }
    if (f.size > 15 * 1048576) { err.textContent = "Poza depășește 15 MB."; return; }
    const fd = new FormData();
    fd.append("photo", f);
    fd.append("location", $("#ph-loc").value);
    draftBox.innerHTML = loadingHtml("Caut piesele în poză… (poate dura până la un minut)");
    try {
      const { draft } = await api.upload("/api/inventory/drafts", fd);
      await showDraft(draft);
      loadList();
    } catch (e) {
      draftBox.innerHTML = "";
      err.textContent = e.message;
    }
  });

  async function loadList() {
    const box = $("#ph-list");
    try {
      const { drafts } = await api.get("/api/inventory/drafts");
      box.innerHTML = drafts.length ? drafts.map((d) => `<div class="inv-row">
        <div class="inv-main"><strong>Ciorna #${esc(d.id)} · ${esc(d.lines.length)} linii</strong>
          <span class="res-meta">${esc(fmtDateTime(d.created_at))} · ${d.channel === "wa" ? "WhatsApp" : "web"}${d.location ? ` · ${esc(d.location)}` : ""}</span></div>
        <div class="inv-row-side"><button class="btn btn-small" data-open-draft="${d.id}">Revizuiește</button></div></div>`).join("")
        : emptyHtml("Nicio ciornă deschisă.");
    } catch (e) { box.innerHTML = errorHtml(e); }
  }
  $("#ph-list").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-open-draft]");
    if (!b) return;
    try { const { draft } = await api.get(`/api/inventory/drafts/${b.dataset.openDraft}`); await showDraft(draft); draftBox.scrollIntoView({ behavior: "smooth" }); }
    catch (err) { toast(err.message, "error"); }
  });

  async function showDraft(draft) {
    state.draft = draft;
    if (!state.catalog) state.catalog = await loadCatalog();
    const cat = state.catalog;
    if (!draft.lines.length) {
      draftBox.innerHTML = `<div class="card">${emptyHtml("N-am găsit piese în poză. Încearcă o poză mai de aproape, cu piesele întinse.")}</div>`;
      return;
    }
    draftBox.innerHTML = `<div class="card inv-draft">
      <h2>Ciorna #${esc(draft.id)} — verifică înainte de a confirma</h2>
      ${draft.lines.map((l) => `<div class="inv-draft-line" data-idx="${l.idx}">
        <label class="check-hit"><input type="checkbox" data-inc${l.item_id ? " checked" : ""} aria-label="Adaugă linia ${l.idx + 1}"></label>
        <div class="inv-draft-main">
          <div class="small">AI: „${esc(l.name)}” · încredere <span class="badge ${l.confidence < 0.6 ? "badge-warn" : "badge-ok"}">${Math.round(l.confidence * 100)}%</span>${l.note ? ` <span class="muted">${esc(l.note)}</span>` : ""}</div>
          <div class="inv-form-row">
            <select class="input" data-item aria-label="Piesa din catalog">${itemOptions(cat.items, l.item_id, { allowNew: true })}</select>
            <input class="input inv-qty-input" type="number" min="1" inputmode="numeric" data-qty value="${esc(l.quantity)}" aria-label="Bucăți">
          </div>
          <input class="input hidden" data-new-name maxlength="200" placeholder="Numele piesei noi" value="${esc(l.name)}">
        </div>
      </div>`).join("")}
      <div class="inv-form-row">
        <label class="field-label">Locație<input class="input" id="dr-loc" maxlength="120" value="${esc(draft.location || "")}"></label>
        <label class="field-label">Stare<select class="input" id="dr-cond">${cat.conditions.map((c) => `<option value="${c.key}"${c.key === "neverificat" ? " selected" : ""}>${esc(c.label)}</option>`).join("")}</select></label>
      </div>
      <div class="form-error" id="dr-err" role="alert"></div>
      <div class="modal-actions"><button type="button" class="btn btn-ghost" id="dr-cancel">Anulează ciorna</button><button type="button" class="btn" id="dr-ok">Confirmă și adaugă în stoc</button></div>
    </div>`;
    draftBox.querySelectorAll("[data-item]").forEach((sel) => sel.addEventListener("change", () => {
      sel.closest(".inv-draft-line").querySelector("[data-new-name]").classList.toggle("hidden", sel.value !== "new");
      if (sel.value) sel.closest(".inv-draft-line").querySelector("[data-inc]").checked = true;
    }));
    draftBox.querySelector("#dr-cancel").addEventListener("click", async () => {
      if (!(await confirmDialog("Anulezi ciorna? Nimic nu se adaugă în stoc.", { danger: true }))) return;
      try { await api.post(`/api/inventory/drafts/${draft.id}/cancel`); draftBox.innerHTML = ""; toast("Ciorna a fost anulată.", "success"); loadList(); }
      catch (e) { toast(e.message, "error"); }
    });
    busyOnClick(draftBox.querySelector("#dr-ok"), async () => {
      const err = draftBox.querySelector("#dr-err");
      err.textContent = "";
      const lines = [...draftBox.querySelectorAll(".inv-draft-line")].map((row) => {
        const v = row.querySelector("[data-item]").value;
        return {
          include: row.querySelector("[data-inc]").checked,
          item_id: v && v !== "new" ? Number(v) : null,
          new_name: v === "new" ? row.querySelector("[data-new-name]").value.trim() : null,
          quantity: Number(row.querySelector("[data-qty]").value),
        };
      });
      if (lines.some((l) => l.include && !l.item_id && !l.new_name)) { err.textContent = "Alege piesa pentru fiecare linie bifată (sau debifeaz-o)."; return; }
      try {
        const r = await api.post(`/api/inventory/drafts/${draft.id}/confirm`, { lines, location: draftBox.querySelector("#dr-loc").value, condition: draftBox.querySelector("#dr-cond").value });
        draftBox.innerHTML = `<div class="card"><p><strong>Adăugat în stoc:</strong> ${r.added.map((a) => `${esc(a.quantity)} × ${esc(a.name)}`).join(", ")}.</p>
          <a class="btn btn-ghost" href="/inventar?tab=stoc" data-link>Vezi stocul</a></div>`;
        state.catalog = null;
        loadList();
      } catch (e) { err.textContent = e.message; }
    });
  }

  loadList();
}

