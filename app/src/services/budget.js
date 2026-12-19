// Buget (docs/design-buget.md): the team's income and expenses, one ledger, plus a planned amount per expense
// category and season. Everyone on the team sees the totals; line items only `budget.view_details`.
// Amounts are stored in integer bani; the API speaks RON with decimals. Rows are soft-deleted only, and every
// change goes to audit_log. Money is received and paid through the partner entity (Art. 32.3) - we only record it.
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const { BUDGET, seasonFor, sponsorLevelInfo, expenseApproval } = require("../domain/rules");
const { utcToBucharest } = require("../domain/time");
const { originalName } = require("./assignment-files");
const auditLog = require("./audit-log");

const root = () => path.resolve(process.env.BUDGET_DIR || path.join(__dirname, "..", "..", "data", "budget"));
const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const RECORD_ACTION = { incasare: "budget.record_income", cheltuiala: "budget.record_expense" };
const KIND_LABEL = { incasare: "Încasare", cheltuiala: "Cheltuială" };
const labelOf = (list, key) => (list.find((x) => x.key === key) || {}).label || key || null;

const ron = (cents) => Math.round(Number(cents) || 0) / 100;
const today = () => utcToBucharest(Date.now()).date;

// ─── Validation ───
function parseAmount(v, what = "Suma") {
  const s = String(v == null ? "" : v).trim().replace(/\s/g, "");
  if (!/^\d+([.,]\d{1,2})?$/.test(s)) throw new DomainError("INVALID", `${what} trebuie să fie un număr pozitiv, cu cel mult 2 zecimale.`);
  const cents = Math.round(Number(s.replace(",", ".")) * 100);
  if (cents <= 0) throw new DomainError("INVALID", `${what} trebuie să fie mai mare decât 0.`);
  if (cents > BUDGET.MAX_AMOUNT * 100) throw new DomainError("INVALID", `${what} pare greșită (peste ${BUDGET.MAX_AMOUNT} RON).`);
  return cents;
}

function parseRate(v) {
  const s = String(v == null ? "" : v).trim().replace(",", ".");
  const n = Number(s);
  if (!s || !Number.isFinite(n) || n <= 0 || n > 1000) throw new DomainError("INVALID", "Cursul de schimb (lei pentru 1 unitate) este obligatoriu pentru altă monedă decât RON.");
  return Math.round(n * 10000) / 10000;
}

function cleanCurrency(v) {
  const c = String(v || BUDGET.BASE_CURRENCY).trim().toUpperCase();
  if (!BUDGET.CURRENCIES.includes(c)) throw new DomainError("INVALID", `Monedă necunoscută. Alege: ${BUDGET.CURRENCIES.join(", ")}.`);
  return c;
}

function cleanDate(v) {
  const s = String(v || "").trim();
  if (!s) return today();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || d.toISOString().slice(0, 10) !== s) throw new DomainError("INVALID", "Data trebuie să fie de forma AAAA-LL-ZZ.");
  return s;
}

function cleanText(v, what, { required = false, max = BUDGET.TEXT_MAX } = {}) {
  const s = String(v == null ? "" : v).trim();
  if (required && !s) throw new DomainError("INVALID", `${what} este obligatoriu.`);
  if (s.length > max) throw new DomainError("INVALID", `${what} poate avea maxim ${max} de caractere.`);
  return s || null;
}

function cleanKey(list, v, what) {
  if (!list.some((x) => x.key === v)) throw new DomainError("INVALID", `${what}: alege o valoare din listă.`);
  return v;
}

// Placeholder links to other modules (sponsors, shopping list): a positive integer or nothing.
function cleanRef(v, what) {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new DomainError("INVALID", `${what} invalid.`);
  return n;
}

function cleanSeason(v) {
  if (!v) return seasonFor(new Date()).id;
  const m = /^(\d{4})-(\d{4})$/.exec(String(v));
  if (!m || Number(m[2]) !== Number(m[1]) + 1) throw new DomainError("INVALID", "Sezon invalid (ex. 2026-2027).");
  return v;
}

const seasonRange = (id) => ({ from: `${id.slice(0, 4)}-09-01`, to: `${id.slice(5)}-08-31` });

