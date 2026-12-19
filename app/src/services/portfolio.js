// Portofoliu — planificator (docs/design-portofoliu.md §1, §2, §5): cover + up to 15 content pages, owners,
// award tags, status, due dates; award coverage; due-date reminders. Permissions: policy.js `portfolio.*`.
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const { AWARDS, AWARD_KEYS, CATEGORIES, STATUSES, STATUS_KEYS, coverage } = require("../domain/portfolio");
const { PORTFOLIO_MAX_CONTENT_PAGES, PORTFOLIO_ARTICLE } = require("../domain/rules");
const time = require("../domain/time");
const delivery = require("./delivery"); // namespace import so tests can mock deliver

const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const LINK = "/portofoliu";
const TITLE_MAX = 200;
const TEXT_MAX = 2000;

function ownersOf(pageIds) {
  if (!pageIds.length) return new Map();
  const rows = db.prepare(`SELECT o.page_id, m.id, m.full_name FROM portfolio_page_owners o JOIN members m ON m.id = o.member_id
    WHERE o.page_id IN (${pageIds.map(() => "?").join(",")}) ORDER BY m.full_name`).all(...pageIds);
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.page_id)) map.set(r.page_id, []);
    map.get(r.page_id).push({ id: r.id, name: r.full_name });
  }
  return map;
}

function decorate(rows) {
  const owners = ownersOf(rows.map((r) => r.id));
  return rows.map((r) => {
    const o = owners.get(r.id) || [];
    return { ...r, is_cover: !!r.is_cover, awards: JSON.parse(r.awards || "[]"), owners: o, owner_ids: o.map((x) => x.id) };
  });
}

function allPages() {
  return decorate(db.prepare("SELECT * FROM portfolio_pages ORDER BY position, id").all());
}

function pageRow(id) {
  const r = db.prepare("SELECT * FROM portfolio_pages WHERE id = ?").get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Pagină negăsită.");
  return decorate([r])[0];
}

const statusLabel = (k) => (STATUSES.find((s) => s.key === k) || {}).label || k;

function present(p, actor) {
  return {
    id: p.id, position: p.position, number: p.is_cover ? null : p.position, is_cover: p.is_cover,
    title: p.title, summary: p.summary, awards: p.awards, status: p.status, status_label: statusLabel(p.status),
    due_date: p.due_date, notes: p.notes, owners: p.owners, updated_at: p.updated_at,
    can_edit: can(actor, "portfolio.edit_page", p),
  };
}

function isPageOwner(memberId) {
  return !!db.prepare("SELECT 1 FROM portfolio_page_owners WHERE member_id = ?").get(Number(memberId));
}

// Everything the Planificare tab needs, in one call.
function overview(actor) {
  assertCan(actor, "portfolio.view");
  const pages = allPages();
  return {
    pages: pages.map((p) => present(p, actor)),
    coverage: coverage(pages),
    awards: AWARDS.map(({ key, label, section, portfolio_required, criteria }) => ({ key, label, section, portfolio_required, criteria })),
    categories: CATEGORIES,
    statuses: STATUSES,
    max_content_pages: PORTFOLIO_MAX_CONTENT_PAGES,
    can_manage: can(actor, "portfolio.manage"),
    can_upload: can(actor, "portfolio.upload_version", { is_page_owner: isPageOwner(actor.id) }),
    can_rehearse: can(actor, "portfolio.rehearsals_manage"),
  };
}

// ─── Validation ──────────────────────────────────────────────────────────────────────────────

