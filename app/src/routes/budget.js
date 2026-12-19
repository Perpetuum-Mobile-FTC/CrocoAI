// Buget (docs/design-buget.md): thin wrappers over services/budget. Exports reuse the attendance CSV/print pattern.
const express = require("express");
const fs = require("fs");
const multer = require("multer");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const { DomainError } = require("../domain/errors");
const { BUDGET } = require("../domain/rules");
const { TEAM } = require("../domain/team");
const budget = require("../services/budget");

const mp = multer({ storage: multer.memoryStorage(), limits: { fileSize: BUDGET.MAX_FILE_SIZE, files: 1 } }).single("file");
// Non-multipart requests (plain JSON) pass straight through.
function upload(req, res, next) {
  mp(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return next(new DomainError("INVALID", `Fișier prea mare (max ${BUDGET.MAX_FILE_SIZE / 1048576} MB).`));
    if (err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT") return next(new DomainError("INVALID", "Trimite un singur fișier (câmpul „file”)."));
    next(err);
  });
}
const INLINE = /^(application\/pdf|image\/(png|jpe?g|gif|webp))$/i;

const router = express.Router();
router.use(requireAuth);

router.get("/summary", wrap((req, res) => res.json(budget.summary(req.user, { season: req.query.season || undefined }))));

router.get("/entries", wrap((req, res) => {
  const { kind, category, season, include_deleted } = req.query;
  res.json(budget.listEntries(req.user, { kind: kind || undefined, category: category || undefined, season: season || undefined, include_deleted }));
}));
router.get("/entries/:id", wrap((req, res) => res.json(budget.getEntry(req.user, req.params.id))));
router.post("/entries", upload, wrap((req, res) => res.status(201).json(budget.createEntry(req.user, req.body, req.file))));
router.put("/entries/:id", wrap((req, res) => res.json(budget.updateEntry(req.user, req.params.id, req.body))));
router.post("/entries/:id/file", upload, wrap((req, res) => res.json(budget.attachFile(req.user, req.params.id, req.file))));
router.delete("/entries/:id", wrap((req, res) => res.json(budget.removeEntry(req.user, req.params.id, req.body || {}))));

router.get("/entries/:id/file", wrap((req, res) => {
  const f = budget.openFile(req.user, req.params.id);
  const inline = INLINE.test(f.mime.split(";")[0].trim()) && req.query.download !== "1";
  res.setHeader("Content-Type", f.mime);
  res.setHeader("X-Content-Type-Options", "nosniff");
  const ascii = f.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`);
  res.send(fs.readFileSync(f.path)); // not res.sendFile: requires options.root on Express 5
}));

router.put("/plan", wrap((req, res) => res.json(budget.setPlan(req.user, req.body || {}))));

// ─── Export ───
const num = (v) => (v == null ? "" : Number(v).toFixed(2).replace(".", ",")); // Excel RO: decimal comma
const what = (e) => (e.kind === "incasare" ? e.source_type_label : e.category_label);
const detail = (e) => (e.kind === "incasare" ? e.source_name : e.description);
const reimb = (e) => (e.reimburse_status ? `${e.reimburse_status_label}: ${e.reimburse_to_name || ""}` : "");

router.get("/export/csv", wrap((req, res) => {
  const l = budget.ledger(req.user, { season: req.query.season || undefined });
  const rows = [
    ["Data", "Tip", "Categorie / sursă", "Descriere / nume sursă", "Furnizor", "Sumă", "Monedă", "Curs", "Sumă RON", "Status", "Plătit de", "Decontare", "Document", "Înregistrat de", "Sold după (RON)"],
    ["", "Sold inițial", "", "", "", "", "", "", "", "", "", "", "", "", num(l.opening_balance)],
    ...l.items.map((e) => [e.date, e.kind_label, what(e), detail(e), e.supplier || "", num(e.amount), e.currency, e.exchange_rate || "",
      num(e.amount_ron), e.kind === "incasare" ? "Încasată" : e.status_label, e.paid_by || "", reimb(e), e.file ? e.file.name : "", e.created_by_name || "", num(e.balance_after)]),
    ["", "Sold final", "", "", "", "", "", "", "", "", "", "", "", "", num(l.closing_balance)],
  ];
  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename=buget-${l.season}.csv`);
  res.send("\ufeff" + csv);
}));

router.get("/export/html", wrap((req, res) => {
  const l = budget.ledger(req.user, { season: req.query.season || undefined });
  const fmt = (v) => esc(new Intl.NumberFormat("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v));
  const rows = l.items.map((e) => `<tr><td>${esc(e.date)}</td><td>${esc(e.kind_label)}</td><td>${esc(what(e))}</td><td>${esc(detail(e))}${e.supplier ? ` — ${esc(e.supplier)}` : ""}</td>
    <td class="n">${fmt(e.amount)} ${esc(e.currency)}${e.exchange_rate ? ` × ${esc(e.exchange_rate)}` : ""}</td><td class="n">${e.kind === "incasare" ? "" : "−"}${fmt(e.amount_ron)}</td>
    <td>${esc(e.kind === "incasare" ? "Încasată" : e.status_label)}${e.reimburse_status ? `<br>${esc(reimb(e))}` : ""}</td><td>${esc(e.file ? e.file.name : "—")}</td><td class="n">${fmt(e.balance_after)}</td></tr>`).join("");
  const html = `<!DOCTYPE html><html lang="ro"><head><meta charset="UTF-8"><title>Buget ${esc(l.season)} - ${esc(TEAM.name)}</title>
  <style>@media print{body{margin:0}.no-print{display:none}} body{font-family:sans-serif;padding:20px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:5px 8px;font-size:0.8em;vertical-align:top}th{background:#eee;text-align:left}td.n{text-align:right;white-space:nowrap}</style>
  </head><body><h2>Registru buget — ${esc(TEAM.name)} — sezonul ${esc(l.season)}</h2>
  <p>Perioada ${esc(l.from)} – ${esc(l.to)}. Fondurile se încasează și se plătesc prin ${esc(l.partner)} (${esc(BUDGET.PARTNER_ARTICLE)}).</p>
  <p>Sold inițial: <b>${fmt(l.opening_balance)} RON</b> · Încasări: <b>${fmt(l.totals.income)} RON</b> · Cheltuieli plătite: <b>${fmt(l.totals.spent)} RON</b> · Planificate: ${fmt(l.totals.planned)} RON · Sold final: <b>${fmt(l.closing_balance)} RON</b></p>
  <p class="no-print"><button type="button" data-print>Printează / salvează PDF</button></p>
  <table><thead><tr><th>Data</th><th>Tip</th><th>Categorie / sursă</th><th>Descriere</th><th>Sumă</th><th>RON</th><th>Status</th><th>Document</th><th>Sold după</th></tr></thead><tbody>${rows}</tbody></table>
  <script src="/js/print.js"></script></body></html>`;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(html);
}));

function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

module.exports = router;
