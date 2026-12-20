const express = require("express");
const { decideOwnership, isLentToLucid } = require("../services/wa-ownership");
const conversation = require("../services/conversation");
const waGroups = require("../services/wa-groups");
const waMedia = require("../services/wa-media");
const inventoryPhotos = require("../services/inventory-photo");
const waGateway = require("../services/wa-gateway"); // namespace import so tests can mock sendWhatsApp
const notebook = require("../services/notebook");
const waPin = require("../services/wa-pin");
const waBurst = require("../services/wa-burst");
const waContext = require("../services/wa-context");
const pending = require("../ai/pending");
const { normalizePhone } = require("../domain/phone");
const { DomainError } = require("../domain/errors");

const router = express.Router();

// Group membership events from the gateway (someone left / was removed from a group). Same guard as /wa/incoming.
router.post("/wa/group-event", (req, res) => {
  if (req.headers["cf-connecting-ip"]) return res.status(403).json({ error: "Forbidden" });
  const secret = req.headers["x-wa-secret"];
  if (!secret || secret !== process.env.WA_SHARED_SECRET) return res.status(403).json({ error: "Forbidden" });
  const { groupId, type, phones } = req.body || {};
  res.json({ notified: require("../services/member-removal").onGroupLeave({ groupId, type, phones }) });
});

// The gateway reports what others (LUCID) sent from the team number to a member or a tracked group. { to, text, filename }
router.post("/wa/sent", (req, res) => {
  if (req.headers["cf-connecting-ip"]) return res.status(403).json({ error: "Forbidden" });
  const secret = req.headers["x-wa-secret"];
  if (!secret || secret !== process.env.WA_SHARED_SECRET) return res.status(403).json({ error: "Forbidden" });
  const { to, text, filename } = req.body || {};
  const isGroup = String(to || "").endsWith("@g.us");
  const chatId = isGroup ? String(to) : normalizePhone(to);
  const known = isGroup ? waGroups.isTracked(chatId) : !!conversation.memberByPhone(chatId);
  res.json({ noted: known && waContext.note(chatId, text, filename) });
});