function cleanTitle(v) {
  const t = String(v || "").trim();
  if (!t) throw new DomainError("INVALID", "Titlul paginii e obligatoriu.");
  if (t.length > TITLE_MAX) throw new DomainError("INVALID", `Titlul are maximum ${TITLE_MAX} de caractere.`);
  return t;
}
function cleanText(v, label) {
  const s = String(v == null ? "" : v).trim();
  if (s.length > TEXT_MAX) throw new DomainError("INVALID", `${label} are maximum ${TEXT_MAX} de caractere.`);
  return s || null;
}
function cleanAwards(v) {
  const list = Array.isArray(v) ? v.map((x) => String(x).toLowerCase()) : [];
  const bad = list.filter((k) => !AWARD_KEYS.includes(k));
  if (bad.length) throw new DomainError("INVALID", `Premiu necunoscut: ${bad.join(", ")}.`);
  return [...new Set(list)];
}
function cleanStatus(v) {
  if (!STATUS_KEYS.includes(v)) throw new DomainError("INVALID", "Status invalid (neînceput, ciornă, review sau gata).");
  return v;
}
function cleanDate(v) {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
  if (!ok) throw new DomainError("INVALID", "Data invalidă (AAAA-LL-ZZ).");
  return s;
}
function cleanOwners(v) {
  const ids = [...new Set((Array.isArray(v) ? v : []).map(Number))];
  if (ids.some((id) => !Number.isInteger(id))) throw new DomainError("INVALID", "Responsabili invalizi.");
  for (const id of ids) {
    const m = db.prepare("SELECT status FROM members WHERE id = ?").get(id);
    if (!m || !["activ", "pauza"].includes(m.status)) throw new DomainError("INVALID", "Responsabilul trebuie să fie un membru activ.");
  }
  return ids;
}

function setOwners(pageId, ids) {
  db.prepare("DELETE FROM portfolio_page_owners WHERE page_id = ?").run(pageId);
  const ins = db.prepare("INSERT INTO portfolio_page_owners (page_id, member_id) VALUES (?, ?)");
  for (const id of ids) ins.run(pageId, id);
}

// ─── Writes ──────────────────────────────────────────────────────────────────────────────────

function contentCount() {
  return db.prepare("SELECT COUNT(*) AS n FROM portfolio_pages WHERE is_cover = 0").get().n;
}

