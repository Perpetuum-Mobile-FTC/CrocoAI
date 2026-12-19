// Portofoliu — versiuni PDF + verificarea A201 (docs/design-portofoliu.md §3). Files live in data/portfolio/
// (env PORTFOLIO_DIR) and are served only through GET /api/portfolio/versions/:id/file (portfolio.view).
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const { PORTFOLIO_UPLOAD_MAX_BYTES } = require("../domain/rules");
const { TEAM } = require("../domain/team");
const { originalName } = require("./assignment-files");
const check = require("./portfolio-check"); // namespace import so tests can mock extract
const portfolio = require("./portfolio");

const root = () => path.resolve(process.env.PORTFOLIO_DIR || path.join(__dirname, "..", "..", "data", "portfolio"));
const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const LABEL_MAX = 40;

function absPath(stored) {
  const abs = path.resolve(root(), String(stored || ""));
  if (!abs.startsWith(root() + path.sep)) throw new DomainError("NOT_FOUND", "Fișier negăsit.");
  return abs;
}

function row(id) {
  const r = db.prepare(`SELECT v.*, m.full_name AS uploaded_by_name FROM portfolio_versions v
    LEFT JOIN members m ON m.id = v.uploaded_by WHERE v.id = ?`).get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Versiune negăsită.");
  return r;
}

function present(r, actor) {
  return {
    id: r.id, label: r.label, file_name: r.file_name, file_size: r.file_size,
    uploaded_by_name: r.uploaded_by_name || null, uploaded_at: r.uploaded_at,
    check_status: r.check_status, check: r.check_result ? JSON.parse(r.check_result) : null, checked_at: r.checked_at,
    can_delete: can(actor, "portfolio.manage"),
  };
}

function uploadTarget(actor) {
  return { is_page_owner: !!actor && portfolio.isPageOwner(actor.id) };
}

function list(actor) {
  assertCan(actor, "portfolio.view");
  const rows = db.prepare(`SELECT v.*, m.full_name AS uploaded_by_name FROM portfolio_versions v
    LEFT JOIN members m ON m.id = v.uploaded_by ORDER BY v.uploaded_at DESC, v.id DESC`).all();
  return { versions: rows.map((r) => present(r, actor)), can_upload: can(actor, "portfolio.upload_version", uploadTarget(actor)) };
}

function get(actor, id) {
  assertCan(actor, "portfolio.view");
  return present(row(id), actor);
}

// Every member, including those who left: a former member's full name is still personal data.
function membersForNames() {
  return db.prepare("SELECT full_name, first_name, last_name FROM members WHERE full_name IS NOT NULL").all();
}

// Runs the A201 checklist and stores it. Never throws for a bad PDF: status 'error' with the reason.
async function runCheck(id) {
  const r = row(id);
  let result;
  try {
    const extracted = await check.extract(absPath(r.stored_name));
    result = check.analyze({ fileSize: r.file_size, ...extracted, members: membersForNames(), teamNumber: TEAM.number });
  } catch (err) {
    console.error(`[PORTFOLIO] check v${r.id}: ${err.message}`);
    const size = check.analyze({ fileSize: r.file_size, pages: [], members: [], teamNumber: TEAM.number }).checks.find((c) => c.key === "size");
    result = { status: "error", page_count: null, error: "Nu am putut citi PDF-ul (fișier corupt sau unelte PDF indisponibile pe server). Doar mărimea a fost verificată.", checks: [size] };
  }
  db.prepare(`UPDATE portfolio_versions SET check_status = ?, check_result = ?, checked_at = ${stamp} WHERE id = ?`)
    .run(result.status, JSON.stringify(result), r.id);
}

function cleanLabel(label) {
  const s = String(label || "").trim();
  if (s.length > LABEL_MAX) throw new DomainError("INVALID", `Eticheta are maximum ${LABEL_MAX} de caractere.`);
  if (s) return s;
  return `v${db.prepare("SELECT COUNT(*) AS n FROM portfolio_versions").get().n + 1}`;
}

async function upload(actor, { label } = {}, file) {
  assertCan(actor, "portfolio.upload_version", uploadTarget(actor), "Versiunile le încarcă conducerea, departamentul non-tehnic și responsabilii de pagini.");
  if (!file || !file.buffer) throw new DomainError("INVALID", "Fișier lipsă.");
  if (file.size > PORTFOLIO_UPLOAD_MAX_BYTES) throw new DomainError("INVALID", `Fișier prea mare (max ${PORTFOLIO_UPLOAD_MAX_BYTES / 1024 / 1024} MB).`);
  if (file.buffer.subarray(0, 5).toString("latin1") !== "%PDF-") throw new DomainError("INVALID", "Portofoliul se încarcă doar ca PDF.");
  const name = originalName(file);
  const finalLabel = cleanLabel(label);
  const stored = `${crypto.randomUUID()}.pdf`;
  fs.mkdirSync(root(), { recursive: true });
  fs.writeFileSync(absPath(stored), file.buffer);
  const id = db.prepare("INSERT INTO portfolio_versions (label, file_name, file_size, stored_name, uploaded_by) VALUES (?, ?, ?, ?, ?)")
    .run(finalLabel, name, file.size, stored, actor.id).lastInsertRowid;
  await runCheck(id);
  return present(row(id), actor);
}

// Re-run after the member list changed (new names) or a checker update.
async function recheck(actor, id) {
  assertCan(actor, "portfolio.upload_version", uploadTarget(actor), "Versiunile le reverifică conducerea, departamentul non-tehnic și responsabilii de pagini.");
  row(id);
  await runCheck(id);
  return present(row(id), actor);
}

function remove(actor, id) {
  assertCan(actor, "portfolio.manage", null, "Doar conducerea și departamentul non-tehnic șterg versiuni.");
  const r = row(id);
  db.prepare("DELETE FROM portfolio_versions WHERE id = ?").run(r.id);
  try { fs.unlinkSync(absPath(r.stored_name)); } catch {}
  return { ok: true };
}

function openFile(actor, id) {
  assertCan(actor, "portfolio.view");
  const r = row(id);
  const p = absPath(r.stored_name);
  if (!fs.existsSync(p)) throw new DomainError("NOT_FOUND", "Fișier negăsit pe disc.");
  return { path: p, name: r.file_name, mime: "application/pdf" };
}

module.exports = { list, get, upload, recheck, remove, openFile, runCheck };
