// Removing a member from the team (policy members.remove: active TL, co-leader or mentor): status 'iesit' (no more
// login, medical sheet destroyed - Art. 41.8), out of the CrocoAI groups and out of every tracked WhatsApp group.
// The reverse signal: when someone leaves a tracked WhatsApp group by themselves, the people who may remove them get
// an in-app + push notification with a link to the profile (nobody is removed automatically - Luca, 2026-12-19).
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const members = require("./members");

const digits = (p) => String(p || "").replace(/\D/g, "");

function requireMember(id) {
  const m = db.prepare("SELECT * FROM members WHERE id = ?").get(Number(id));
  if (!m) throw new DomainError("NOT_FOUND", "Membru negăsit.");
  return m;
}

// -> { member, groups_removed, whatsapp: [{ group, ok, message }] }. WhatsApp failures are reported, not thrown:
// the member is already out of the team; a group they were not in answers 404 and counts as done.
async function remove(actor, id, { reason } = {}, deps = {}) {
  const m = requireMember(id);
  assertCan(actor, "members.remove", m, "Doar Team Leader-ul, Co-Leader-ul sau un mentor pot elimina un membru (un cont de lider doar Team Leader-ul).");
  if (m.status === "iesit") throw new DomainError("INVALID", "Membrul a ieșit deja din echipă.");
  const why = String(reason || "").trim().slice(0, 500) || "eliminat din echipă";
  const member = members.applyStatus(actor, m, "iesit", why);
  const groupsRemoved = db.prepare("DELETE FROM team_members WHERE member_id = ?").run(m.id).changes;

  const whatsapp = [];
  const phone = digits(m.phone);
  if (phone && !String(m.phone).startsWith("pending-")) {
    const gateway = deps.groupParticipants || ((a) => require("./wa-gateway").groupParticipants(a));
    for (const g of db.prepare("SELECT group_id, name FROM wa_groups WHERE tracked = 1").all()) {
      const r = await gateway({ groupId: g.group_id, phone, action: "remove" });
      whatsapp.push({ group: g.name || g.group_id, ok: !!r.ok || r.code === 404, message: r.message || "" });
    }
  }
  require("./audit-log").record({ actor, action: "members.remove", member_id: m.id, object_type: "member", object_id: m.id,
    detail: `grupuri CrocoAI: ${groupsRemoved}; WhatsApp: ${whatsapp.filter((w) => w.ok).length}/${whatsapp.length}` });
  return { member, groups_removed: groupsRemoved, whatsapp };
}

// Gateway event (POST /wa/group-event): { groupId, type: 'leave' | 'remove', phones: [...], byBot }. Only a member who
// left by themselves (type 'leave') from a tracked group raises the alert; removals made by the bot or by an admin
// are not news. -> number of people notified.
function onGroupLeave({ groupId, type, phones } = {}, deps = {}) {
  if (type !== "leave" || !Array.isArray(phones) || !phones.length) return 0;
  const group = db.prepare("SELECT * FROM wa_groups WHERE group_id = ? AND tracked = 1").get(String(groupId || ""));
  if (!group) return 0;
  const deliver = deps.deliver || ((mid, opts) => require("./delivery").deliver(mid, opts));
  let notified = 0;
  for (const phone of phones.map(digits).filter(Boolean)) {
    const m = db.prepare("SELECT * FROM members WHERE status != 'iesit'").all().find((x) => digits(x.phone) === phone);
    if (!m) continue;
    const title = `${m.full_name} a ieșit din grupul ${group.name || "echipei"}`;
    const body = "A ieșit singur din grupul de WhatsApp. Dacă a plecat din echipă, îl poți elimina din profilul lui.";
    const recipients = db.prepare("SELECT * FROM members WHERE status = 'activ' AND id != ?").all(m.id).filter((r) => can(r, "members.remove", m));
    for (const r of recipients) {
      deliver(r.id, { type: "member_left_group", title, body, link: `/membri/${m.id}` }); // no whatsappText: never a DM
      notified++;
    }
  }
  return notified;
}

module.exports = { remove, onGroupLeave };
