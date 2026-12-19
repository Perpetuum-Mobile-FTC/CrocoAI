// Inventar — add parts from a photo (docs/design-inventar.md §5). The vision model proposes lines (catalog part,
// estimated count, confidence) that become a DRAFT; nothing reaches stock until the user confirms it (web: the
// confirm button; WhatsApp: „DA” through ai/pending.js). Only Claude reads images (ai/complete.completeVision).
const sharp = require("sharp");
const { z } = require("zod");
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const aiPolicy = require("../domain/ai-policy");
const inv = require("../domain/inventory");
const { normalizePhone } = require("../domain/phone");
const aiUsage = require("./ai-usage");
const inventory = require("./inventory");
const complete = require("../ai/complete"); // namespace import: tests replace completeVision
const providers = require("../ai/providers");
const waGateway = require("./wa-gateway"); // namespace import: tests replace sendWhatsApp

const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_LINES = 30;
const BURST_WINDOW_MS = 60 * 1000;
const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

const TEXT = {
  unavailable: "Recunoașterea pieselor din poză merge doar cu Claude, care nu e disponibil acum (asistentul rulează pe un model " +
    "de rezervă fără imagini). Încearcă mai târziu sau adaugă piesele manual din Inventar → Stoc.",
  unreadable: "N-am putut înțelege răspunsul AI pentru poza asta. Încearcă din nou, eventual cu o poză mai clară.",
  notImage: "Fișierul nu e o imagine pe care o pot citi (folosește JPG, PNG sau WebP).",
  waForbidden: "Doar membrii departamentului tehnic și conducerea pot adăuga piese în inventar.",
  waAck: "Am primit poza, caut piesele… (durează cam un minut)",
};

// ─── AI limits: the same ones as the chat (domain/ai-policy.js) ───────────────────────────────
function assertAiAllowed(actor, channel) {
  if (!providers.isConfigured()) throw new DomainError("UNAVAILABLE", "Asistentul AI nu e configurat încă.");
  const usage = aiUsage.todayUsage(actor.id);
  const limit = aiPolicy.dailyMemberLimit(actor);
  if (usage.callsToday >= limit) {
    aiUsage.recordFlag({ member_id: actor.id, channel, category: "limita" });
    throw new DomainError("LIMIT", `Ai atins limita zilnică de ${limit} apeluri AI. Mai încearcă mâine.`);
  }
  if (aiUsage.callsInWindow(actor.id, BURST_WINDOW_MS) >= aiPolicy.burstPerMinute()) {
    aiUsage.recordFlag({ member_id: actor.id, channel, category: "limita" });
    throw new DomainError("LIMIT", "Prea multe cereri AI într-un minut. Așteaptă puțin și încearcă din nou.");
  }
  if (usage.globalTokensToday >= aiPolicy.dailyTokenBudget()) {
    throw new DomainError("LIMIT", "Bugetul zilnic de AI al echipei s-a epuizat. Mai încearcă mâine.");
  }
}

