// Decides whether CrocoAI owns an incoming WhatsApp message, per the ownership rules:
// - group message: always logged/handled; reply only if mentioned, called by name („lucid”) or replying to our own message, and
//   only to an activ/pauza member (A4: ex-members, alumni and strangers can't use the bot in groups)
// - private from OWNER_PHONE: handled only if text starts with "croco" (prefix stripped)
// - private from a member lent to LUCID for a while (WA_LUCID_HANDOFF): handled only if it starts with "croco"
// - private from an active/onboarding member: handled, reply
// - anyone else: not handled (forwarded to LUCID)
const CROCO_PREFIX = /^@?croco(?:ai)?(?![a-z0-9])[,:!.]?\s*/i;

// The number is saved as LUCID, so people call it by name instead of tagging it. A whole word, not a link (lucid.example.com).
const CALLED_BY_NAME = /(?<![\p{L}\p{N}_./@-])@?lucid(?![\p{L}\p{N}_]|\.[\p{L}\p{N}])/iu;

// WA_LUCID_HANDOFF = "phone,phone"; WA_LUCID_HANDOFF_UNTIL = ISO date with offset. Without a valid future date nothing is
// handed over, so a forgotten list can never take a member away from CrocoAI for good.
function isLentToLucid(from, env = process.env, now = Date.now()) {
  const until = Date.parse(env.WA_LUCID_HANDOFF_UNTIL || "");
  if (!from || !(until > now)) return false;
  return (env.WA_LUCID_HANDOFF || "").split(",").map((p) => p.trim()).includes(from);
}

function decideOwnership({ from, text, isGroup, mentioned, quotedFromMe, member, ownerPhone, lentToLucid = false }) {
  if (isGroup) {
    const canUse = !!member && (member.status === "activ" || member.status === "pauza");
    return { handled: true, shouldReply: !!(mentioned || quotedFromMe || CALLED_BY_NAME.test(text || "")) && canUse, text };
  }

  if (from === ownerPhone) {
    const trimmed = (text || "").trim();
    const match = trimmed.match(CROCO_PREFIX);
    if (match) return { handled: true, shouldReply: true, text: trimmed.slice(match[0].length) };
    return { handled: false, shouldReply: false, text };
  }

  // Onboarding questions stay with CrocoAI: LUCID would not know what the answer belongs to.
  if (lentToLucid && !(member && member.onboarding_step > 0) && !CROCO_PREFIX.test((text || "").trim())) {
    return { handled: false, shouldReply: false, text };
  }

  if (member && (member.status === "activ" || member.status === "pauza" || member.onboarding_step > 0)) {
    return { handled: true, shouldReply: true, text };
  }

  return { handled: false, shouldReply: false, text };
}

module.exports = { decideOwnership, isLentToLucid };