function createPage(actor, data = {}) {
  assertCan(actor, "portfolio.manage", null, "Doar conducerea și departamentul non-tehnic adaugă pagini în portofoliu.");
  if (contentCount() >= PORTFOLIO_MAX_CONTENT_PAGES) {
    throw new DomainError("INVALID", `Portofoliul are deja ${PORTFOLIO_MAX_CONTENT_PAGES} pagini de conținut (plus coperta); jurații nu citesc mai mult.`, PORTFOLIO_ARTICLE);
  }
  const owners = data.owner_ids !== undefined ? cleanOwners(data.owner_ids) : [];
  const vals = {
    title: cleanTitle(data.title), summary: cleanText(data.summary, "Rezumatul"), awards: cleanAwards(data.awards),
    status: data.status ? cleanStatus(data.status) : "neinceput", due_date: cleanDate(data.due_date), notes: cleanText(data.notes, "Notele"),
  };
  const id = db.transaction(() => {
    const pos = db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS p FROM portfolio_pages").get().p;
    const newId = db.prepare(`INSERT INTO portfolio_pages (position, title, summary, awards, status, due_date, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(pos, vals.title, vals.summary, JSON.stringify(vals.awards), vals.status, vals.due_date, vals.notes, actor.id).lastInsertRowid;
    setOwners(newId, owners);
    return newId;
  })();
  return present(pageRow(id), actor);
}

// Content fields: portfolio.edit_page (editors + the page's owners); the owner list: portfolio.manage.
function updatePage(actor, id, patch = {}) {
  const p = pageRow(id);
  assertCan(actor, "portfolio.edit_page", p, "Pagina o editează responsabilii ei, conducerea și departamentul non-tehnic.");
  if (patch.owner_ids !== undefined) assertCan(actor, "portfolio.manage", null, "Doar conducerea și departamentul non-tehnic schimbă responsabilii.");
  const sets = [];
  const vals = [];
  const set = (col, v) => { sets.push(`${col} = ?`); vals.push(v); };
  if (patch.title !== undefined) set("title", cleanTitle(patch.title));
  if (patch.summary !== undefined) set("summary", cleanText(patch.summary, "Rezumatul"));
  if (patch.notes !== undefined) set("notes", cleanText(patch.notes, "Notele"));
  if (patch.awards !== undefined) {
    const awards = cleanAwards(patch.awards);
    if (p.is_cover && awards.length) throw new DomainError("INVALID", "Coperta nu se evaluează pentru premii.", PORTFOLIO_ARTICLE);
    set("awards", JSON.stringify(awards));
  }
  if (patch.status !== undefined) set("status", cleanStatus(patch.status));
  if (patch.due_date !== undefined) {
    const d = cleanDate(patch.due_date);
    set("due_date", d);
    if (d !== p.due_date) set("due_reminded", null);
  }
  const owners = patch.owner_ids !== undefined ? cleanOwners(patch.owner_ids) : null;
  db.transaction(() => {
    if (sets.length) db.prepare(`UPDATE portfolio_pages SET ${sets.join(", ")}, updated_at = ${stamp} WHERE id = ?`).run(...vals, p.id);
    if (owners) setOwners(p.id, owners);
  })();
  return present(pageRow(p.id), actor);
}

function renumber() {
  const rows = db.prepare("SELECT id FROM portfolio_pages WHERE is_cover = 0 ORDER BY position, id").all();
  const upd = db.prepare("UPDATE portfolio_pages SET position = ? WHERE id = ?");
  rows.forEach((r, i) => upd.run(i + 1, r.id));
}

function deletePage(actor, id) {
  assertCan(actor, "portfolio.manage", null, "Doar conducerea și departamentul non-tehnic șterg pagini din portofoliu.");
  const p = pageRow(id);
  if (p.is_cover) throw new DomainError("INVALID", "Coperta nu se poate șterge (A201.A: portofoliul are o copertă cu numărul echipei).", PORTFOLIO_ARTICLE);
  db.transaction(() => {
    db.prepare("DELETE FROM portfolio_pages WHERE id = ?").run(p.id);
    renumber();
  })();
  return { ok: true };
}

// ids = every content page, in the new order (the cover stays first).
function reorder(actor, ids) {
  assertCan(actor, "portfolio.manage", null, "Doar conducerea și departamentul non-tehnic schimbă ordinea paginilor.");
  const wanted = (Array.isArray(ids) ? ids : []).map(Number);
  const current = db.prepare("SELECT id FROM portfolio_pages WHERE is_cover = 0").all().map((r) => r.id);
  const same = wanted.length === current.length && new Set(wanted).size === wanted.length && wanted.every((id) => current.includes(id));
  if (!same) throw new DomainError("INVALID", "Ordinea trebuie să conțină exact toate paginile de conținut.");
  const upd = db.prepare("UPDATE portfolio_pages SET position = ? WHERE id = ?");
  db.transaction(() => wanted.forEach((id, i) => upd.run(i + 1, id)))();
  return overview(actor);
}

// Acasă: the actor's own pages that are not done yet, by due date.
function myOpenPages(actor) {
  assertCan(actor, "portfolio.view");
  return allPages()
    .filter((p) => p.owner_ids.includes(actor.id) && p.status !== "gata")
    .sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999") || a.position - b.position)
    .map((p) => ({ id: p.id, number: p.is_cover ? null : p.position, title: p.title, status: p.status, status_label: statusLabel(p.status), due_date: p.due_date }));
}

// reminder-scheduler, every tick: from 09:00 Europe/Bucharest on a page's due date, its active owners get one
// reminder (like „Task scadent azi”), unless the page is done. due_reminded = the date already reminded about.
async function remindDuePages(now = new Date()) {
  const local = time.utcToBucharest(now.getTime());
  if (local.time < "09:00") return 0;
  const pages = allPages().filter((p) => p.due_date === local.date && p.status !== "gata" && p.due_reminded !== p.due_date);
  for (const p of pages) {
    const label = p.is_cover ? "Coperta" : `Pagina ${p.position}`;
    for (const o of p.owners) {
      const m = db.prepare("SELECT status FROM members WHERE id = ?").get(o.id);
      if (!m || m.status !== "activ") continue;
      await delivery.deliver(o.id, { type: "reminder", title: "Portofoliu: termen azi", body: `${label}: ${p.title}`, link: LINK,
        whatsappText: `Portofoliu: ${label.toLowerCase()} „${p.title}” are termen azi (status: ${statusLabel(p.status)}).`, waVia: "direct" });
    }
    db.prepare("UPDATE portfolio_pages SET due_reminded = ? WHERE id = ?").run(p.due_date, p.id);
  }
  return pages.length;
}

module.exports = { overview, createPage, updatePage, deletePage, reorder, myOpenPages, remindDuePages, isPageOwner, allPages };
