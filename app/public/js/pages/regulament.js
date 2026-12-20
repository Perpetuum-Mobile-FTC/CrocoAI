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

// The Markdown of the regulament: paragraphs, lists (also right after a line of text), tables, ``` blocks, bold, italic.
const inlineMd = (s) => s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
const tableCells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => inlineMd(c.trim()));
function tableHtml(lines) {
  const rows = lines.filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)).map(tableCells);
  const [head, ...rest] = rows;
  return `<div class="reg-table"><table><thead><tr>${head.map((c) => `<th scope="col">${c}</th>`).join("")}</tr></thead>
    <tbody>${rest.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
export function mdToHtml(text) {
  const out = [];
  let kind = null;
  let buf = [];
  const flush = () => {
    if (buf.length) {
      if (kind === "pre") out.push(`<pre class="reg-pre">${buf.join("\n")}</pre>`);
      else if (kind === "ul") out.push(`<ul>${buf.map((l) => `<li>${inlineMd(l.trim().replace(/^-\s+/, ""))}</li>`).join("")}</ul>`);
      else if (kind === "table") out.push(tableHtml(buf));
      else out.push(`<p>${buf.map(inlineMd).join("<br>")}</p>`);
    }
    kind = null;
    buf = [];
  };
  for (const line of esc(text).split("\n")) {
    if (/^\s*```/.test(line)) { const open = kind !== "pre"; flush(); if (open) kind = "pre"; continue; }
    if (kind === "pre") { buf.push(line); continue; }
    if (!line.trim() || /^-{3,}\s*$/.test(line)) { flush(); continue; }
    const k = /^\s*-\s/.test(line) ? "ul" : /^\s*\|.*\|\s*$/.test(line) ? "table" : "p";
    if (k !== kind) { flush(); kind = k; }
    buf.push(line);
  }
  flush();
  return out.join("");
}

// Reading page „Regulament intern” (/documente/regulament): search, chapters, one section per article. `?q=` fills the search, `#art-N`
// scrolls to (and highlights) an article; both also work when only the address changes (router onLocation, no remount).
const readHead = (title) => `<div class="read-head"><a href="/documente" data-link class="btn btn-ghost btn-small">← Documente</a></div><h1>${esc(title)}</h1>`;

export async function mountRegulament(container) {
  container.innerHTML = `<div class="container regulament-page">${readHead("Regulament intern")}<div id="reg-body">${loadingHtml()}</div></div>`;
  const wrap = container.querySelector(".container");
  const page = await mountInternBody(container.querySelector("#reg-body"), wrap);
  const cleanup = () => {};
  cleanup.onLocation = (path, search, hash) => {
    if (path !== "/documente/regulament") return false;
    if (page) page.apply(search, hash);
    return true;
  };
  return cleanup;
}

