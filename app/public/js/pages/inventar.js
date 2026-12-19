// Inventar (docs/design-inventar.md §9): Stoc + Necesar robot tabs. Rights come from the server (can_edit / can_order).
import { api } from "../api.js";
import { esc, loadingHtml, errorHtml, emptyHtml, toast, openModal, busyOnClick, confirmDialog, fileField, fmtDateTime } from "../ui.js";

export const nf = new Intl.NumberFormat("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (v, cur) => `${nf.format(v)} ${cur || "USD"}`;
export const totalsText = (totals) => Object.entries(totals || {}).map(([c, v]) => money(v, c)).join(" + ") || money(0, "USD");
export const labelOf = (list, key) => ((list || []).find((x) => x.key === key) || {}).label || key;
const COND_BADGE = { ok: "badge-ok", neverificat: "badge-warn", defect: "badge-danger" };
export const condBadge = (meta, c) => `<span class="badge ${COND_BADGE[c] || ""}">${esc(labelOf(meta.conditions, c))}</span>`;

// Catalog + meta, shared by the tabs (one request per tab mount).
export async function loadCatalog() {
  return api.get("/api/inventory");
}

export function itemOptions(items, selected, { placeholder = "— alege piesa —", allowNew = false } = {}) {
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name, "ro"));
  return `<option value="">${esc(placeholder)}</option>${allowNew ? `<option value="new">— piesă nouă (o adaug în catalog) —</option>` : ""}` +
    sorted.map((i) => `<option value="${i.id}"${Number(selected) === i.id ? " selected" : ""}>${esc(i.name)}${i.sku ? ` · ${esc(i.sku)}` : ""}</option>`).join("");
}

const fieldErr = (modal) => modal.el.querySelector(".form-error");

