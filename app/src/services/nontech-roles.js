// Roluri în Departamentul Non-Tehnic (docs/design-roluri-nontehnic.md). Catalog: domain/nontech-roles.js;
// who chooses / manages / views: policy nontech_roles.*. Groups are made only through services/groups.js.
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const catalogDef = require("../domain/nontech-roles");
const groups = require("./groups");
const { deliver } = require("./delivery");

const LINK = "/echipa?tab=rolul-meu";
const NOTIFY_TITLE = "Alege-ți rolul în Non-Tehnic";
const NOTIFY_BODY = "Departamentul Non-Tehnic are 4 echipe noi. Alege-ți echipa și rolul în CrocoAI (Echipă → Rolul meu).";

const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const SELECT_CHOICE = "SELECT c.*, b.full_name AS chosen_by_name FROM nontech_choices c LEFT JOIN members b ON b.id = c.chosen_by";

function round() {
  return db.prepare("SELECT * FROM nontech_round WHERE id = 1").get() || { locked: 0 };
}

function requireMember(id) {
  const m = db.prepare("SELECT * FROM members WHERE id = ?").get(id);
  if (!m) throw new DomainError("NOT_FOUND", "Membru negăsit.");
  return m;
}

function eligibleMembers(actor) {
  return db.prepare("SELECT * FROM members WHERE status = 'activ' ORDER BY full_name COLLATE NOCASE").all()
    .filter((m) => can(actor, "nontech_roles.eligible", m));
}

function teamRows() {
  return new Map(db.prepare("SELECT * FROM nontech_teams").all().map((r) => [r.team_key, r]));
}

// Current choices of members who are still eligible: member_id -> row.
function choicesOf(actor) {
  const eligible = new Map(eligibleMembers(actor).map((m) => [m.id, m]));
  const rows = db.prepare(SELECT_CHOICE).all();
  return { eligible, choices: new Map(rows.filter((r) => eligible.has(r.member_id)).map((r) => [r.member_id, r])) };
}

// Valid area leads: area key -> member id (the lead still eligible and still in the area's team).
function areaLeads(choices) {
  const out = new Map();
  for (const r of db.prepare("SELECT * FROM nontech_area_leads").all()) {
    const a = catalogDef.area(r.area_key);
    const c = choices.get(r.member_id);
    if (a && c && c.team_key === a.team) out.set(a.key, r.member_id);
  }
  return out;
}

function roleView(key) {
  if (!key) return null;
  const r = catalogDef.role(key);
  if (!r) return { key, label: key };
  return { key, label: r.label, team_key: r.team_key, team_label: r.team_label, does: r.does, deliverable: r.deliverable, awards: r.awards };
}

function choiceView(row, teams = teamRows()) {
  const t = catalogDef.team(row.team_key);
  const tr = teams.get(row.team_key);
  const leads = db.prepare("SELECT area_key FROM nontech_area_leads WHERE member_id = ?").all(row.member_id)
    .map((r) => catalogDef.area(r.area_key)).filter((a) => a && a.team === row.team_key);
  return {
    areas: leads.map((a) => ({ key: a.key, label: a.label })),
    team_key: row.team_key,
    team_label: t ? t.label : row.team_key,
    primary: roleView(row.primary_role),
    secondary: roleView(row.secondary_role),
    is_coordinator: !!tr && tr.coordinator_id === row.member_id,
    chosen_by_self: row.chosen_by === row.member_id,
    chosen_by_name: row.chosen_by_name || null,
    updated_at: row.updated_at,
  };
}

// Writes a member's choice; a member who leaves a team stops being its coordinator.
function save(memberId, c, byId) {
  db.transaction(() => {
    db.prepare(`INSERT INTO nontech_choices (member_id, team_key, primary_role, secondary_role, chosen_by, updated_at)
      VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(member_id) DO UPDATE SET team_key = excluded.team_key, primary_role = excluded.primary_role,
        secondary_role = excluded.secondary_role, chosen_by = excluded.chosen_by, updated_at = excluded.updated_at`)
      .run(memberId, c.team_key, c.primary_role, c.secondary_role, byId);
    db.prepare("UPDATE nontech_teams SET coordinator_id = NULL WHERE coordinator_id = ? AND team_key <> ?").run(memberId, c.team_key);
    const keep = catalogDef.areasOf(c.team_key).map((a) => a.key);
    db.prepare(`DELETE FROM nontech_area_leads WHERE member_id = ? AND area_key NOT IN (${keep.map(() => "?").join(",") || "''"})`).run(memberId, ...keep);
  })();
}