// ─── Rows ───
const SELECT = `SELECT e.*, c.full_name AS created_by_name, u.full_name AS updated_by_name, d.full_name AS deleted_by_name,
  r.full_name AS reimburse_member_name
  FROM budget_entries e LEFT JOIN members c ON c.id = e.created_by LEFT JOIN members u ON u.id = e.updated_by
  LEFT JOIN members d ON d.id = e.deleted_by LEFT JOIN members r ON r.id = e.reimburse_to_member_id`;

function row(id) {
  const r = db.prepare(`${SELECT} WHERE e.id = ?`).get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Înregistrare negăsită.");
  return r;
}

function planMap(season) {
  return Object.fromEntries(db.prepare("SELECT category, amount_cents FROM budget_plan WHERE season = ?").all(season).map((p) => [p.category, p.amount_cents]));
}

function present(actor, r, plans = {}) {
  const amountRon = ron(r.amount_ron_cents);
  const base = {
    id: r.id, kind: r.kind, kind_label: KIND_LABEL[r.kind], date: r.entry_date, season: seasonFor(r.entry_date).id,
    amount: ron(r.amount_cents), currency: r.currency, exchange_rate: r.exchange_rate, amount_ron: amountRon,
    notes: r.notes, file: r.stored_name ? { name: r.file_name, mime: r.file_mime, size: r.file_size } : null,
    created_by_name: r.created_by_name || null, created_at: r.created_at,
    updated_by_name: r.updated_by_name || null, updated_at: r.updated_at,
    deleted_at: r.deleted_at, deleted_by_name: r.deleted_by_name || null, delete_reason: r.delete_reason,
    can_edit: !r.deleted_at && can(actor, "budget.edit", r), can_delete: !r.deleted_at && can(actor, "budget.delete", r),
  };
  if (r.kind === "incasare") {
    return Object.assign(base, {
      source_type: r.source_type, source_type_label: labelOf(BUDGET.INCOME_SOURCES, r.source_type), source_name: r.source_name,
      sponsor_id: r.sponsor_id, sponsor_level: r.source_type === "sponsor" ? sponsorLevelInfo(amountRon) : null,
    });
  }
  const unplanned = !plans[seasonFor(r.entry_date).id] || !plans[seasonFor(r.entry_date).id][r.category];
  return Object.assign(base, {
    category: r.category, category_label: labelOf(BUDGET.EXPENSE_CATEGORIES, r.category), description: r.description,
    supplier: r.supplier, status: r.status, status_label: labelOf(BUDGET.EXPENSE_STATUSES, r.status), paid_by: r.paid_by,
    reimburse_status: r.reimburse_status, reimburse_status_label: labelOf(BUDGET.REIMBURSE_STATUSES, r.reimburse_status),
    reimburse_to_member_id: r.reimburse_to_member_id, reimburse_to_name: r.reimburse_member_name || r.reimburse_to_name || null,
    inventory_item_id: r.inventory_item_id, approval: expenseApproval(amountRon, { unplanned }),
  });
}

// Plans keyed by season, for the „unplanned” part of the Art. 46.2 hint.
function plansFor(rows) {
  const out = {};
  for (const r of rows) { const s = seasonFor(r.entry_date).id; if (!out[s]) out[s] = planMap(s); }
  return out;
}

// ─── Reading ───
function catalog() {
  return {
    expense_categories: BUDGET.EXPENSE_CATEGORIES, income_sources: BUDGET.INCOME_SOURCES, currencies: BUDGET.CURRENCIES,
    base_currency: BUDGET.BASE_CURRENCY, expense_statuses: BUDGET.EXPENSE_STATUSES, reimburse_statuses: BUDGET.REIMBURSE_STATUSES,
    sponsor_levels: BUDGET.SPONSOR_LEVELS, partner: BUDGET.PARTNER, partner_article: BUDGET.PARTNER_ARTICLE,
    approval: BUDGET.APPROVAL, approval_article: BUDGET.APPROVAL_ARTICLE, max_file_mb: BUDGET.MAX_FILE_SIZE / 1048576,
  };
}

function totals({ from, to } = {}) {
  const where = from ? "AND entry_date BETWEEN ? AND ?" : "";
  const rows = db.prepare(`SELECT kind, status, category, SUM(amount_ron_cents) cents FROM budget_entries
    WHERE deleted_at IS NULL ${where} GROUP BY kind, status, category`).all(...(from ? [from, to] : []));
  const t = { income: 0, paid: 0, planned: 0, byCategory: {} };
  for (const r of rows) {
    if (r.kind === "incasare") { t.income += r.cents; continue; }
    const c = t.byCategory[r.category] || (t.byCategory[r.category] = { paid: 0, planned: 0 });
    if (r.status === "platita") { t.paid += r.cents; c.paid += r.cents; } else { t.planned += r.cents; c.planned += r.cents; }
  }
  return t;
}

