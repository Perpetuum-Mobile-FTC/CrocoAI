// A201 checklist for one portfolio PDF (docs/design-portofoliu.md §3). `extract` runs poppler (pdfinfo +
// pdftotext, already in the Docker image); `analyze` is pure and does every check, so it is tested without poppler.
// Thresholds: rules.js PORTFOLIO_*.
const { execFile } = require("child_process");
const rules = require("../domain/rules");

const TIMEOUT_MS = 30000;
// Word bounding-box height ≈ 0.9-0.925 x font size (measured on Helvetica/Times): dividing by 0.9 never
// under-estimates a 10 pt font, so a warning means the text really is small.
const BBOX_TO_PT = 0.9;

function run(bin, args) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout.toString("utf8"))));
  });
}

const bin = (name) => process.env[`${name.toUpperCase()}_BIN`] || name;

function unescapeXml(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
}

// `pdftotext -bbox` HTML -> per page, the smallest font size estimate backed by at least 2 words (one stray
// superscript or glyph does not count), or null for a page without text.
function fontsFromBbox(html) {
  const out = [];
  for (const page of String(html).split(/<page\b/).slice(1)) {
    const est = [];
    for (const m of page.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)) {
      const word = unescapeXml(m[5]);
      if (word.length < 2 || !/[\p{L}\p{N}]/u.test(word)) continue;
      const h = Number(m[4]) - Number(m[2]);
      const w = Number(m[3]) - Number(m[1]);
      if (h <= 0 || h > w * 3) continue; // vertical text: the box height is the word length
      est.push(h / BBOX_TO_PT);
    }
    est.sort((a, b) => a - b);
    out.push(est.length >= 2 ? Math.round(est[1] * 10) / 10 : null);
  }
  return out;
}

// -> { pages: [{ number, width, height, text, min_font_pt }], font_available }. Throws if poppler is missing or
// the PDF can't be read; the font pass is optional (null sizes, font_available = false).
async function extract(pdfPath) {
  const info = await run(bin("pdfinfo"), ["-f", "1", "-l", "100000", pdfPath]);
  const count = Number((info.match(/^Pages:\s+(\d+)/m) || [])[1]);
  if (!count) throw new Error("pdfinfo: no pages");
  const sizes = {};
  for (const m of info.matchAll(/^Page\s+(\d+)\s+size:\s+([\d.]+)\s+x\s+([\d.]+)/gm)) sizes[Number(m[1])] = { width: Number(m[2]), height: Number(m[3]) };
  const texts = (await run(bin("pdftotext"), ["-layout", pdfPath, "-"])).split("\f");
  let fonts = null;
  try { fonts = fontsFromBbox(await run(bin("pdftotext"), ["-bbox", pdfPath, "-"])); } catch { fonts = null; }
  const pages = [];
  for (let n = 1; n <= count; n++) {
    pages.push({ number: n, width: (sizes[n] || {}).width || null, height: (sizes[n] || {}).height || null,
      text: texts[n - 1] || "", min_font_pt: fonts ? (fonts[n - 1] ?? null) : null });
  }
  return { pages, font_available: !!fonts && fonts.length === count };
}

// ─── Pure analysis ───────────────────────────────────────────────────────────────────────────