function validated(data) {
  const c = catalogDef.validateChoice(data);
  if (c.error) throw new DomainError("INVALID", c.error);
  return c;
}

// One member's role: { member_id, name, eligible, choice | null }.
function roleOf(actor, memberId) {
  assertCan(actor, "nontech_roles.view");
  const m = requireMember(memberId);
  const eligible = can(actor, "nontech_roles.eligible", m);
  const row = eligible ? db.prepare(`${SELECT_CHOICE} WHERE c.member_id = ?`).get(m.id) : null;
  return { member_id: m.id, name: m.full_name, eligible, choice: row ? choiceView(row) : null };
}

// Who is in which team. `team` (optional): a team key / name, or a role name (-> its team).
function roster(actor, { team } = {}) {
  assertCan(actor, "nontech_roles.view");
  let list = catalogDef.activeCatalog();
  if (team && String(team).trim()) {
    const q = fold(team);
    const hit = list.filter((t) => t.key === q || fold(t.label).includes(q));
    const byRole = hit.length ? [] : list.filter((t) => t.roles.some((r) => fold(r.label).includes(q)));
    list = hit.length ? hit : byRole;
    if (!list.length) {
      throw new DomainError("NOT_FOUND", `Nu există echipa „${String(team).trim()}”. Echipele Non-Tehnic: ${catalogDef.activeCatalog().map((t) => t.label).join(", ")}.`);
    }
  }
  const { eligible, choices } = choicesOf(actor);
  const trs = teamRows();
  const leads = areaLeads(choices);
  const name = (id) => eligible.get(id).full_name;
  return {
    locked: !!round().locked,
    teams: list.map((t) => {
      const tr = trs.get(t.key);
      const mine = [...choices.values()].filter((c) => c.team_key === t.key);
      const coord = tr && tr.coordinator_id && mine.some((c) => c.member_id === tr.coordinator_id) ? tr.coordinator_id : null;
      return {
        key: t.key, label: t.label,
        coordinator: coord ? { id: coord, name: name(coord) } : null,
        areas: catalogDef.areasOf(t.key).map((a) => ({ key: a.key, label: a.label, lead: leads.has(a.key) ? { id: leads.get(a.key), name: name(leads.get(a.key)) } : null })),
        members: mine.map((c) => ({ id: c.member_id, name: name(c.member_id), primary: roleView(c.primary_role).label,
          secondary: c.secondary_role ? roleView(c.secondary_role).label : null, is_coordinator: c.member_id === coord }))
          .sort((a, b) => a.name.localeCompare(b.name, "ro")),
        // Members of other teams who help here with their secondary role.
        helpers: [...choices.values()].filter((c) => c.team_key !== t.key && c.secondary_role && roleView(c.secondary_role).team_key === t.key)
          .map((c) => ({ id: c.member_id, name: name(c.member_id), role: roleView(c.secondary_role).label })),
      };
    }),
  };
}

// The page: catalog, round, my choice, the teams.
function overview(actor) {
  assertCan(actor, "nontech_roles.view");
  const me = requireMember(actor.id);
  const r = round();
  const eligible = can(actor, "nontech_roles.eligible", me);
  const row = eligible ? db.prepare(`${SELECT_CHOICE} WHERE c.member_id = ?`).get(me.id) : null;
  return {
    teams: catalogDef.activeCatalog(),
    locked: !!r.locked,
    can_manage: can(actor, "nontech_roles.manage"),
    me: { eligible, can_choose: can(actor, "nontech_roles.choose", { ...me, locked: !!r.locked }), choice: row ? choiceView(row) : null,
      leads: ledTeam(actor) },
    roster: roster(actor).teams,
  };
}