// „Cât mai avem”: income - paid expenses, over every season (money carries over).
function balanceOf(t) {
  return { income: ron(t.income), paid: ron(t.paid), planned: ron(t.planned), available: ron(t.income - t.paid), after_planned: ron(t.income - t.paid - t.planned) };
}

function seasonsWithData() {
  const ids = new Set([seasonFor(new Date()).id]);
  for (const r of db.prepare("SELECT DISTINCT entry_date FROM budget_entries WHERE deleted_at IS NULL").all()) ids.add(seasonFor(r.entry_date).id);
  for (const r of db.prepare("SELECT DISTINCT season FROM budget_plan").all()) ids.add(r.season);
  return [...ids].sort().reverse();
}

function summary(actor, { season } = {}) {
  assertCan(actor, "budget.view");
  const id = cleanSeason(season);
  const s = totals(seasonRange(id));
  const plan = planMap(id);
  const categories = BUDGET.EXPENSE_CATEGORIES.map((c) => {
    const spent = (s.byCategory[c.key] || {}).paid || 0;
    const planned = (s.byCategory[c.key] || {}).planned || 0;
    const budget = plan[c.key] == null ? null : plan[c.key];
    return { key: c.key, label: c.label, budget: budget == null ? null : ron(budget), spent: ron(spent), planned: ron(planned),
      remaining: budget == null ? null : ron(budget - spent - planned) };
  });
  return {
    currency: BUDGET.BASE_CURRENCY,
    balance: balanceOf(totals()),
    season: id,
    seasons: seasonsWithData(),
    season_totals: { income: ron(s.income), spent: ron(s.paid), planned: ron(s.planned),
      budget: ron(Object.values(plan).reduce((a, b) => a + b, 0)), has_plan: Object.keys(plan).length > 0 },
    categories,
    catalog: catalog(),
    can: {
      view_details: can(actor, "budget.view_details"), record_income: can(actor, "budget.record_income"),
      record_expense: can(actor, "budget.record_expense"), manage_plan: can(actor, "budget.manage_plan"),
      export: can(actor, "budget.export"), delete: can(actor, "budget.delete"),
    },
  };
}

// Acasă: the balance only.
function homeCard(actor) {
  assertCan(actor, "budget.view");
  const b = balanceOf(totals());
  return { currency: BUDGET.BASE_CURRENCY, available: b.available, planned: b.planned, after_planned: b.after_planned };
}

function listEntries(actor, { kind, category, season, include_deleted } = {}) {
  assertCan(actor, "budget.view_details", null, "Detaliile bugetului le văd conducerea, mentorii și cei care se ocupă de finanțare.");
  const where = [];
  const vals = [];
  if (kind) { where.push("e.kind = ?"); vals.push(cleanKey([{ key: "incasare" }, { key: "cheltuiala" }], kind, "Tip")); }
  if (category) { where.push("e.category = ?"); vals.push(cleanKey(BUDGET.EXPENSE_CATEGORIES, category, "Categorie")); }
  if (season) { const r = seasonRange(cleanSeason(season)); where.push("e.entry_date BETWEEN ? AND ?"); vals.push(r.from, r.to); }
  if (!(include_deleted === true || include_deleted === "1")) where.push("e.deleted_at IS NULL");
  const rows = db.prepare(`${SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY e.entry_date DESC, e.id DESC`).all(...vals);
  const plans = plansFor(rows);
  return rows.map((r) => present(actor, r, plans));
}

function getEntry(actor, id) {
  assertCan(actor, "budget.view_details", null, "Detaliile bugetului le văd conducerea, mentorii și cei care se ocupă de finanțare.");
  const r = row(id);
  return present(actor, r, plansFor([r]));
}

