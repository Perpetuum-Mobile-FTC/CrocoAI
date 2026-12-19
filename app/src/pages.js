// Static HTML pages + the PWA manifest with the team's identity filled in (src/domain/team.js) - so the
// team-specific text lives in one file. Placeholders: {{TEAM_NAME}}, {{SCHOOL_OPTIONS}}.
const fs = require("fs");
const path = require("path");
const { TEAM } = require("./domain/team");
const { OTHER_SCHOOL } = require("./domain/profile");

const PUBLIC = path.join(__dirname, "..", "public");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function schoolOptions() {
  return [...TEAM.schools, OTHER_SCHOOL].map((s) => {
    const domain = TEAM.schoolEmailDomains[s];
    return `<option value="${esc(s)}"${domain ? ` data-email-domain="${esc(domain)}"` : ""}>${esc(s)}</option>`;
  }).join("\n            ");
}

function fill(text, { json = false } = {}) {
  const name = json ? JSON.stringify(TEAM.name).slice(1, -1) : esc(TEAM.name);
  return text.replace(/\{\{TEAM_NAME\}\}/g, name).replace(/\{\{SCHOOL_OPTIONS\}\}/g, schoolOptions());
}

// file = name inside public/ ("login.html", "manifest.json").
function render(file) {
  return fill(fs.readFileSync(path.join(PUBLIC, file), "utf8"), { json: file.endsWith(".json") });
}

// Public files that carry placeholders: served only through render(), never raw by express.static.
const TEMPLATED = ["/index.html", "/login.html", "/inscriere.html", "/completare.html", "/manifest.json"];

// Minimal Markdown → HTML for the public privacy page (headings, paragraphs, lists, quotes, **bold**, *italic*,
// [text](https://…)). Everything is escaped first; only https links become anchors.
function inline(t) {
  return esc(t)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noopener">$1</a>');
}
function markdownToHtml(md) {
  const out = [];
  let list = false;
  let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; } };
  const closeList = () => { if (list) { out.push("</ul>"); list = false; } };
  for (const raw of String(md).replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const line = raw.trimEnd();
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    const li = line.match(/^\s*[-*]\s+(.*)$/);
    const q = line.match(/^>\s?(.*)$/);
    if (h) { flushPara(); closeList(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); }
    else if (li) { flushPara(); if (!list) { out.push("<ul>"); list = true; } out.push(`<li>${inline(li[1])}</li>`); }
    else if (list && /^\s+\S/.test(raw)) out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ` ${inline(line.trim())}</li>`); // wrapped list item
    else if (q) { flushPara(); closeList(); out.push(`<blockquote>${inline(q[1])}</blockquote>`); }
    else if (!line.trim()) { flushPara(); closeList(); }
    else { closeList(); para.push(line.trim()); }
  }
  flushPara(); closeList();
  return out.join("\n");
}

// Public privacy page (/confidentialitate) from the GDPR notice — linked from the app stores / TestFlight.
function privacyPage(md, { version, date } = {}) {
  return `<!DOCTYPE html><html lang="ro"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="theme-color" content="#000200"><link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">
<title>CrocoAI - Confidențialitate</title><link rel="stylesheet" href="/css/style.css">
</head><body class="legal-page"><main class="legal-box">
${markdownToHtml(md)}
${version ? `<p class="muted small">Versiunea ${esc(version)}${date ? `, ${esc(date)}` : ""}</p>` : ""}
</main></body></html>`;
}

module.exports = { render, fill, TEMPLATED, markdownToHtml, privacyPage };