router.post("/wa/incoming", (req, res) => {
  // Never reachable through the public tunnel - only the gateway container on the internal network.
  if (req.headers["cf-connecting-ip"]) return res.status(403).json({ error: "Forbidden" });
  const secret = req.headers["x-wa-secret"];
  if (!secret || secret !== process.env.WA_SHARED_SECRET) return res.status(403).json({ error: "Forbidden" });

  const { msgId, from, pushName, text, isGroup, groupId, groupName, mentioned, quotedFromMe, quotedMsgId, hasMedia, mediaType } = req.body || {};
  if (!from && !isGroup) return res.status(400).json({ error: "Missing from" });

  // Idempotency: a msgId already processed is ignored (design v2 §8).
  if (msgId) {
    try {
      if (!conversation.claimWaMessage(msgId)) return res.json({ handled: true });
    } catch (err) {
      console.error("[WA-INCOMING] idempotency insert failed:", err.code, err.message);
      return res.status(500).json({ handled: false });
    }
  }

  const ownerPhone = process.env.OWNER_PHONE || null;
  const fromDigits = from ? normalizePhone(from) : null;
  const member = conversation.memberByPhone(fromDigits);

  // Only tracked groups are processed/logged; unknown groups are recorded untracked and dropped.
  let groupTracked = false;
  if (isGroup) {
    const group = waGroups.upsertSeen(groupId, groupName);
    if (!group.tracked) {
      return res.json({ handled: true });
    }
    groupTracked = true;
  }

  // --- Poze cu consimțământ (design-phase2.md §5, §7): ask the gateway to push media from
  // tracked groups so it can be stored in an album, attributed to the sender if they're a member.
  // Caiet (docs/design-caiet-outreach.md §2): a private "croco jurnal: …" with a photo from a member -> the photo is
  // kept for the notebook entry the bot is about to draft.
  const wantNotebookPhoto = !isGroup && !!member && !!hasMedia && mediaType === "image" && notebook.isNotebookMessage(text);
  const wantMedia = (groupTracked && !!hasMedia && (mediaType === "image" || mediaType === "video")) || wantNotebookPhoto;

  const decision = decideOwnership({ from: fromDigits, text, isGroup, mentioned, quotedFromMe, member, ownerPhone, lentToLucid: !isGroup && isLentToLucid(fromDigits) });
  // Media-only messages (no text/caption) must never reach the AI agent, even if mentioned/quoted.
  if (hasMedia && !text) decision.shouldReply = false;

  // Inventar (docs/design-inventar.md §5): a private photo whose caption starts with „inventar” never reaches the agent;
  // with inventory rights we ask the gateway for the image (it arrives at /wa/media), otherwise we answer with the refusal.
  const inventoryPhoto = decision.handled && decision.shouldReply && !isGroup && !!member && !!hasMedia && mediaType === "image" &&
    inventoryPhotos.isInventoryCaption(decision.text);
  const inventoryAsk = inventoryPhoto ? inventoryPhotos.whatsAppRequest(member) : null;

  // Respond immediately; do the rest asynchronously so the gateway isn't blocked.
  res.json({ handled: decision.handled, ...(wantMedia || (inventoryAsk && inventoryAsk.want_media) ? { want_media: true } : {}) });
  if (!decision.handled) return;

  const chatId = isGroup ? groupId : fromDigits;
  const lineId = conversation.logWaIncoming({ chatId, fromDigits, pushName, text, isGroup, groupName });
  if (inventoryAsk) {
    waGateway.sendWhatsApp(chatId, inventoryAsk.reply)
      .then((sent) => { if (sent) conversation.saveWaReply(chatId, inventoryAsk.reply, false); })
      .catch((err) => console.error("[WA-INCOMING] inventar:", err.message));
    return;
  }
  // „dă pin la mesaj” (services/wa-pin.js): done by the gateway, answered without the AI. Not during onboarding. The answer to
  // „cât timp?” comes without a tag, so it is checked before shouldReply.
  if (member && !(member.onboarding_step > 0)) {
    const request = decision.shouldReply ? waPin.parse(decision.text) : null;
    const pin = request ? { chatId, from: fromDigits, request, msgId, quotedMsgId } : waPin.takeAnswer(chatId, fromDigits, decision.text);
    if (pin) {
      waPin.run(pin)
        .then(async (reply) => { if (await waGateway.sendWhatsApp(chatId, reply)) conversation.saveWaReply(chatId, reply, isGroup); })
        .catch((err) => console.error("[WA-INCOMING] pin:", err.message));
      return;
    }
  }
  // The rest of a burst („lucid” / „când e ședința?”) belongs to it even without a tag.
  const burstKey = `${chatId}|${fromDigits}`;
  if (!decision.shouldReply && !(decision.text && !hasMedia && waBurst.isOpen(burstKey))) return;

  const acked = waGateway.ack(msgId, true);
  // „DA”, onboarding answers: no waiting.
  const now = !!member && !isGroup && (member.onboarding_step > 0 || !!pending.findActive(member.id, chatId));
  waBurst.add(burstKey, { lineId, msgId, acked, text: decision.text }, async (items) => {
    const history = conversation.waHistory(chatId, fromDigits, items.map((i) => i.lineId));
    const last = items[items.length - 1];
    try {
      // Same pipeline as the web chat (services/conversation.js).
      await conversation.handleMessage({ actor: member, channel: "wa", chatId, text: items.map((i) => i.text).filter(Boolean).join("\n"), isGroup: !!isGroup, history, quotedMsgId: last.msgId });
    } finally {
      for (const i of items) i.acked.then(() => waGateway.ack(i.msgId, false)); // after „on”, or the reaction would stay
    }
  }, { now });
});

// Gateway push, following a want_media:true response above (design-phase2.md §7). Same guard as
// /wa/incoming. Body: { msgId, from, groupId, mediaType, mimetype, filename, caption, data (base64) }.
// Relies on server.js's global express.json() limit being large enough for a base64-encoded 25MB
// file (~34MB encoded) - bumped there alongside this route.
router.post("/wa/media", express.json({ limit: "40mb" }), async (req, res) => {
  if (req.headers["cf-connecting-ip"]) return res.status(403).json({ error: "Forbidden" });
  const secret = req.headers["x-wa-secret"];
  if (!secret || secret !== process.env.WA_SHARED_SECRET) return res.status(403).json({ error: "Forbidden" });

  // Private „inventar” photo (no group): answered on WhatsApp after the vision call, so the gateway is not kept waiting.
  const body = req.body || {};
  if (!body.groupId && body.mediaType === "image" && inventoryPhotos.isInventoryCaption(body.caption)) {
    res.json({ ok: true, inventory: true });
    inventoryPhotos.handleWhatsAppPhoto(body).catch((err) => console.error("[WA-MEDIA] inventar:", err.stack || err.message));
    return;
  }

  try {
    const result = await waMedia.store(body);
    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof DomainError) return res.status(err.code === "FORBIDDEN" ? 403 : 400).json({ error: err.message });
    console.error("[WA-MEDIA]", err.stack || err.message);
    res.status(500).json({ error: "Eroare internă de server" });
  }
});

module.exports = router;