async function mountInternBody(pane, wrap) {
  let data;
  try {
    data = await api.get("/api/regulament");
  } catch (e) {
    pane.innerHTML = errorHtml(e);
    pane.querySelector("[data-retry]")?.addEventListener("click", () => mountInternBody(pane, wrap));
    return null;
  }

  const { articles, chapters } = parseRegulament(data.full);

  pane.innerHTML = `
    <input class="input input-wide" id="reg-search" type="search" aria-label="Caută în regulament" placeholder="Caută în regulament…">
    <div id="reg-search-results" role="region" aria-live="polite"></div>
    <div class="regulament-layout">
      <nav class="regulament-nav" id="reg-nav" aria-label="Cuprinsul regulamentului">
        ${chapters.map((ch) => `
          <div class="reg-chapter-group">
            <div class="reg-chapter-title">${esc(ch)}</div>
            ${articles.filter((a) => a.chapter === ch).map((a) => `<a href="/documente/regulament#art-${a.number}" data-link data-art-nav="${a.number}">Art. ${a.number} — ${esc(a.title)}</a>`).join("")}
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

  const input = pane.querySelector("#reg-search");
  const resultsEl = pane.querySelector("#reg-search-results");
  const content = pane.querySelector("#reg-content");
  let searchTimer = null;
  let seq = 0;
  input.addEventListener("input", () => {
    clearTimeout(searchTimer);
    const q = input.value.trim();
    searchTimer = setTimeout(() => doSearch(q), 250);
  });

  async function doSearch(q) {
    const my = ++seq;
    if (!q) { resultsEl.innerHTML = ""; content.classList.remove("hidden"); return; }
    content.classList.add("hidden");
    resultsEl.innerHTML = loadingHtml("Se caută…");
    try {
      const results = await api.get(`/api/regulament/search?q=${encodeURIComponent(q)}`);
      if (my !== seq) return;
      resultsEl.innerHTML = results.length
        ? `<div class="card"><div class="list">${results.map((r) => `
            <a href="/documente/regulament#art-${r.number}" data-link class="list-item">
              <div class="list-item-main"><strong>Art. ${r.number} — ${esc(r.title)}</strong><span class="muted small">${esc(r.chapter || "")}</span></div>
            </a>`).join("")}</div></div>`
        : emptyHtml("Niciun rezultat.");
    } catch (e) { if (my === seq) resultsEl.innerHTML = errorHtml(e); }
  }

  function showArticle(hash) {
    const el = hash && hash.startsWith("#art-") ? document.getElementById(hash.slice(1)) : null;
    if (!el) return;
    // coming from a search result: back to the full text, then to the article
    clearTimeout(searchTimer);
    seq++;
    input.value = "";
    resultsEl.innerHTML = "";
    content.classList.remove("hidden");
    wrap.querySelectorAll(".reg-article").forEach((x) => x.classList.remove("highlight"));
    el.classList.add("highlight");
    el.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }

  // Address -> page: `?q=` into the search box, `#art-N` to the article.
  function apply(search, hash) {
    const q = new URLSearchParams(search).get("q");
    if (q && !(hash || "").startsWith("#art-")) { input.value = q; clearTimeout(searchTimer); doSearch(q.trim()); }
    showArticle(hash);
  }
  apply(location.search, location.hash);
  return { apply };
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

// Reading page „Manualul FTC” (/documente/manual-ftc): Competition Manual + Regulament NpE with a document picker (a <select>, not
// tabs). `?doc=npe`, `?q=` and `#ftc-<doc>-<code>` open the page already on that document / search / rule.
export async function mountManualFtc(container) {
  container.innerHTML = `<div class="container regulament-page">${readHead("Manualul FTC")}<div id="ftc-body"></div></div>`;
  const pane = container.querySelector("#ftc-body");
  await mountFtcBody(pane);
  const cleanup = () => {};
  cleanup.onLocation = (path) => path === "/documente/manual-ftc"; // `#ftc-...` clicks are handled by the page itself
  return cleanup;
}

async function mountFtcBody(pane) {
  pane.innerHTML = `
    <label class="field-label ftc-pick">Document
      <select class="input" id="ftc-doc-select">
        <option value="manual">Competition Manual (FTC, în engleză)</option>
        <option value="npe">Regulament NpE (România)</option>
      </select></label>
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
  } catch (e) {
    body.innerHTML = errorHtml(e);
    body.querySelector("[data-retry]")?.addEventListener("click", () => mountFtcBody(pane));
    return;
  }

  function showDoc(doc) {
    current = doc;
    pane.querySelector("#ftc-doc-select").value = doc;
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

  pane.querySelector("#ftc-doc-select").addEventListener("change", (e) => {
    showDoc(e.target.value);
    history.replaceState(history.state, "", `${location.pathname}${e.target.value === "npe" ? "?doc=npe" : ""}`);
  });
  pane.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-ftc-nav]");
    if (!a) return;
    e.preventDefault();
    const [doc, id] = [a.dataset.doc, a.getAttribute("href").slice(1)];
    if (doc && doc !== current) showDoc(doc);
    goTo(id);
    history.replaceState(history.state, "", `${location.pathname}${location.search}#${id}`); // a link to this rule can be shared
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

  // Address: #ftc-<doc>-<code> (a rule), ?doc=npe, ?q= (search).
  const params = new URLSearchParams(location.search);
  const hashId = location.hash.slice(1);
  const startDoc = hashId.startsWith("ftc-npe-") ? "npe" : hashId.startsWith("ftc-manual-") ? "manual" : params.get("doc") === "npe" ? "npe" : "manual";
  showDoc(startDoc);
  if (hashId && document.getElementById(hashId)) goTo(hashId);
  const q = (params.get("q") || "").trim();
  if (q) { pane.querySelector("#ftc-search").value = q; doFtcSearch(q); }
}
