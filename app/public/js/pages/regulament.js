import { api } from "../api.js";
import { esc, loadingHtml, errorHtml, emptyHtml } from "../ui.js";

// Mirrors the server-side parser in src/services/regulament.js (chapter headings + `**Art. N — Title**`)
// so the page can build chapter navigation + per-article anchors client-side from the raw markdown.
function parseRegulament(raw) {
  const lines = raw.split("\n");
  const articles = [];
  let currentChapter = null;
  let current = null;
  for (const line of lines) {
    const chapterMatch = line.match(/^##\s+(CAPITOLUL.+)$/);
    if (chapterMatch) { currentChapter = chapterMatch[1].trim(); continue; }
    const artMatch = line.match(/^\*\*Art\.\s*(\d+)\s*[—-]\s*(.+?)\*\*\s*$/);
    if (artMatch) {
      if (current) articles.push(current);
      current = { number: parseInt(artMatch[1], 10), title: artMatch[2].trim(), chapter: currentChapter, text: "" };
      continue;
    }
    if (current) current.text += line + "\n";
  }
  if (current) articles.push(current);
  const chapters = [];
  for (const a of articles) {
    a.text = a.text.trim();
    if (!chapters.includes(a.chapter)) chapters.push(a.chapter);
  }
  return { articles, chapters };
}

function mdToHtml(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .split(/\n{2,}/).map((block) => {
      const lines = block.split("\n").filter((l) => l.trim());
      if (lines.every((l) => /^-\s/.test(l.trim()))) {
        return `<ul>${lines.map((l) => `<li>${l.trim().replace(/^-\s/, "")}</li>`).join("")}</ul>`;
      }
      return `<p>${lines.join("<br>")}</p>`;
    }).join("");
}

export async function mountRegulament(container, hash) {
  container.innerHTML = `
    <div class="container regulament-page">
      <h1>Regulament</h1>
      <div class="tabs" id="reg-tabs">
        <button class="tab-btn active" data-tab="intern">Regulament intern</button>
        <button class="tab-btn" data-tab="ftc">Manuale FTC</button>
      </div>
      <div id="tab-intern" class="tab-pane">${loadingHtml()}</div>
      <div id="tab-ftc" class="tab-pane hidden"></div>
    </div>`;
  const wrap = container.querySelector(".container");

  container.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
      container.querySelectorAll(".tab-pane").forEach((p) => p.classList.add("hidden"));
      const pane = document.getElementById(`tab-${btn.dataset.tab}`);
      pane.classList.remove("hidden");
      if (!pane.dataset.loaded) { pane.dataset.loaded = "1"; if (btn.dataset.tab === "ftc") mountFtcTab(pane); }
    });
  });

  await mountInternTab(document.getElementById("tab-intern"), wrap, hash);
}

async function mountInternTab(pane, wrap, hash) {
  let data;
  try {
    data = await api.get("/api/regulament");
  } catch (e) { pane.innerHTML = errorHtml(e); return; }

  const { articles, chapters } = parseRegulament(data.full);

  pane.innerHTML = `
    <input class="input input-wide" id="reg-search" type="search" aria-label="Caută în regulament" placeholder="Caută în regulament…">
    <div id="reg-search-results"></div>
    <div class="regulament-layout">
      <nav class="regulament-nav" id="reg-nav">
        ${chapters.map((ch) => `
          <div class="reg-chapter-group">
            <div class="reg-chapter-title">${esc(ch)}</div>
            ${articles.filter((a) => a.chapter === ch).map((a) => `<a href="/documente?tab=regulament#art-${a.number}" data-link data-art-nav="${a.number}">Art. ${a.number} — ${esc(a.title)}</a>`).join("")}
          </div>`).join("")}
      </nav>
      <div class="regulament-content" id="reg-content">
        ${articles.map((a) => `
          <section class="reg-article" id="art-${a.number}">
            <h2>Art. ${a.number} — ${esc(a.title)}</h2>
            ${mdToHtml(a.text)}
          </section>`).join("")}
      </div>
    </div>`;

  let searchTimer = null;
  document.getElementById("reg-search").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    const q = e.target.value.trim();
    searchTimer = setTimeout(() => doSearch(q), 250);
  });

  async function doSearch(q) {
    const resultsEl = document.getElementById("reg-search-results");
    if (!q) { resultsEl.innerHTML = ""; document.getElementById("reg-content").classList.remove("hidden"); return; }
    document.getElementById("reg-content").classList.add("hidden");
    resultsEl.innerHTML = loadingHtml("Se caută…");
    try {
      const results = await api.get(`/api/regulament/search?q=${encodeURIComponent(q)}`);
      resultsEl.innerHTML = results.length
        ? `<div class="card"><div class="list">${results.map((r) => `
            <a href="/documente?tab=regulament#art-${r.number}" data-link class="list-item">
              <div class="list-item-main"><strong>Art. ${r.number} — ${esc(r.title)}</strong><span class="muted small">${esc(r.chapter || "")}</span></div>
            </a>`).join("")}</div></div>`
        : emptyHtml("Niciun rezultat.");
    } catch (e) { resultsEl.innerHTML = errorHtml(e); }
  }

  function scrollToHash() {
    const h = location.hash;
    if (h && h.startsWith("#art-")) {
      const el = document.getElementById(h.slice(1));
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        wrap.querySelectorAll(".reg-article").forEach((s) => s.classList.remove("highlight"));
        el.classList.add("highlight");
      }
    }
  }
  scrollToHash();
  window.addEventListener("hashchange", scrollToHash, { once: false });
}