// ≤ 1568 px JPEG (what the model sees anyway; fewer tokens). Throws INVALID for anything that is not an image.
async function prepareImage(buffer) {
  if (!buffer || !buffer.length) throw new DomainError("INVALID", "Alege o poză.");
  if (buffer.length > MAX_PHOTO_BYTES) throw new DomainError("INVALID", "Poza depășește 15 MB.");
  try {
    const out = await sharp(buffer).rotate().resize({ width: 1568, height: 1568, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
    return { mime: "image/jpeg", base64: out.toString("base64") };
  } catch {
    throw new DomainError("INVALID", TEXT.notImage);
  }
}

// ─── prompt + parsing ─────────────────────────────────────────────────────────────────────────
const SYSTEM = "Ești asistentul de inventar al unei echipe de robotică FTC. Primești o poză cu piese (goBILDA, REV, AndyMark etc.), " +
  "le identifici și le numeri. Răspunzi DOAR cu un obiect JSON valid, fără alt text.";

function buildPrompt(items) {
  const catalog = items.map((i) => `#${i.id} | ${i.sku || "-"} | ${i.name}`).join("\n");
  return [
    "Catalogul echipei (id | SKU | nume):",
    catalog,
    "",
    "Ce piese vezi în poză și câte bucăți din fiecare? Răspunde cu:",
    '{"items":[{"catalog_id":<id din catalog sau null>,"name":"<ce vezi, scurt>","quantity":<bucăți, întreg ≥ 1>,' +
      '"confidence":<0..1>,"note":"<opțional, scurt>"}]}',
    "Reguli: catalog_id doar dacă piesa se potrivește clar cu o linie din catalog, altfel null și descrii piesa în name. " +
      "Numeri bucăți individuale, nu pachete. Piesele identice le pui pe o singură linie. " +
      `Maxim ${MAX_LINES} de linii. Dacă în poză nu sunt piese de robotică, răspunzi {"items":[]}.`,
  ].join("\n");
}

const AiLine = z.object({
  catalog_id: z.coerce.number().int().nullable().optional(),
  sku: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  quantity: z.coerce.number(),
  confidence: z.coerce.number().optional(),
  note: z.string().nullable().optional(),
});
const AiReply = z.object({ items: z.array(AiLine) });

// Model text -> draft lines. Ids the model invented are dropped; the SKU is the second chance to match.
function parseReply(textOut, items) {
  const s = String(textOut || "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  let parsed;
  try { parsed = AiReply.parse(JSON.parse(s.slice(start, end + 1))); } catch { throw new DomainError("UNAVAILABLE", TEXT.unreadable); }
  const byId = new Map(items.map((i) => [i.id, i]));
  const bySku = new Map(items.filter((i) => i.sku).map((i) => [i.sku.toLowerCase(), i]));
  return parsed.items.slice(0, MAX_LINES).map((l) => {
    const hit = (l.catalog_id != null && byId.get(l.catalog_id)) || (l.sku && bySku.get(String(l.sku).toLowerCase())) || null;
    return {
      item_id: hit ? hit.id : null,
      name: String(l.name || (hit && hit.name) || "piesă necunoscută").slice(0, 200),
      quantity: Math.min(inv.MAX_QUANTITY, Math.max(1, Math.round(l.quantity) || 1)),
      confidence: Math.min(1, Math.max(0, Number.isFinite(l.confidence) ? l.confidence : 0.5)),
      note: l.note ? String(l.note).slice(0, 300) : null,
    };
  }).filter((l) => l.quantity >= 1);
}

// ─── drafts ───────────────────────────────────────────────────────────────────────────────────
function draftRow(id) {
  const d = db.prepare("SELECT * FROM inventory_drafts WHERE id = ?").get(Number(id));
  if (!d) throw new DomainError("NOT_FOUND", "Ciornă negăsită.");
  return d;
}

function presentDraft(d) {
  const lines = JSON.parse(d.lines_json).map((l, idx) => {
    const it = l.item_id ? db.prepare("SELECT id, name, sku, pack_size, category FROM inventory_items WHERE id = ?").get(l.item_id) : null;
    return { idx, ...l, item_id: it ? it.id : null, item: it || null };
  });
  return { id: d.id, status: d.status, channel: d.channel, location: d.location, model: d.model, created_at: d.created_at, decided_at: d.decided_at, lines };
}

// { buffer, location, channel } -> the new draft (status „ciorna”).
async function createDraft(actor, { buffer, location, channel = "web" } = {}) {
  assertCan(actor, "inventory.draft");
  const loc = location ? String(location).trim().slice(0, 120) || null : null;
  const image = await prepareImage(buffer);
  assertAiAllowed(actor, channel);
  const items = db.prepare("SELECT id, sku, name FROM inventory_items ORDER BY category, name").all();
  const r = await complete.completeVision({ system: SYSTEM, prompt: buildPrompt(items), image, member: actor, channel, agentDir: "crocoai-agent-vision" });
  if (!r.text) throw new DomainError("UNAVAILABLE", TEXT.unavailable);
  const lines = parseReply(r.text, items);
  const id = db.prepare("INSERT INTO inventory_drafts (created_by, channel, location, lines_json, model) VALUES (?, ?, ?, ?, ?)")
    .run(actor.id, channel === "wa" ? "wa" : "web", loc, JSON.stringify(lines), r.model || null).lastInsertRowid;
  return presentDraft(draftRow(id));
}

function listDrafts(actor) {
  assertCan(actor, "inventory.draft");
  return db.prepare("SELECT * FROM inventory_drafts WHERE status = 'ciorna' ORDER BY id DESC LIMIT 50").all()
    .filter((d) => can(actor, "inventory.draft", d)).map(presentDraft);
}

function getDraft(actor, id) {
  const d = draftRow(id);
  assertCan(actor, "inventory.draft", d);
  return presentDraft(d);
}

// payload (web): { location, condition, lines: [{ item_id?, new_name?, new_category?, quantity, include }] }.
// No payload (WhatsApp „DA”): the drafted lines that matched a catalog part, as proposed.
function confirmDraft(actor, id, payload) {
  const d = draftRow(id);
  assertCan(actor, "inventory.draft", d);
  if (d.status !== "ciorna") throw new DomainError("CONFLICT", d.status === "confirmata" ? "Ciorna a fost deja confirmată." : "Ciorna a fost anulată.");
  const p = payload || {};
  const lines = Array.isArray(p.lines)
    ? p.lines.filter((l) => l && l.include !== false)
    : JSON.parse(d.lines_json).filter((l) => l.item_id);
  if (!lines.length) throw new DomainError("INVALID", "Nu e nicio piesă de adăugat (bifează cel puțin una).");
  const location = p.location !== undefined ? p.location : d.location;
  const condition = p.condition || "neverificat";
  return db.transaction(() => {
    const added = [];
    for (const l of lines) {
      let itemId = l.item_id ? inventory.itemRow(l.item_id).id : null;
      if (!itemId) {
        if (!l.new_name) throw new DomainError("INVALID", "Alege piesa din catalog sau scrie numele unei piese noi pentru fiecare linie bifată.");
        itemId = inventory.createItem(actor, { name: l.new_name, category: l.new_category || "altele" }).id;
      }
      inventory.addStock(actor, itemId, { quantity: l.quantity, location, condition, reason: `Adăugat din poză (ciorna #${d.id})` }, { source: "poza" });
      added.push({ item_id: itemId, name: inventory.itemRow(itemId).name, quantity: Number(l.quantity) });
    }
    db.prepare(`UPDATE inventory_drafts SET status = 'confirmata', decided_at = ${stamp} WHERE id = ?`).run(d.id);
    return { draft: presentDraft(draftRow(d.id)), added };
  })();
}

function cancelDraft(actor, id) {
  const d = draftRow(id);
  assertCan(actor, "inventory.draft", d);
  if (d.status !== "ciorna") throw new DomainError("CONFLICT", "Ciorna nu mai e deschisă.");
  db.prepare(`UPDATE inventory_drafts SET status = 'anulata', decided_at = ${stamp} WHERE id = ?`).run(d.id);
  return presentDraft(draftRow(d.id));
}

// ─── WhatsApp (private chat, caption „inventar …”) ────────────────────────────────────────────
const CAPTION_RE = /^\s*(?:@?croco(?:ai)?[,:!.]?\s+)?inventar(?![\p{L}\p{N}])[\s,:.-]*/iu;
const isInventoryCaption = (text) => CAPTION_RE.test(String(text || ""));
const locationFromCaption = (text) => String(text || "").replace(CAPTION_RE, "").trim().slice(0, 120) || null;

// /wa/incoming: may this member send an inventory photo? -> { want_media } or { reply } (refusal).
function whatsAppRequest(member) {
  return can(member, "inventory.draft") ? { want_media: true, reply: TEXT.waAck } : { want_media: false, reply: TEXT.waForbidden };
}

function pct(c) { return `${Math.round(c * 100)}%`; }
function formatDraftLines(draft) {
  return draft.lines.map((l) => l.item
    ? `• ${l.quantity} × ${l.item.name}${l.item.sku ? ` (${l.item.sku})` : ""} — încredere ${pct(l.confidence)}`
    : `• ~${l.quantity} × nerecunoscută în catalog: ${l.name}`).join("\n");
}

// Text for the „DA” confirmation (ai/pending.js).
function confirmFromChat(actor, draftId) {
  const { added } = confirmDraft(actor, draftId);
  return `Am adăugat în stoc: ${added.map((a) => `${a.quantity} × ${a.name}`).join(", ")}.`;
}

// /wa/media for a private „inventar” photo: draft -> reply with the lines -> pending „DA”. Errors go back as text.
async function handleWhatsAppPhoto({ from, caption, data }) {
  const fromDigits = normalizePhone(from);
  const member = fromDigits ? db.prepare("SELECT * FROM members WHERE phone = ?").get(fromDigits) : null;
  if (!member) return null;
  const conversation = require("./conversation"); // lazy: conversation -> ai/pending -> this module
  const pending = require("../ai/pending");
  let reply;
  try {
    if (!can(member, "inventory.draft")) throw new DomainError("FORBIDDEN", TEXT.waForbidden);
    const draft = await createDraft(member, { buffer: Buffer.from(String(data || ""), "base64"), location: locationFromCaption(caption), channel: "wa" });
    const matched = draft.lines.filter((l) => l.item_id).length;
    if (!draft.lines.length) {
      reply = "N-am găsit piese de robotică în poză. Încearcă o poză mai de aproape, cu piesele întinse.";
    } else if (!matched) {
      reply = `Am văzut:\n${formatDraftLines(draft)}\n\nNiciuna nu se potrivește clar cu catalogul. Ciorna e în platformă (Inventar → Adaugă din poză), unde poți alege piesele.`;
    } else {
      pending.create(member, fromDigits, { type: "inventory_draft", draft_id: draft.id });
      reply = `Am găsit${draft.location ? ` (locație: ${draft.location})` : ""}:\n${formatDraftLines(draft)}\n\n` +
        `Adaug în stoc piesele recunoscute (${matched})? Răspunde DA în 10 minute. Poți corecta ciorna și în platformă: Inventar → Adaugă din poză.`;
    }
  } catch (err) {
    if (!(err instanceof DomainError)) console.error("[INVENTAR-WA]", err.stack || err.message);
    reply = err instanceof DomainError ? err.message : "Scuze, am o problemă tehnică cu poza. Încearcă din nou.";
  }
  const sent = await waGateway.sendWhatsApp(fromDigits, reply);
  if (sent) conversation.saveWaReply(fromDigits, reply, false);
  return reply;
}

module.exports = {
  createDraft, listDrafts, getDraft, confirmDraft, cancelDraft, confirmFromChat, parseReply, buildPrompt, prepareImage,
  isInventoryCaption, locationFromCaption, whatsAppRequest, handleWhatsAppPhoto, TEXT,
};