// ─── Writing ───
// Validated column values for a kind from `d` (create: every field; update: merged with the current row first).
function columns(kind, d) {
  const currency = cleanCurrency(d.currency);
  const amountCents = parseAmount(d.amount);
  const rate = currency === BUDGET.BASE_CURRENCY ? null : parseRate(d.exchange_rate);
  const amountRon = rate ? Math.round(amountCents * rate) : amountCents;
  if (amountRon < 1) throw new DomainError("INVALID", "Suma în lei iese 0; verifică suma și cursul.");
  const c = {
    entry_date: cleanDate(d.date), amount_cents: amountCents, currency, exchange_rate: rate, amount_ron_cents: amountRon, notes: cleanText(d.notes, "Nota", { max: BUDGET.NOTES_MAX }),
    source_type: null, source_name: null, sponsor_id: null, category: null, description: null, supplier: null, status: null,
    paid_by: null, reimburse_to_member_id: null, reimburse_to_name: null, reimburse_status: null, inventory_item_id: null,
  };
  if (kind === "incasare") {
    return Object.assign(c, {
      source_type: cleanKey(BUDGET.INCOME_SOURCES, d.source_type, "Sursa"),
      source_name: cleanText(d.source_name, "Numele sursei", { required: true, max: 200 }),
      sponsor_id: cleanRef(d.sponsor_id, "Sponsorul"),
    });
  }
  Object.assign(c, {
    category: cleanKey(BUDGET.EXPENSE_CATEGORIES, d.category, "Categorie"),
    description: cleanText(d.description, "Descrierea", { required: true }),
    supplier: cleanText(d.supplier, "Furnizorul", { max: 200 }),
    status: d.status ? cleanKey(BUDGET.EXPENSE_STATUSES, d.status, "Status") : "planificata",
    paid_by: cleanText(d.paid_by, "Cine a plătit", { max: 200 }),
    inventory_item_id: cleanRef(d.inventory_item_id, "Linia de cumpărături"),
  });
  if (d.reimburse_status) {
    c.reimburse_status = cleanKey(BUDGET.REIMBURSE_STATUSES, d.reimburse_status, "Decontarea");
    c.reimburse_to_member_id = cleanRef(d.reimburse_to_member_id, "Membrul");
    if (c.reimburse_to_member_id && !db.prepare("SELECT 1 FROM members WHERE id = ?").get(c.reimburse_to_member_id)) throw new DomainError("INVALID", "Membrul pentru decontare nu există.");
    c.reimburse_to_name = c.reimburse_to_member_id ? null : cleanText(d.reimburse_to_name, "Cui se decontează", { required: true, max: 200 });
  }
  return c;
}

const money = (cents, cur = "RON") => `${(cents / 100).toFixed(2)} ${cur}`;

function checkFile(file) {
  if (!file || !file.buffer) throw new DomainError("INVALID", "Fișier lipsă.");
  if (file.size > BUDGET.MAX_FILE_SIZE) throw new DomainError("INVALID", `Fișier prea mare (max ${BUDGET.MAX_FILE_SIZE / 1048576} MB).`);
}

function absPath(stored) {
  const abs = path.resolve(root(), String(stored || ""));
  if (!abs.startsWith(root() + path.sep)) throw new DomainError("NOT_FOUND", "Fișier negăsit.");
  return abs;
}

function store(file) {
  const name = originalName(file);
  const ext = path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 10);
  const stored = crypto.randomUUID() + ext;
  fs.mkdirSync(root(), { recursive: true });
  fs.writeFileSync(absPath(stored), file.buffer);
  return { file_name: name, file_mime: file.mimetype || "application/octet-stream", file_size: file.size, stored_name: stored };
}