// "Manuale FTC" (docs/design-ai-hardening.md §2): the same reading view as the internal regulament (table of
// contents + every rule on the page), a link to the official PDF, and the search the AI tool cauta_manual_ftc uses.
const MANUAL_PDF_URL = "https://ftc-resources.firstinspires.org/ftc/game/manual";
const MANUAL_GROUPS = {
  I: "Participare și check-in (I)", E: "Siguranță și conduită la eveniment (E)", G: "Reguli de joc (G)",
  R: "Construcția robotului (R)", T: "Turneu (T)", C: "Campionat (C)", A: "Premii și portofoliu (A)",
};

// Mirrors services/ftc-pdf-extract.js sectionsFromMarkdown: `**CODE — Title**` then the text.
function parseSections(raw) {
  const out = [];
  let cur = null;
  for (const line of raw.split("\n")) {
    const m = line.match(/^\*\*([^—]+?)\s*—\s*(.+?)\*\*\s*$/);
    if (m) { if (cur) out.push(cur); cur = { code: m[1].trim(), title: m[2].trim(), text: "" }; continue; }
    if (cur) cur.text += line + "\n";
  }
  if (cur) out.push(cur);
  out.forEach((x) => { x.text = x.text.trim(); });
  return out;
}

// Manual: group by the rule letter. NpE: a heading with no dot ("1") opens a chapter.
function groupSections(doc, sections) {
  const groups = [];
  let g = null;
  for (const sec of sections) {
    let key;
    if (doc === "manual") key = (sec.code.match(/^[A-Z]+/) || ["?"])[0];
    else if (!sec.code.includes(".")) { g = { title: `${sec.code}. ${sec.title}`, items: [] }; groups.push(g); if (!sec.text) continue; }
    if (doc === "manual" && (!g || g.key !== key)) { g = { key, title: MANUAL_GROUPS[key] || `Reguli ${key}`, items: [] }; groups.push(g); }
    if (!g) { g = { title: "General", items: [] }; groups.push(g); }
    g.items.push(sec);
  }
  return groups;
}

// The manual text comes from `pdftotext -layout`: runs of spaces are where the PDF's line breaks were. Keep a
// break only before a list item ("A.", "ii.", "3.") or after a finished sentence; otherwise rejoin the line.
const LIST_ITEM = /^(?:[A-Z]|[ivx]+|\d+|[a-z])\.\s/;
function ftcTextHtml(doc, text) {
  if (doc === "npe") return mdToHtml(text);
  return text.split(/\n{2,}/).map((b) => {
    const lines = [];
    for (const piece of b.split(/\s{4,}|\n/).map((l) => l.trim()).filter(Boolean)) {
      const prev = lines[lines.length - 1];
      if (prev && !LIST_ITEM.test(piece) && !/[.:;]$/.test(prev)) lines[lines.length - 1] = `${prev} ${piece}`;
      else lines.push(piece);
    }
    return `<p>${lines.map(esc).join("<br>")}</p>`;
  }).join("");
}

const anchorId = (doc, code) => `ftc-${doc}-${code.replace(/[^A-Za-z0-9]/g, "-")}`;