// The member picks for themself. data: { team, primary_role, secondary_role? }
function choose(actor, data) {
  const me = requireMember(actor.id);
  const locked = !!round().locked;
  const msg = !can(actor, "nontech_roles.eligible", me) ? "Doar membrii Departamentului Non-Tehnic își aleg aici echipa și rolul."
    : "Runda de alegere e închisă. Pentru o schimbare, vorbește cu șeful Departamentului Non-Tehnic.";
  assertCan(actor, "nontech_roles.choose", { ...me, locked }, msg);
  save(me.id, validated(data), actor.id);
  return roleOf(actor, me.id);
}

function requireManagedMember(actor, memberId) {
  assertCan(actor, "nontech_roles.manage", undefined, "Doar șeful Non-Tehnic, Team Leader-ul sau Co-Leader-ul pot face asta.");
  const m = requireMember(memberId);
  if (!can(actor, "nontech_roles.eligible", m)) throw new DomainError("INVALID", `${m.full_name} nu e membru activ al Departamentului Non-Tehnic.`);
  return m;
}

// The head sets / corrects a member's choice (also after the round is locked).
function assign(actor, memberId, data) {
  const m = requireManagedMember(actor, memberId);
  save(m.id, validated(data), actor.id);
  return roleOf(actor, m.id);
}

function clear(actor, memberId) {
  const m = requireManagedMember(actor, memberId);
  db.transaction(() => {
    db.prepare("DELETE FROM nontech_choices WHERE member_id = ?").run(m.id);
    db.prepare("UPDATE nontech_teams SET coordinator_id = NULL WHERE coordinator_id = ?").run(m.id);
    db.prepare("DELETE FROM nontech_area_leads WHERE member_id = ?").run(m.id);
  })();
  return { ok: true };
}

function setLocked(actor, locked) {
  assertCan(actor, "nontech_roles.manage", undefined, "Doar șeful Non-Tehnic, Team Leader-ul sau Co-Leader-ul pot închide runda.");
  if (typeof locked !== "boolean") throw new DomainError("INVALID", "Valoare invalidă (locked: true / false).");
  db.prepare("UPDATE nontech_round SET locked = ?, changed_by = ?, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = 1").run(locked ? 1 : 0, actor.id);
  return { locked };
}

// data: { team, member_id | null } — the coordinator must have chosen that team.
function setCoordinator(actor, data) {
  assertCan(actor, "nontech_roles.manage", undefined, "Doar șeful Non-Tehnic, Team Leader-ul sau Co-Leader-ul pot numi coordonatori.");
  const d = data || {};
  const t = catalogDef.team(d.team);
  if (!t || t.retired) throw new DomainError("INVALID", "Echipă necunoscută.");
  let id = null;
  if (d.member_id) {
    const m = requireManagedMember(actor, d.member_id);
    const row = db.prepare("SELECT * FROM nontech_choices WHERE member_id = ?").get(m.id);
    if (!row || row.team_key !== t.key) throw new DomainError("INVALID", `Coordonatorul trebuie să facă parte din echipa ${t.label}.`);
    id = m.id;
  }
  db.prepare(`INSERT INTO nontech_teams (team_key, coordinator_id) VALUES (?, ?)
    ON CONFLICT(team_key) DO UPDATE SET coordinator_id = excluded.coordinator_id`).run(t.key, id);
  return { team: t.key, coordinator_id: id };
}