// data: kind + the fields of that kind (docs/design-buget.md). `file` (optional): the proof / invoice.
function createEntry(actor, data, file) {
  const d = data || {};
  if (!RECORD_ACTION[d.kind]) throw new DomainError("INVALID", "Tip invalid (incasare sau cheltuiala).");
  assertCan(actor, RECORD_ACTION[d.kind], null, d.kind === "incasare"
    ? "Încasările le înregistrează conducerea și cei care se ocupă de finanțare."
    : "Cheltuielile le înregistrează Team Leader-ul, Co-Leader-ul și șefii de departament.");
  const c = columns(d.kind, d);
  if (file) checkFile(file);
  const f = file ? store(file) : {};
  const all = { kind: d.kind, ...c, ...f, created_by: actor.id };
  const keys = Object.keys(all);
  const id = db.prepare(`INSERT INTO budget_entries (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...keys.map((k) => all[k])).lastInsertRowid;
  auditLog.record({ actor, action: "budget.create", object_type: "budget_entry", object_id: id,
    detail: `${d.kind} ${money(c.amount_ron_cents)}${c.status ? ` ${c.status}` : ""}` });
  return getEntryAfterWrite(actor, id);
}

// The writer may lack view_details (an author is always a manager today, but keep the answer safe).
function getEntryAfterWrite(actor, id) {
  const r = row(id);
  return can(actor, "budget.view_details") ? present(actor, r, plansFor([r])) : { id: r.id, kind: r.kind };
}

const TRACKED = ["entry_date", "amount_cents", "currency", "exchange_rate", "amount_ron_cents", "source_type", "source_name", "sponsor_id",
  "category", "description", "supplier", "status", "paid_by", "reimburse_to_member_id", "reimburse_to_name", "reimburse_status", "inventory_item_id", "notes"];

// patch: any field of the entry's kind; omitted fields keep their value.
function updateEntry(actor, id, patch) {
  const r = row(id);
  if (r.deleted_at) throw new DomainError("CONFLICT", "Înregistrarea a fost ștearsă și nu se mai modifică.");
  assertCan(actor, "budget.edit", r, "Doar autorul sau Team Leader-ul / Co-Leader-ul pot modifica înregistrarea.");
  const p = patch || {};
  const current = {
    date: r.entry_date, amount: ron(r.amount_cents), currency: r.currency, exchange_rate: r.exchange_rate, notes: r.notes,
    source_type: r.source_type, source_name: r.source_name, sponsor_id: r.sponsor_id, category: r.category, description: r.description,
    supplier: r.supplier, status: r.status, paid_by: r.paid_by, reimburse_status: r.reimburse_status,
    reimburse_to_member_id: r.reimburse_to_member_id, reimburse_to_name: r.reimburse_to_name, inventory_item_id: r.inventory_item_id,
  };
  const merged = { ...current };
  for (const k of Object.keys(current)) if (p[k] !== undefined) merged[k] = p[k];
  const c = columns(r.kind, merged);
  const changed = TRACKED.filter((k) => (c[k] ?? null) !== (r[k] ?? null));
  if (!changed.length) return getEntryAfterWrite(actor, r.id);
  db.prepare(`UPDATE budget_entries SET ${changed.map((k) => `${k} = ?`).join(", ")}, updated_by = ?, updated_at = ${stamp} WHERE id = ?`)
    .run(...changed.map((k) => c[k]), actor.id, r.id);
  const show = (k, v) => (k.endsWith("_cents") ? (v / 100).toFixed(2) : v == null ? "-" : String(v).slice(0, 40));
  auditLog.record({ actor, action: "budget.update", object_type: "budget_entry", object_id: r.id,
    detail: changed.map((k) => `${k.replace(/_cents$/, "")}: ${show(k, r[k])} → ${show(k, c[k])}`).join("; ").slice(0, 1000) });
  return getEntryAfterWrite(actor, r.id);
}

// Adds or replaces the proof / invoice. The old file is kept on disk: a replaced invoice stays traceable.
function attachFile(actor, id, file) {
  const r = row(id);
  if (r.deleted_at) throw new DomainError("CONFLICT", "Înregistrarea a fost ștearsă și nu se mai modifică.");
  assertCan(actor, "budget.edit", r, "Doar autorul sau Team Leader-ul / Co-Leader-ul pot modifica înregistrarea.");
  checkFile(file);
  const f = store(file);
  db.prepare(`UPDATE budget_entries SET file_name = ?, file_mime = ?, file_size = ?, stored_name = ?, updated_by = ?, updated_at = ${stamp} WHERE id = ?`)
    .run(f.file_name, f.file_mime, f.file_size, f.stored_name, actor.id, r.id);
  auditLog.record({ actor, action: "budget.file", object_type: "budget_entry", object_id: r.id,
    detail: r.stored_name ? `înlocuit (vechi: ${r.stored_name})` : "adăugat" });
  return getEntryAfterWrite(actor, r.id);
}

function openFile(actor, id) {
  assertCan(actor, "budget.view_details", null, "Documentele bugetului le văd conducerea, mentorii și cei care se ocupă de finanțare.");
  const r = row(id);
  if (!r.stored_name) throw new DomainError("NOT_FOUND", "Înregistrarea nu are document atașat.");
  const p = absPath(r.stored_name);
  if (!fs.existsSync(p)) throw new DomainError("NOT_FOUND", "Fișier negăsit pe disc.");
  return { path: p, name: r.file_name, mime: r.file_mime || "application/octet-stream" };
}

// Soft delete with a reason; the row stays (visible with include_deleted) and leaves every total.
function removeEntry(actor, id, { reason } = {}) {
  const r = row(id);
  assertCan(actor, "budget.delete", r, "Doar Team Leader-ul poate șterge înregistrări din buget (Art. 32.4).");
  if (r.deleted_at) throw new DomainError("CONFLICT", "Înregistrarea este deja ștearsă.");
  const why = cleanText(reason, "Motivul ștergerii", { required: true, max: 300 });
  db.prepare(`UPDATE budget_entries SET deleted_at = ${stamp}, deleted_by = ?, delete_reason = ? WHERE id = ?`).run(actor.id, why, r.id);
  auditLog.record({ actor, action: "budget.delete", object_type: "budget_entry", object_id: r.id,
    detail: `${r.kind} ${money(r.amount_ron_cents)}: ${why}`.slice(0, 500) });
  return { ok: true };
}

// lines: [{ category, amount }] - amount empty / null removes the line. Only the lines sent change.
function setPlan(actor, { season, lines } = {}) {
  assertCan(actor, "budget.manage_plan", null, "Bugetul pe sezon îl stabilesc Team Leader-ul și Co-Leader-ul (Art. 46.1).");
  const id = cleanSeason(season);
  if (!Array.isArray(lines) || !lines.length) throw new DomainError("INVALID", "Trimite cel puțin o categorie.");
  const clean = lines.map((l) => ({
    category: cleanKey(BUDGET.EXPENSE_CATEGORIES, l && l.category, "Categorie"),
    cents: l.amount === null || l.amount === undefined || l.amount === "" ? null : (/^0+([.,]0{1,2})?$/.test(String(l.amount).trim()) ? 0 : parseAmount(l.amount, "Bugetul")),
  }));
  const before = planMap(id);
  const changes = [];
  db.transaction(() => {
    for (const l of clean) {
      if ((before[l.category] ?? null) === l.cents) continue;
      if (l.cents === null) db.prepare("DELETE FROM budget_plan WHERE season = ? AND category = ?").run(id, l.category);
      else db.prepare(`INSERT INTO budget_plan (season, category, amount_cents, updated_by) VALUES (?, ?, ?, ?)
        ON CONFLICT(season, category) DO UPDATE SET amount_cents = excluded.amount_cents, updated_by = excluded.updated_by, updated_at = ${stamp}`)
        .run(id, l.category, l.cents, actor.id);
      changes.push(`${l.category}: ${before[l.category] == null ? "-" : (before[l.category] / 100).toFixed(2)} → ${l.cents == null ? "-" : (l.cents / 100).toFixed(2)}`);
    }
  })();
  if (changes.length) auditLog.record({ actor, action: "budget.plan", object_type: "budget_plan", detail: `${id} ${changes.join("; ")}`.slice(0, 1000) });
  return summary(actor, { season: id });
}

// Export (CSV / print) for the partner entity and the season report (Art. 46.3): the season's rows by date,
// with the running balance (income - paid expenses) starting from the balance carried over.
function ledger(actor, { season } = {}) {
  assertCan(actor, "budget.export", null, "Exportul bugetului îl fac conducerea, mentorii și cei care se ocupă de finanțare.");
  const id = cleanSeason(season);
  const range = seasonRange(id);
  const before = db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'incasare' THEN amount_ron_cents WHEN status = 'platita' THEN -amount_ron_cents ELSE 0 END), 0) c
    FROM budget_entries WHERE deleted_at IS NULL AND entry_date < ?`).get(range.from).c;
  const rows = db.prepare(`${SELECT} WHERE e.deleted_at IS NULL AND e.entry_date BETWEEN ? AND ? ORDER BY e.entry_date, e.id`).all(range.from, range.to);
  const plans = plansFor(rows);
  let running = before;
  const items = rows.map((r) => {
    if (r.kind === "incasare") running += r.amount_ron_cents;
    else if (r.status === "platita") running -= r.amount_ron_cents;
    return { ...present(actor, r, plans), balance_after: ron(running) };
  });
  const s = totals(range);
  return { season: id, from: range.from, to: range.to, partner: BUDGET.PARTNER, opening_balance: ron(before), closing_balance: ron(running),
    totals: { income: ron(s.income), spent: ron(s.paid), planned: ron(s.planned) }, items };
}

module.exports = { catalog, summary, homeCard, listEntries, getEntry, createEntry, updateEntry, attachFile, openFile, removeEntry, setPlan, ledger, parseAmount };
