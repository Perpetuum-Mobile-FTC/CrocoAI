// One way out for every personal notification (design-aplicatii-mobile.md "Push sau WhatsApp"): the in-app
// notification, then push to the member's reachable devices, or WhatsApp when no push got through.
// The channel decision lives in domain/delivery.js; this file only does the I/O. Never throws to the caller.
const db = require("../db");
const { channels } = require("../domain/delivery");

// Lazy namespace lookups, so tests that swap waGateway.sendWhatsApp / global.fetch keep working.
const DEFAULT_DEPS = {
  transports: undefined, // push/index.js default (real APNs + ntfy)
  now: () => Date.now(),
  sendWhatsApp: (to, text) => require("./wa-gateway").sendWhatsApp(to, text),
  enqueue: (to, text) => require("./wa-queue").enqueue(to, text),
};

// opts: { type, title, body, link, whatsappText, inApp = true, alwaysWhatsapp = false, waVia = "queue" | "direct" }.
// No whatsappText -> never WhatsApp (in-app + push only). -> { push: devices reached, whatsapp: sent/queued }.
async function deliver(memberId, opts, deps = {}) {
  const { type, title, body, link, whatsappText, inApp = true, alwaysWhatsapp = false, waVia = "queue" } = opts || {};
  const d = { ...DEFAULT_DEPS, ...deps };
  const result = { push: 0, whatsapp: false };
  try {
    const member = db.prepare("SELECT * FROM members WHERE id = ?").get(memberId);
    if (!member) return result;
    const notifications = require("./notifications");
    const devices = require("./devices");
    const push = require("./push");
    if (inApp) notifications.create(member.id, type, title, body, link);

    // No await before this point when there is no reachable device: the WhatsApp send starts synchronously, as before.
    const ch = channels({ devices: devices.forMember(member.id), now: d.now(), alwaysWhatsapp });
    if (ch.push.length) {
      // Minimal content on the lock screen (spec: short title + link); details open in the app.
      let badge = null; // cosmetic: a failed count must not cost the push or the WhatsApp fallback
      try { badge = devices.badgeCount(member.id); } catch (err) { console.error(`[DELIVERY] badge ${memberId}: ${err.message}`); }
      const payload = { title: "CrocoAI", body: title, link, badge };
      const sent = await Promise.all(ch.push.map((dev) => push.sendToDevice(dev, payload, d.transports)));
      sent.forEach((r, i) => {
        if (r.ok) result.push++;
        else if (r.dead) devices.markDead(ch.push[i].id);
      });
    }

    if (!whatsappText || (result.push > 0 && !alwaysWhatsapp)) return result;
    const phone = require("./members").whatsappPhone(member);
    if (!phone) return result;
    if (waVia === "direct") result.whatsapp = !!(await d.sendWhatsApp(phone, whatsappText));
    else { d.enqueue(phone, whatsappText); result.whatsapp = true; }
    if (result.whatsapp && type !== "ai_crisis") require("./wa-context").note(phone, whatsappText);
  } catch (err) {
    console.error(`[DELIVERY] member ${memberId} (${type}): ${err.message}`);
  }
  return result;
}

module.exports = { deliver };