// The head's matrix: every eligible member with their choice, roles per team, who is missing.
function board(actor) {
  assertCan(actor, "nontech_roles.manage", undefined, "Doar șeful Non-Tehnic, Team Leader-ul sau Co-Leader-ul văd alegerile tuturor.");
  const { eligible, choices } = choicesOf(actor);
  const trs = teamRows();
  const leads = areaLeads(choices);
  const r = round();
  const by = r.changed_by ? db.prepare("SELECT full_name FROM members WHERE id = ?").get(r.changed_by) : null;
  const members = [...eligible.values()].map((m) => ({
    id: m.id, name: m.full_name, role: m.role, department: m.department,
    choice: choices.has(m.id) ? choiceView(choices.get(m.id), trs) : null,
  }));
  const holders = (key, field) => [...choices.values()].filter((c) => c[field] === key).map((c) => ({ id: c.member_id, name: eligible.get(c.member_id).full_name }));
  const teams = catalogDef.activeCatalog().map((t) => {
    const tr = trs.get(t.key);
    return {
      key: t.key, label: t.label,
      coordinator_id: tr && tr.coordinator_id && choices.has(tr.coordinator_id) && choices.get(tr.coordinator_id).team_key === t.key ? tr.coordinator_id : null,
      group_id: tr ? tr.group_id : null,
      areas: catalogDef.areasOf(t.key).map((a) => ({ key: a.key, label: a.label, lead_id: leads.get(a.key) || null })),
      members: members.filter((m) => m.choice && m.choice.team_key === t.key).map((m) => ({ id: m.id, name: m.name })),
      roles: t.roles.map((role) => ({ key: role.key, label: role.label, primary: holders(role.key, "primary_role"), secondary: holders(role.key, "secondary_role") })),
    };
  });
  return {
    locked: !!r.locked, changed_by_name: by ? by.full_name : null, changed_at: r.changed_at, notified_at: r.notified_at,
    counts: { eligible: members.length, chosen: choices.size, without_choice: members.length - choices.size },
    members,
    without_choice: members.filter((m) => !m.choice).map((m) => ({ id: m.id, name: m.name })),
    empty_roles: teams.flatMap((t) => t.roles.filter((x) => !x.primary.length).map((x) => ({ key: x.key, label: x.label, team_label: t.label }))),
    teams,
  };
}

function findGroup(tr, label) {
  const byId = tr && tr.group_id ? db.prepare("SELECT * FROM teams WHERE id = ?").get(tr.group_id) : null;
  return byId || db.prepare("SELECT * FROM teams WHERE name = ? AND department = 'non-tehnic' ORDER BY id LIMIT 1").get(label) || null;
}

// „Aplică în grupuri”: one Non-Tehnic group per team = the members who chose it, coordinator = leader ★.
// Idempotent; the group mirrors the choices (members added by hand are removed). All or nothing.
function applyGroups(actor) {
  assertCan(actor, "nontech_roles.manage", undefined, "Doar șeful Non-Tehnic, Team Leader-ul sau Co-Leader-ul pot crea grupurile.");
  const b = board(actor);
  return db.transaction(() => b.teams.map((t) => {
    const trs = teamRows();
    let g = findGroup(trs.get(t.key), t.label);
    const created = !g;
    if (!g) g = groups.create(actor, { name: t.label, description: "Echipă din Departamentul Non-Tehnic (Echipă → Roluri Non-Tehnic).", department: "non-tehnic" });
    const leaders = new Set([t.coordinator_id, ...t.areas.map((a) => a.lead_id)].filter(Boolean));
    const out = groups.setMembers(actor, g.id, t.members.map((m) => ({ member_id: m.id, role: leaders.has(m.id) ? "leader" : "member" })));
    db.prepare(`INSERT INTO nontech_teams (team_key, group_id) VALUES (?, ?)
      ON CONFLICT(team_key) DO UPDATE SET group_id = excluded.group_id`).run(t.key, out.id);
    return { team_key: t.key, label: t.label, group_id: out.id, group_name: out.name, created, members: out.members.length,
      leaders: out.members.filter((m) => m.role === "leader").map((m) => m.name) };
  }))();
}

// Reminder to the members without a choice: in-app notification + push ONLY (no whatsappText -> never a WhatsApp DM;
// the number is shared, mass DMs risk a ban). Optional: one announcement for the Non-Tehnic department (no WhatsApp).
async function notify(actor, data) {
  assertCan(actor, "nontech_roles.manage", undefined, "Doar șeful Non-Tehnic, Team Leader-ul sau Co-Leader-ul pot trimite notificarea.");
  if (round().locked) throw new DomainError("INVALID", "Runda e închisă: redeschide-o ca membrii să-și poată alege rolul.");
  const targets = board(actor).without_choice;
  for (const m of targets) deliver(m.id, { type: "nontech_role", title: NOTIFY_TITLE, body: NOTIFY_BODY, link: LINK });
  db.prepare("UPDATE nontech_round SET notified_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = 1").run();
  let announcementId = null;
  if (data && data.announce === true) {
    const a = await require("./announcements").publish(actor, { title: NOTIFY_TITLE, body: NOTIFY_BODY, audience: "non-tehnic" });
    announcementId = a.id;
  }
  return { notified: targets.length, announcement_id: announcementId };
}