async function mountFtcTab(pane) {
  pane.innerHTML = `
    <div class="filters" id="ftc-doc-tabs" role="group" aria-label="Document">
      <button type="button" class="filter-btn" data-doc="manual">Competition Manual</button>
      <button type="button" class="filter-btn" data-doc="npe">Regulament NpE</button>
    </div>
    <div class="ftc-doc-head">
      <p class="muted small" id="ftc-doc-info"></p>
      <span id="ftc-pdf-link"></span>
    </div>
    <input class="input input-wide" id="ftc-search" type="search" aria-label="Caută în manual și în regulamentul NpE" placeholder="Caută (ex. robot size, TeleOp)…">
    <div id="ftc-search-results"></div>
    <div id="ftc-doc-body">${loadingHtml()}</div>`;

  const body = pane.querySelector("#ftc-doc-body");
  const docs = {};
  let meta = null;
  let current = "manual";

  try {
    const [manual, npe, m] = await Promise.all([
      api.get("/api/ftc-docs/doc/competition-manual.md"),
      api.get("/api/ftc-docs/doc/regulament-npe.md"),
      api.get("/api/ftc-docs/manual-version").catch(() => null),
    ]);
    docs.manual = parseSections(manual.full);
    docs.npe = parseSections(npe.full);
    meta = m;
  } catch (e) { body.innerHTML = errorHtml(e); return; }

  function showDoc(doc) {
    current = doc;
    pane.querySelectorAll("#ftc-doc-tabs .filter-btn").forEach((b) => { const on = b.dataset.doc === doc; b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on)); });
    const info = pane.querySelector("#ftc-doc-info");
    const pdf = pane.querySelector("#ftc-pdf-link");
    if (doc === "manual") {
      const date = meta && meta.fetched_at ? new Date(meta.fetched_at).toLocaleDateString("ro-RO", { timeZone: "Europe/Bucharest" }) : "";
      info.textContent = meta ? `Competition Manual ${meta.season || ""} — ${meta.version || ""}${date ? `, verificat ${date}` : ""}. Text oficial, în engleză.` : "";
      const url = (meta && meta.source_url) || MANUAL_PDF_URL;
      pdf.innerHTML = `<a class="btn btn-ghost btn-small" href="${esc(url)}" target="_blank" rel="noopener">PDF oficial ↗</a>`;
    } else {
      info.textContent = "Regulamentul Programului Național FTC România 2026–2027 (Nație prin Educație).";
      pdf.innerHTML = `<a class="btn btn-ghost btn-small" href="/api/ftc-docs/regulament-npe.pdf" target="_blank" rel="noopener">PDF ↗</a>`;
    }
    const groups = groupSections(doc, docs[doc]);
    body.innerHTML = `
      <div class="regulament-layout">
        <nav class="regulament-nav" aria-label="Cuprins">
          ${groups.map((g, i) => `
            <details class="reg-chapter-group"${i === 0 ? " open" : ""}>
              <summary class="reg-chapter-title">${esc(g.title)}</summary>
              ${g.items.map((sec) => `<a href="#${anchorId(doc, sec.code)}" data-ftc-nav>${esc(sec.code)} — ${esc(sec.title)}</a>`).join("")}
            </details>`).join("")}
        </nav>
        <div class="regulament-content">
          ${groups.map((g) => g.items.map((sec) => `
            <section class="reg-article" id="${anchorId(doc, sec.code)}">
              <h2>${esc(sec.code)} — ${esc(sec.title)}</h2>
              ${ftcTextHtml(doc, sec.text)}
            </section>`).join("")).join("")}
        </div>
      </div>`;
  }

  function goTo(id) {
    const el = document.getElementById(id);
    if (!el) return;
    const navLink = body.querySelector(`a[data-ftc-nav][href="#${id}"]`);
    if (navLink) navLink.closest("details").open = true;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    body.querySelectorAll(".reg-article").forEach((s) => s.classList.remove("highlight"));
    el.classList.add("highlight");
  }

  pane.querySelectorAll("#ftc-doc-tabs .filter-btn").forEach((b) => b.addEventListener("click", () => showDoc(b.dataset.doc)));
  pane.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-ftc-nav]");
    if (!a) return;
    e.preventDefault();
    const [doc, id] = [a.dataset.doc, a.getAttribute("href").slice(1)];
    if (doc && doc !== current) showDoc(doc);
    goTo(id);
  });

  let searchTimer = null;
  pane.querySelector("#ftc-search").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    const q = e.target.value.trim();
    searchTimer = setTimeout(() => doFtcSearch(q), 250);
  });

  async function doFtcSearch(q) {
    const resultsEl = pane.querySelector("#ftc-search-results");
    if (!q) { resultsEl.innerHTML = ""; return; }
    resultsEl.innerHTML = loadingHtml("Se caută…");
    try {
      const results = await api.get(`/api/ftc-docs/search?q=${encodeURIComponent(q)}`);
      resultsEl.innerHTML = results.length
        ? `<div class="card"><div class="list">${results.map((r) => {
            const doc = /Competition Manual/.test(r.source) ? "manual" : "npe";
            return `<a href="#${anchorId(doc, r.code)}" data-ftc-nav data-doc="${doc}" class="list-item">
              <div class="list-item-main"><strong>${esc(r.code)} — ${esc(r.title)}</strong><span class="muted small">${esc(r.source)}</span></div>
            </a>`;
          }).join("")}</div></div>`
        : emptyHtml("Niciun rezultat.");
    } catch (e) { resultsEl.innerHTML = errorHtml(e); }
  }

  showDoc("manual");
}