// ─── Stoc ─────────────────────────────────────────────────────────────────────────────────────
export async function mountInventarStoc(container) {
  const state = { q: "", category: "", inStock: false, data: null, open: new Set() };
  container.innerHTML = `
    <div class="container">
      <div class="page-header"><h1>Stoc</h1><div class="page-header-actions" id="inv-actions"></div></div>
      <div class="res-toolbar">
        <input class="input" id="inv-q" type="search" placeholder="Caută piesă, SKU, furnizor…" aria-label="Caută în inventar">
        <label class="inv-toggle"><input type="checkbox" id="inv-instock"> Doar ce avem</label>
      </div>
      <div class="res-chips" id="inv-chips"></div>
      <div id="inv-body">${loadingHtml()}</div>
    </div>`;
  const body = container.querySelector("#inv-body");
  const chips = container.querySelector("#inv-chips");
  let seq = 0;

  function itemHtml(it, d) {
    const open = state.open.has(it.id);
    const unchecked = it.stock.some((s) => s.condition === "neverificat");
    const sub = [it.sku, it.vendor, it.source !== "cumparat" ? labelOf(d.sources, it.source) : null, it.pack_size > 1 ? `pachet de ${it.pack_size}` : null]
      .filter(Boolean).map(esc).join(" · ");
    return `<div class="inv-item" data-id="${it.id}">
      <button type="button" class="inv-item-head" data-toggle="${it.id}" aria-expanded="${open}">
        <span class="inv-qty${it.total ? "" : " zero"}" title="bucăți în stoc">${esc(it.total)}</span>
        <span class="inv-main"><strong>${esc(it.name)}</strong><span class="res-meta">${sub}</span></span>
        ${unchecked ? `<span class="badge badge-warn">neverificat</span>` : ""}
      </button>
      ${open ? detailHtml(it, d) : ""}
    </div>`;
  }

  function detailHtml(it, d) {
    const entries = it.stock.length ? it.stock.map((s) => `
      <div class="inv-entry" data-stock="${s.id}">
        <div class="inv-entry-main"><strong>${esc(s.quantity)} buc.</strong> ${condBadge(d, s.condition)}
          <span class="muted small">${s.location ? esc(s.location) : "fără locație"}</span>
          ${s.notes ? `<div class="muted small">${esc(s.notes)}</div>` : ""}</div>
        ${d.can_edit ? `<div class="inv-entry-actions">
          <button class="btn btn-ghost btn-small inv-step" data-step="-1" aria-label="Scade o bucată">−</button>
          <button class="btn btn-ghost btn-small inv-step" data-step="1" aria-label="Adaugă o bucată">+</button>
          <button class="btn btn-ghost btn-small" data-edit-stock="${s.id}">Editează</button></div>` : ""}
      </div>`).join("") : `<p class="muted small">Nimic în stoc.</p>`;
    return `<div class="inv-detail">
      ${it.has_photo ? `<img class="inv-photo" src="/api/inventory/items/${it.id}/photo?v=${encodeURIComponent(it.updated_at)}" alt="${esc(it.name)}" loading="lazy">` : ""}
      ${entries}
      ${it.price != null ? `<p class="muted small">Preț: ${money(it.price, it.currency)}${it.pack_size > 1 ? ` / pachet de ${it.pack_size}` : ""}</p>` : ""}
      ${it.notes ? `<p class="muted small">${esc(it.notes)}</p>` : ""}
      ${it.url ? `<p class="small"><a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">Pagina produsului ↗</a></p>` : ""}
      <div class="inv-detail-actions">
        ${d.can_edit ? `<button class="btn btn-small" data-add-stock="${it.id}">+ Stoc</button>` : ""}
        <button class="btn btn-ghost btn-small" data-log="${it.id}">Istoric</button>
        ${d.can_edit ? `<button class="btn btn-ghost btn-small" data-edit-item="${it.id}">Editează piesa</button>
          <button class="btn btn-ghost btn-small" data-photo="${it.id}">${it.has_photo ? "Schimbă poza" : "Adaugă poză"}</button>` : ""}
      </div>
    </div>`;
  }

  function render() {
    const d = state.data;
    chips.innerHTML = [{ key: "", label: "Toate" }, ...d.categories].map((c) =>
      `<button class="res-chip${c.key === state.category ? " active" : ""}" data-cat="${esc(c.key)}">${esc(c.label)}</button>`).join("");
    container.querySelector("#inv-actions").innerHTML = d.can_edit ? `<a class="btn btn-ghost" href="/inventar?tab=din-poza" data-link>Adaugă din poză</a><button class="btn" id="inv-new">+ Piesă nouă</button>` : "";
    if (!d.items.length) { body.innerHTML = emptyHtml(state.q ? `Nicio piesă pentru „${state.q}”.` : "Nicio piesă aici."); return; }
    const groups = d.categories.map((c) => ({ c, items: d.items.filter((i) => i.category === c.key) })).filter((g) => g.items.length);
    body.innerHTML = groups.map((g) => `<section class="res-group"><h2>${esc(g.c.label)} <span class="muted small">(${g.items.length})</span></h2>
      ${g.items.map((i) => itemHtml(i, d)).join("")}</section>`).join("");
  }

  async function load({ spinner = true } = {}) {
    const my = ++seq;
    if (spinner) body.innerHTML = loadingHtml();
    try {
      const qs = new URLSearchParams();
      if (state.q) qs.set("q", state.q);
      if (state.category) qs.set("category", state.category);
      if (state.inStock) qs.set("in_stock", "1");
      const d = await api.get(`/api/inventory?${qs}`);
      if (my !== seq) return;
      state.data = d;
      render();
    } catch (e) {
      if (my !== seq) return;
      body.innerHTML = errorHtml(e);
      body.querySelector("[data-retry]")?.addEventListener("click", () => load());
    }
  }
  const reload = () => load({ spinner: false });
  const item = (id) => state.data.items.find((i) => i.id === Number(id));
  const stockEntry = (id) => state.data.items.flatMap((i) => i.stock).find((s) => s.id === Number(id));

  let timer = null;
  container.querySelector("#inv-q").addEventListener("input", (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.q = e.target.value.trim(); reload(); }, 300);
  });
  container.querySelector("#inv-instock").addEventListener("change", (e) => { state.inStock = e.target.checked; reload(); });
  chips.addEventListener("click", (e) => {
    const b = e.target.closest("[data-cat]");
    if (b) { state.category = b.dataset.cat; reload(); }
  });
  container.querySelector("#inv-actions").addEventListener("click", (e) => {
    if (e.target.closest("#inv-new")) itemForm(state.data, null, reload);
  });
  body.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-toggle]");
    if (t) {
      const id = Number(t.dataset.toggle);
      if (state.open.has(id)) state.open.delete(id); else state.open.add(id);
      render();
      return;
    }
    const step = e.target.closest("[data-step]");
    if (step) {
      const s = stockEntry(step.closest("[data-stock]").dataset.stock);
      const q = s.quantity + Number(step.dataset.step);
      if (q < 0) return;
      step.disabled = true;
      try { await api.put(`/api/inventory/stock/${s.id}`, { quantity: q, reason: "Ajustare rapidă" }); await reload(); }
      catch (err) { toast(err.message, "error"); step.disabled = false; }
      return;
    }
    const es = e.target.closest("[data-edit-stock]");
    if (es) return stockForm(state.data, null, stockEntry(es.dataset.editStock), reload);
    const as = e.target.closest("[data-add-stock]");
    if (as) return stockForm(state.data, item(as.dataset.addStock), null, reload);
    const lg = e.target.closest("[data-log]");
    if (lg) return showLog(item(lg.dataset.log));
    const ei = e.target.closest("[data-edit-item]");
    if (ei) return itemForm(state.data, item(ei.dataset.editItem), reload);
    const ph = e.target.closest("[data-photo]");
    if (ph) return photoForm(item(ph.dataset.photo), reload);
  });

  await load();
}

export function itemForm(meta, it, onDone) {
  const opt = (list, cur) => list.map((x) => `<option value="${esc(x.key)}"${x.key === cur ? " selected" : ""}>${esc(x.label)}</option>`).join("");
  const v = it || { category: "altele", source: "cumparat", pack_size: 1, currency: "USD" };
  const modal = openModal(`
    <h3>${it ? "Editează piesa" : "Piesă nouă în catalog"}</h3>
    <div class="form">
      <label class="field-label">Nume<input class="input" id="if-name" maxlength="200" value="${esc(v.name || "")}"></label>
      <div class="inv-form-row">
        <label class="field-label">SKU<input class="input" id="if-sku" maxlength="60" value="${esc(v.sku || "")}"></label>
        <label class="field-label">Furnizor<input class="input" id="if-vendor" maxlength="80" value="${esc(v.vendor || "")}"></label>
      </div>
      <div class="inv-form-row">
        <label class="field-label">Categorie<select class="input" id="if-cat">${opt(meta.categories, v.category)}</select></label>
        <label class="field-label">Tip<select class="input" id="if-source">${opt(meta.sources, v.source)}</select></label>
      </div>
      <div class="inv-form-row">
        <label class="field-label">Bucăți pe pachet<input class="input" id="if-pack" type="number" min="1" inputmode="numeric" value="${esc(v.pack_size)}"></label>
        <label class="field-label">Preț / pachet<input class="input" id="if-price" type="number" min="0" step="0.01" inputmode="decimal" value="${v.price == null ? "" : esc(v.price)}"></label>
        <label class="field-label">Monedă<select class="input" id="if-cur">${meta.currencies.map((c) => `<option${c === v.currency ? " selected" : ""}>${c}</option>`).join("")}</select></label>
      </div>
      <label class="field-label">Material<input class="input" id="if-mat" maxlength="80" value="${esc(v.material || "")}"></label>
      <label class="field-label">Link produs<input class="input" id="if-url" type="url" placeholder="https://…" value="${esc(v.url || "")}"></label>
      <label class="field-label">Note<textarea class="input" id="if-notes" rows="2" maxlength="2000">${esc(v.notes || "")}</textarea></label>
      <div class="form-error" role="alert"></div>
      <div class="modal-actions">
        ${it ? `<button type="button" class="btn btn-ghost" id="if-del">Șterge</button>` : ""}
        <button type="button" class="btn btn-ghost" id="if-cancel">Anulează</button><button type="button" class="btn" id="if-save">Salvează</button>
      </div>
    </div>`);
  const $ = (s) => modal.el.querySelector(s);
  $("#if-cancel").addEventListener("click", () => modal.close());
  $("#if-del")?.addEventListener("click", async () => {
    if (!(await confirmDialog(`Ștergi „${it.name}” din catalog?`, { danger: true }))) return;
    try { await api.del(`/api/inventory/items/${it.id}`); toast("Piesa a fost ștearsă.", "success"); modal.close(); onDone(); }
    catch (e) { fieldErr(modal).textContent = e.message; }
  });
  busyOnClick($("#if-save"), async () => {
    const body = {
      name: $("#if-name").value, sku: $("#if-sku").value, vendor: $("#if-vendor").value, category: $("#if-cat").value,
      source: $("#if-source").value, pack_size: $("#if-pack").value, price: $("#if-price").value, currency: $("#if-cur").value,
      material: $("#if-mat").value, url: $("#if-url").value, notes: $("#if-notes").value,
    };
    try {
      if (it) await api.put(`/api/inventory/items/${it.id}`, body);
      else await api.post("/api/inventory/items", body);
      toast("Piesa a fost salvată.", "success");
      modal.close();
      onDone();
    } catch (e) { fieldErr(modal).textContent = e.message; }
  });
}

function stockForm(meta, it, entry, onDone) {
  const v = entry || { quantity: 1, condition: "ok", location: "", notes: "" };
  const modal = openModal(`
    <h3>${entry ? "Editează stocul" : `Adaugă în stoc: ${esc(it.name)}`}</h3>
    <div class="form">
      <div class="inv-form-row">
        <label class="field-label">Cantitate (bucăți)<input class="input" id="sf-q" type="number" min="${entry ? 0 : 1}" inputmode="numeric" value="${esc(v.quantity)}"></label>
        <label class="field-label">Stare<select class="input" id="sf-cond">${meta.conditions.map((c) => `<option value="${c.key}"${c.key === v.condition ? " selected" : ""}>${esc(c.label)}</option>`).join("")}</select></label>
      </div>
      <label class="field-label">Locație (cutie / raft)<input class="input" id="sf-loc" maxlength="120" value="${esc(v.location || "")}"></label>
      <label class="field-label">Note<input class="input" id="sf-notes" maxlength="1000" value="${esc(v.notes || "")}"></label>
      <label class="field-label">Motivul schimbării (intră în istoric)<input class="input" id="sf-reason" maxlength="300" placeholder="${entry ? "ex. numărat la inventar" : "ex. găsit în cutia veche"}"></label>
      <div class="form-error" role="alert"></div>
      <div class="modal-actions">
        ${entry ? `<button type="button" class="btn btn-ghost" id="sf-del">Șterge intrarea</button>` : ""}
        <button type="button" class="btn btn-ghost" id="sf-cancel">Anulează</button><button type="button" class="btn" id="sf-save">Salvează</button>
      </div>
    </div>`);
  const $ = (s) => modal.el.querySelector(s);
  $("#sf-cancel").addEventListener("click", () => modal.close());
  $("#sf-del")?.addEventListener("click", async () => {
    if (!(await confirmDialog(`Ștergi intrarea de ${entry.quantity} buc.? Rămâne în istoric.`, { danger: true }))) return;
    try { await api.del(`/api/inventory/stock/${entry.id}`, { reason: $("#sf-reason").value }); modal.close(); onDone(); }
    catch (e) { fieldErr(modal).textContent = e.message; }
  });
  busyOnClick($("#sf-save"), async () => {
    const body = { quantity: $("#sf-q").value, condition: $("#sf-cond").value, location: $("#sf-loc").value, notes: $("#sf-notes").value, reason: $("#sf-reason").value };
    try {
      if (entry) await api.put(`/api/inventory/stock/${entry.id}`, body);
      else await api.post(`/api/inventory/items/${it.id}/stock`, body);
      toast("Stocul a fost salvat.", "success");
      modal.close();
      onDone();
    } catch (e) { fieldErr(modal).textContent = e.message; }
  });
}

async function showLog(it) {
  const modal = openModal(`<h3>Istoric: ${esc(it.name)}</h3><div id="lg-body">${loadingHtml()}</div>`);
  const box = modal.el.querySelector("#lg-body");
  try {
    const { log } = await api.get(`/api/inventory/items/${it.id}/log`);
    box.innerHTML = log.length ? `<div class="list">${log.map((l) => `
      <div class="list-item"><div class="list-item-main"><strong class="${l.delta < 0 ? "inv-neg" : "inv-pos"}">${l.delta > 0 ? "+" : ""}${esc(l.delta)}</strong>
        <span>${esc(l.reason || "")}<br><span class="muted small">${esc(l.actor_name || "import")} · ${esc(fmtDateTime(l.created_at))}</span></span></div></div>`).join("")}</div>`
      : emptyHtml("Nicio schimbare încă.");
  } catch (e) { box.innerHTML = errorHtml(e); }
}

function photoForm(it, onDone) {
  const modal = openModal(`<h3>Poza piesei: ${esc(it.name)}</h3>
    <div class="form">${fileField("pf-file", { accept: "image/*", label: "Alege poza" })}
      <div class="form-error" role="alert"></div>
      <div class="modal-actions"><button type="button" class="btn btn-ghost" id="pf-cancel">Anulează</button><button type="button" class="btn" id="pf-save">Încarcă</button></div></div>`);
  const $ = (s) => modal.el.querySelector(s);
  $("#pf-cancel").addEventListener("click", () => modal.close());
  busyOnClick($("#pf-save"), async () => {
    const f = $("#pf-file").files[0];
    if (!f) { fieldErr(modal).textContent = "Alege o poză."; return; }
    const fd = new FormData();
    fd.append("photo", f);
    try { await api.upload(`/api/inventory/items/${it.id}/photo`, fd); modal.close(); onDone(); }
    catch (e) { fieldErr(modal).textContent = e.message; }
  });
}

// ─── Necesar robot (BOM) ──────────────────────────────────────────────────────────────────────
export async function mountInventarNecesar(container) {
  const state = { robot: new URLSearchParams(location.search).get("robot") || "", data: null, catalog: null };
  container.innerHTML = `<div class="container"><div class="page-header"><h1>Necesar robot</h1><div class="page-header-actions" id="bom-actions"></div></div>
    <div id="bom-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#bom-body");
  const actions = container.querySelector("#bom-actions");

  function lineBought(b, d) {
    const status = b.needs_check ? `<span class="badge badge-warn">de verificat</span>`
      : b.missing ? `<span class="badge badge-danger">lipsesc ${esc(b.missing)}</span>` : `<span class="badge badge-ok">acoperit</span>`;
    return `<div class="inv-row" data-bom="${b.id}">
      <div class="inv-main"><strong>${esc(b.item.name)}</strong>
        <span class="res-meta">${b.item.sku ? `${esc(b.item.sku)} · ` : ""}necesar ${esc(b.quantity)} · avem ${esc(b.usable)}${b.total !== b.usable ? ` (+${esc(b.total - b.usable)} defecte)` : ""}</span>
        ${b.needs_check && b.check_note ? `<span class="muted small">${esc(b.check_note)}</span>` : ""}</div>
      <div class="inv-row-side">${status}${d.can_edit ? `<button class="btn btn-ghost btn-small" data-edit-bom="${b.id}">Editează</button>` : ""}</div>
    </div>`;
  }

  function lineFab(b, d) {
    const select = d.can_edit
      ? `<select class="input inv-status" data-fab="${b.id}" aria-label="Stare fabricare ${esc(b.item.name)}">${d.fab_statuses.map((s) => `<option value="${s.key}"${s.key === b.fab_status ? " selected" : ""}>${esc(s.label)}</option>`).join("")}</select>`
      : `<span class="badge">${esc(labelOf(d.fab_statuses, b.fab_status))}</span>`;
    return `<div class="inv-row" data-bom="${b.id}">
      <div class="inv-main"><strong>${esc(b.quantity)} × ${esc(b.item.name)}</strong>
        <span class="res-meta">${[b.item.material, b.item.notes].filter(Boolean).map(esc).join(" · ")}</span></div>
      <div class="inv-row-side">${select}${d.can_edit ? `<button class="btn btn-ghost btn-small" data-edit-bom="${b.id}">Editează</button>` : ""}</div>
    </div>`;
  }

  // Missing first, then „de verificat”, then covered (the server sorts by name inside each group).
  const rank = (b) => (b.needs_check ? 1 : b.missing ? 0 : 2);

  function render() {
    const d = state.data;
    actions.innerHTML = `${d.robots.length > 1 ? `<select class="input" id="bom-robot" aria-label="Versiunea robotului">${d.robots.map((r) => `<option${r === d.robot ? " selected" : ""}>${esc(r)}</option>`).join("")}</select>` : `<span class="badge">Robot ${esc(d.robot)}</span>`}
      ${d.can_edit ? `<button class="btn" id="bom-add">+ Piesă în necesar</button>` : ""}`;
    const missing = d.bought.filter((b) => b.missing && !b.needs_check).length;
    const toFab = d.fabricated.filter((b) => b.fab_status === "de_fabricat").length;
    const bySource = d.sources.filter((s) => s.key !== "cumparat").map((s) => ({ s, rows: d.fabricated.filter((b) => b.item.source === s.key) })).filter((g) => g.rows.length);
    body.innerHTML = `
      <div class="card inv-summary"><p><strong>${d.bought.length}</strong> piese cumpărate (${missing} lipsesc) · <strong>${d.fabricated.length}</strong> fabricate (${toFab} de fabricat).
        <a href="/inventar?tab=de-cumparat" data-link>Vezi ce trebuie cumpărat →</a></p></div>
      <section class="res-group"><h2>Cumpărate</h2>${d.bought.length ? [...d.bought].sort((a, b) => rank(a) - rank(b)).map((b) => lineBought(b, d)).join("") : emptyHtml("Nicio piesă cumpărată în necesar.")}</section>
      ${bySource.map((g) => `<section class="res-group"><h2>${esc(g.s.label)}</h2>${g.rows.map((b) => lineFab(b, d)).join("")}</section>`).join("")}`;
  }

  async function load() {
    try {
      const qs = state.robot ? `?robot=${encodeURIComponent(state.robot)}` : "";
      const [d, cat] = await Promise.all([api.get(`/api/inventory/bom${qs}`), state.catalog ? null : loadCatalog()]);
      if (cat) state.catalog = cat;
      state.data = { ...d, fab_statuses: state.catalog.fab_statuses, sources: state.catalog.sources };
      render();
    } catch (e) {
      body.innerHTML = errorHtml(e);
      body.querySelector("[data-retry]")?.addEventListener("click", () => load());
    }
  }
  const row = (id) => [...state.data.bought, ...state.data.fabricated].find((b) => b.id === Number(id));

  actions.addEventListener("change", (e) => {
    if (e.target.id === "bom-robot") { state.robot = e.target.value; load(); }
  });
  actions.addEventListener("click", (e) => {
    if (e.target.closest("#bom-add")) bomForm(null);
  });
  body.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-fab]");
    if (!sel) return;
    try { await api.put(`/api/inventory/bom/${sel.dataset.fab}`, { fab_status: sel.value }); toast("Stare salvată.", "success"); await load(); }
    catch (err) { toast(err.message, "error"); }
  });
  body.addEventListener("click", (e) => {
    const ed = e.target.closest("[data-edit-bom]");
    if (ed) bomForm(row(ed.dataset.editBom));
  });

  function bomForm(b) {
    const d = state.data;
    const modal = openModal(`
      <h3>${b ? `Necesar: ${esc(b.item.name)}` : "Adaugă o piesă în necesar"}</h3>
      <div class="form">
        ${b ? "" : `<label class="field-label">Caută<input class="input" id="bf-filter" type="search" placeholder="nume sau SKU"></label>
          <label class="field-label">Piesa<select class="input" id="bf-item">${itemOptions(state.catalog.items)}</select></label>
          <label class="field-label">Robot<input class="input" id="bf-robot" maxlength="40" value="${esc(d.robot)}"></label>`}
        <label class="field-label">Cantitate necesară (bucăți)<input class="input" id="bf-q" type="number" min="1" inputmode="numeric" value="${esc(b ? b.quantity : 1)}"></label>
        ${b && b.item.source === "cumparat" ? `<label class="inv-toggle"><input type="checkbox" id="bf-check"${b.needs_check ? " checked" : ""}> De verificat (nu intră în totalul de cumpărat)</label>
          <label class="field-label">Notă<input class="input" id="bf-note" maxlength="500" value="${esc(b.check_note || "")}"></label>` : ""}
        <div class="form-error" role="alert"></div>
        <div class="modal-actions">
          ${b ? `<button type="button" class="btn btn-ghost" id="bf-del">Scoate din necesar</button>` : ""}
          <button type="button" class="btn btn-ghost" id="bf-cancel">Anulează</button><button type="button" class="btn" id="bf-save">Salvează</button>
        </div>
      </div>`);
    const $ = (s) => modal.el.querySelector(s);
    $("#bf-cancel").addEventListener("click", () => modal.close());
    $("#bf-filter")?.addEventListener("input", (e) => {
      const q = e.target.value.trim().toLowerCase();
      $("#bf-item").innerHTML = itemOptions(state.catalog.items.filter((i) => !q || `${i.name} ${i.sku || ""}`.toLowerCase().includes(q)));
    });
    $("#bf-del")?.addEventListener("click", async () => {
      if (!(await confirmDialog(`Scoți „${b.item.name}” din necesarul robotului ${b.robot}?`, { danger: true }))) return;
      try { await api.del(`/api/inventory/bom/${b.id}`); modal.close(); load(); } catch (e) { fieldErr(modal).textContent = e.message; }
    });
    busyOnClick($("#bf-save"), async () => {
      try {
        if (b) {
          const patch = { quantity: $("#bf-q").value };
          if ($("#bf-check")) Object.assign(patch, { needs_check: $("#bf-check").checked, check_note: $("#bf-note").value });
          await api.put(`/api/inventory/bom/${b.id}`, patch);
        } else {
          if (!$("#bf-item").value) { fieldErr(modal).textContent = "Alege piesa."; return; }
          const robot = $("#bf-robot").value.trim() || d.robot;
          await api.post("/api/inventory/bom", { robot, item_id: Number($("#bf-item").value), quantity: $("#bf-q").value });
          state.robot = robot;
        }
        modal.close();
        toast("Necesarul a fost salvat.", "success");
        load();
      } catch (e) { fieldErr(modal).textContent = e.message; }
    });
  }

  await load();
}