// Lowercase, no diacritics, punctuation -> space, whitespace collapsed (line breaks included).
function fold(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const mb = (n) => (n >= 100000 ? `${(n / 1e6).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
const pageList = (ns) => ns.join(", ");
const onPages = (ns) => (ns.length === 1 ? `pagina ${ns[0]}` : `paginile ${pageList(ns)}`);

function sizeLabel(w, h) {
  const tol = rules.PORTFOLIO_PAGE_SIZE_TOLERANCE_PT;
  const fit = rules.PORTFOLIO_PAGE_SIZES.find((s) => (Math.abs(w - s.w) <= tol && Math.abs(h - s.h) <= tol) || (Math.abs(w - s.h) <= tol && Math.abs(h - s.w) <= tol));
  return fit ? fit.label : null;
}

const URL_RE = /(?:https?:\/\/|www\.)[^\s]+|\b[a-z0-9][a-z0-9-]*\.(?:com|ro|org|net|io|tech|dev|app|edu|eu|info|me|ly|gl|be)\b(?:\/[^\s]*)?/gi;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[a-z]{2,}/gi;
const AI_CREDIT_RE = /\b(chatgpt|chat gpt|openai|claude|gemini|copilot|perplexity|midjourney|dall e|grammarly|inteligenta artificiala|artificial intelligence|ai generated|generat cu ai|realizat cu ai|cu ajutorul ai|with the help of ai|with ai|and ai)\b/;

// Name patterns of one member: "Prenume Nume" and "Nume Prenume" (parts as stored, never split by us), or the
// whole full_name when the parts are not set.
function namePatterns(m) {
  const first = fold(m.first_name);
  const last = fold(m.last_name);
  if (first && last) return [`${first} ${last}`, `${last} ${first}`];
  const full = fold(m.full_name);
  return full.split(" ").length >= 2 ? [full] : [];
}

const rank = { fail: 3, warn: 2, pass: 1, skip: 0 };

// input: { fileSize, pages: [{ number, width, height, text, min_font_pt }], font_available, members: [{ full_name,
// first_name, last_name }], teamNumber } -> { status, checks: [{ key, label, status, detail, pages }], page_count }.
function analyze({ fileSize, pages, font_available = false, members = [], teamNumber }) {
  const checks = [];
  const add = (key, label, status, detail, pagesHit = []) => checks.push({ key, label, status, detail, pages: pagesHit });
  const n = pages.length;
  const maxPages = rules.PORTFOLIO_MAX_CONTENT_PAGES + 1;

  // A201.A-B: 1 cover + max 15 content pages.
  if (n > maxPages) {
    const extra = pages.slice(maxPages).map((p) => p.number);
    add("pages", "Număr de pagini", "fail", `${n} pagini: copertă + ${n - 1} de conținut. Maximum e copertă + ${rules.PORTFOLIO_MAX_CONTENT_PAGES}; jurații nu citesc paginile ${pageList(extra)}.`, extra);
  } else if (n < 2) {
    add("pages", "Număr de pagini", "warn", "Doar o pagină: lipsește conținutul după copertă.");
  } else {
    add("pages", "Număr de pagini", "pass", `Copertă + ${n - 1} ${n === 2 ? "pagină" : "pagini"} de conținut (max ${rules.PORTFOLIO_MAX_CONTENT_PAGES}).`);
  }

  // A201.D: < 15 MB.
  if (fileSize >= rules.PORTFOLIO_MAX_BYTES) add("size", "Mărimea fișierului", "fail", `${mb(fileSize)}: trebuie să fie sub 15 MB. Comprimă imaginile.`);
  else if (fileSize >= rules.PORTFOLIO_WARN_BYTES) add("size", "Mărimea fișierului", "warn", `${mb(fileSize)}: aproape de limita de 15 MB.`);
  else add("size", "Mărimea fișierului", "pass", `${mb(fileSize)} (limita: sub 15 MB).`);

  // A201.C: A4 or US Letter.
  const wrong = pages.filter((p) => !p.width || !sizeLabel(p.width, p.height));
  if (wrong.length) {
    add("page_size", "Format pagină (A4 / US Letter)", "fail", `Pagini cu alt format: ${wrong.map((p) => `${p.number}${p.width ? ` (${Math.round(p.width)}×${Math.round(p.height)} pt)` : ""}`).join(", ")}.`, wrong.map((p) => p.number));
  } else {
    const kinds = [...new Set(pages.map((p) => sizeLabel(p.width, p.height)))];
    add("page_size", "Format pagină (A4 / US Letter)", kinds.length > 1 ? "warn" : "pass", kinds.length > 1 ? "Formate amestecate (A4 și US Letter) — alege unul la tipărire." : `Toate paginile ${kinds[0]}.`);
  }

  // A201: judges will not click links.
  const urlPages = [];
  const examples = [];
  for (const p of pages) {
    const found = String(p.text).replace(EMAIL_RE, " ").match(URL_RE);
    if (found) { urlPages.push(p.number); if (examples.length < 3) examples.push(found[0]); }
  }
  add("urls", "Linkuri", urlPages.length ? "warn" : "pass", urlPages.length
    ? `Linkuri pe ${onPages(urlPages)} (ex. ${examples.join(", ")}). Jurații nu dau click: pune în portofoliu tot ce trebuie văzut.`
    : "Niciun link găsit.", urlPages);

  // A201: only first names + last initials.
  const hits = new Map(); // display name -> pages
  const folded = pages.map((p) => ` ${fold(p.text)} `);
  for (const m of members) {
    for (const pat of namePatterns(m)) {
      folded.forEach((t, i) => {
        if (!t.includes(` ${pat} `)) return;
        const key = m.full_name || pat;
        if (!hits.has(key)) hits.set(key, new Set());
        hits.get(key).add(pages[i].number);
      });
    }
  }
  const namePages = [...new Set([...hits.values()].flatMap((s) => [...s]))].sort((a, b) => a - b);
  add("full_names", "Nume complete (confidențialitate)", hits.size ? "fail" : "pass", hits.size
    ? `Nume complete găsite: ${[...hits].map(([name, ps]) => `${name} (p. ${pageList([...ps].sort((a, b) => a - b))})`).join("; ")}. Folosește doar prenumele și inițiala numelui (ex. „Ana P.”).`
    : "Niciun nume complet de membru găsit (prenume + inițială e în regulă).", namePages);

  // A201: AI use must be credited in a footnote or endnote.
  const aiPages = pages.filter((p) => AI_CREDIT_RE.test(fold(p.text))).map((p) => p.number);
  add("ai_credit", "Notă de credit AI", aiPages.length ? "pass" : "warn", aiPages.length
    ? `Mențiune AI găsită pe ${onPages(aiPages)}.`
    : `Nicio notă de credit AI. Dacă ați folosit AI, adăugați o notă de subsol (ex. „Portfolio created by Team ${teamNumber} and ChatGPT”).`, aiPages);

  // A201.A: the team number on the cover; ideally on every page.
  const num = String(teamNumber);
  const hasNum = (p) => new RegExp(`(^|\\D)${num}(\\D|$)`).test(String(p.text));
  const missing = pages.filter((p) => !hasNum(p)).map((p) => p.number);
  if (n && !hasNum(pages[0])) add("team_number", `Numărul echipei (${num})`, "fail", `Coperta nu conține numărul echipei ${num} (obligatoriu, A201.A).`, [1]);
  else if (missing.length) add("team_number", `Numărul echipei (${num})`, "warn", `Lipsește de pe ${onPages(missing)}. Pune-l în antet/subsol pe fiecare pagină, ca foile să nu se piardă.`, missing);
  else add("team_number", `Numărul echipei (${num})`, "pass", "Apare pe toate paginile.");

  // A201: avoid fonts under 10 pt (estimate).
  if (!font_available) {
    add("font", "Font minim", "skip", "Nu am putut estima mărimea fontului din acest PDF.");
  } else {
    const small = pages.filter((p) => p.min_font_pt != null && p.min_font_pt < rules.PORTFOLIO_FONT_WARN_PT);
    const known = pages.filter((p) => p.min_font_pt != null).map((p) => p.min_font_pt);
    const min = known.length ? Math.min(...known) : null;
    const fmt = (v) => String(v).replace(".", ",");
    if (small.length) add("font", "Font minim", "warn", `Text sub ${rules.PORTFOLIO_MIN_FONT_PT} pt (estimat) pe ${small.length === 1 ? "pagina" : "paginile"} ${small.map((p) => `${p.number} (≈${fmt(p.min_font_pt)} pt)`).join(", ")}.`, small.map((p) => p.number));
    else add("font", "Font minim", min == null ? "skip" : "pass", min == null ? "Nu am găsit text din care să estimez fontul." : `Cel mai mic font estimat: ≈${fmt(min)} pt.`);
  }

  const status = checks.reduce((s, c) => (rank[c.status] > rank[s] ? c.status : s), "pass");
  return { status, checks, page_count: n };
}

module.exports = { extract, analyze, fontsFromBbox, fold };