// Area leads (Responsabil TikTok, …). data: { area, member_id | null } — the lead must be in the area's team.
function setAreaLead(actor, data) {
  assertCan(actor, "nontech_roles.manage", undefined, "Doar șeful Non-Tehnic, Team Leader-ul sau Co-Leader-ul pot numi responsabili.");
  const d = data || {};
  const a = catalogDef.area(d.area);
  if (!a) throw new DomainError("INVALID", "Domeniu necunoscut.");
  if (!d.member_id) {
    db.prepare("DELETE FROM nontech_area_leads WHERE area_key = ?").run(a.key);
    return { area: a.key, member_id: null };
  }
  const m = requireManagedMember(actor, d.member_id);
  const row = db.prepare("SELECT * FROM nontech_choices WHERE member_id = ?").get(m.id);
  if (!row || row.team_key !== a.team) throw new DomainError("INVALID", `${a.label} trebuie să facă parte din echipa ${catalogDef.team(a.team).label}.`);
  db.prepare(`INSERT INTO nontech_area_leads (area_key, member_id, appointed_by) VALUES (?, ?, ?)
    ON CONFLICT(area_key) DO UPDATE SET member_id = excluded.member_id, appointed_by = excluded.appointed_by,
      appointed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(a.key, m.id, actor.id);
  return { area: a.key, member_id: m.id };
}

// The member row + `area_leads` (valid area keys) for policy.isAreaLead / "nontech_roles.lead_area".
function withAreaLeads(member) {
  if (!member) return member;
  const c = db.prepare("SELECT team_key FROM nontech_choices WHERE member_id = ?").get(member.id);
  const keys = !c ? [] : db.prepare("SELECT area_key FROM nontech_area_leads WHERE member_id = ?").all(member.id)
    .map((r) => catalogDef.area(r.area_key)).filter((a) => a && a.team === c.team_key).map((a) => a.key);
  return { ...member, area_leads: keys };
}

// The team the actor organizes (coordinator or area lead), with its members — or null.
function ledTeam(actor) {
  const { eligible, choices } = choicesOf(actor);
  const mine = choices.get(Number(actor.id));
  if (!mine) return null;
  const tr = teamRows().get(mine.team_key);
  const areas = withAreaLeads(eligible.get(mine.member_id)).area_leads.map((k) => catalogDef.area(k).label);
  const isCoord = !!tr && tr.coordinator_id === mine.member_id;
  if (!isCoord && !areas.length) return null;
  return {
    team_key: mine.team_key, team_label: catalogDef.team(mine.team_key).label, is_coordinator: isCoord, areas,
    group_id: tr ? tr.group_id : null,
    members: [...choices.values()].filter((c) => c.team_key === mine.team_key && c.member_id !== mine.member_id)
      .map((c) => ({ id: c.member_id, name: eligible.get(c.member_id).full_name })).sort((a, b) => a.name.localeCompare(b.name, "ro")),
  };
}

// Target of policy "tasks.assign" (services/tasks.js): does the actor organize the team `memberId` chose?
function taskTarget(actor, memberId) {
  const t = actor ? ledTeam(actor) : null;
  return { member_id: Number(memberId), led_by_actor: !!t && t.members.some((m) => m.id === Number(memberId)) };
}

// Acasă: a card while the actor is eligible, has not chosen and the round is open.
function homeCard(actor) {
  if (!can(actor, "nontech_roles.choose") || round().locked) return null;
  if (db.prepare("SELECT 1 FROM nontech_choices WHERE member_id = ?").get(actor.id)) return null;
  return { title: NOTIFY_TITLE, link: LINK };
}

module.exports = { overview, roster, roleOf, choose, assign, clear, setLocked, setCoordinator, setAreaLead, board, applyGroups, notify, homeCard,
  withAreaLeads, ledTeam, taskTarget };
