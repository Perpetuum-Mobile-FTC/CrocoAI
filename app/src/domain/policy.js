// The ONLY definition of roles, groups and permissions (design v2 §2, §4).
// `can(actor, action, target)` is called by every domain service before doing anything.
const { DomainError } = require("./errors");

const ROLES = {
  team_leader: { label: "Team Leader", article: "Art. 5" },
  co_leader: { label: "Co-Leader", article: "Art. 6" },
  head_tech: { label: "Șef Departament Tehnic", article: "Art. 7" },
  head_nontech: { label: "Șef Departament Non-Tehnic", article: "Art. 8" },
  member: { label: "Membru", article: "Art. 9" },
  volunteer: { label: "Voluntar", article: "Art. 10" },
  mentor: { label: "Mentor", article: "Art. 11" },
  alumni: { label: "Alumni / Îndrumător", article: "Art. 12, 42.4" },
};

const LEADERS = ["team_leader", "co_leader"];
const MANAGERS = [...LEADERS, "head_tech", "head_nontech"];
const OVERSIGHT = [...MANAGERS, "mentor"];

// Privileged groups count only while the account is `activ` (A5, design-securitate-2026-10.md):
// a paused/left/alumni leader keeps the role label but none of the rights.
function isIn(actor, group) {
  return !!actor && actor.status === "activ" && group.includes(actor.role);
}

// A6: roles only the Team Leader may grant/remove, and accounts whose password only the TL may reset.
const PRIVILEGED_ROLES = ["team_leader", "co_leader", "mentor"];

function isLeader(actor) { return isIn(actor, LEADERS); }
function isManager(actor) { return isIn(actor, MANAGERS); }
function isOversight(actor) { return isIn(actor, OVERSIGHT); }

function isActiveOrAlumni(actor) {
  return !!actor && (actor.status === "activ" || actor.status === "pauza" || actor.status === "alumni");
}
function isSelf(actor, memberId) {
  return !!actor && Number(actor.id) === Number(memberId);
}

// --- Teme și grupuri (design-teme-grupuri.md §2) ---
const HEAD_DEPT = { head_tech: "tehnic", head_nontech: "non-tehnic" };
const GLOBAL_ASSIGNERS = [...LEADERS, "mentor"];
function headDept(actor) { return (actor && actor.status === "activ" && HEAD_DEPT[actor.role]) || null; }
function isGlobalAssigner(actor) { return isIn(actor, GLOBAL_ASSIGNERS); }
// Department heads have Team Leader rights over their department and its groups (decision 2026-10-13).
// `dept` = an object's resolved department: "tehnic" | "non-tehnic" | "mixt" (mixed group) | null (whole team).
function headOf(actor, dept) {
  return !!actor && actor.status === "activ" && !!dept && headDept(actor) === dept;
}
// Both heads SEE everything of mixed groups, but act there only as creator / TL / co-leader.
function headSees(actor, dept) {
  return headOf(actor, dept) || (dept === "mixt" && !!actor && actor.status === "activ" && !!headDept(actor));
}

const INVENTORY_DEPTS = ["tehnic", "ambele"];
// Roluri Non-Tehnic: is `actor` the active lead of `area` (a key of domain/nontech-roles.AREAS)? No area = of any area.
// Pure: `actor.area_leads` (area keys) is loaded by services/nontech-roles.withAreaLeads(member). Used by
// "nontech_roles.lead_area" and by other features (e.g. a content calendar) once they load the member that way.
function isAreaLead(actor, area) {
  return !!actor && actor.status === "activ" && Array.isArray(actor.area_leads) &&
    (area ? actor.area_leads.includes(area) : actor.area_leads.length > 0);
}
// An active member of the non-tehnic department (outreach + sponsors, docs/design-caiet-outreach.md §4).
function isNonTech(actor) { return !!actor && actor.status === "activ" && actor.department === "non-tehnic"; }
// --- Buget (docs/design-buget.md) ---
// Who raises money: the managers (head_nontech included) + active members of the „Parteneriate & Finanțare” team
// (Roluri Non-Tehnic). `actor.nontech_team` is loaded by requireAuth; an actor without it is judged as before.
function isFundraiser(actor) {
  return isManager(actor) || (!!actor && actor.status === "activ" && actor.nontech_team === "parteneriate");
}
const BUDGET_KINDS = { incasare: "budget.record_income", cheltuiala: "budget.record_expense" };

const BEHAVIOR_RECIPIENTS = ["member", "volunteer", ...Object.keys(HEAD_DEPT)];

// Portofoliu (docs/design-portofoliu.md §6): MANAGERS + active members of the non-tehnic department. „ambele” is the
// default department of everyone (incl. leaders), so it does not count as non-tehnic here.
function isPortfolioEditor(actor) {
  return isManager(actor) || (!!actor && actor.status === "activ" && actor.department === "non-tehnic");
}
// Calendar de postări: „Media” = active members/volunteers of the Non-Tehnic department until per-team roles exist
// (docs/design-program-lucru.md §2.2). Not „ambele”: it is everyone's default department.
function isMedia(actor) { return isIn(actor, ["member", "volunteer"]) && actor.department === "non-tehnic"; }

// Returns true/false; services decide whether to throw. Kept simple and data-driven where
// possible, but written as explicit functions for action types that need the target.
const CHECKS = {
  "members.manage": (actor) => isLeader(actor),
  // A6: give/take team_leader, co_leader, mentor; reset/deactivate such an account (target: { role? }).
  "members.manage_privileged": (actor) => isIn(actor, ["team_leader"]),
  // ...with one exception: an active co-leader may bring a paused Team Leader back to 'activ' (only that).
  "members.restore_team_leader": (actor) => isIn(actor, ["co_leader"]),
  // Removing someone from the team (status 'iesit' + out of the team's WhatsApp groups): active TL, co-leader or
  // mentor; never oneself; a TL / co-leader / mentor account only by the TL. target = the member row { id, role }.
  "members.remove": (actor, m) => !!m && isIn(actor, GLOBAL_ASSIGNERS) && !isSelf(actor, m.id)
    && (!PRIVILEGED_ROLES.includes(m.role) || isIn(actor, ["team_leader"])),
  // Alert when the global registration-code cap blocks sign-ups (active Team Leader).
  "registration.limit_alert": (actor) => isIn(actor, ["team_leader"]),
  // A6: editing an account (phone, email, status, completion link, onboarding dialog): the owner edits their own
  // fields; a TL / co-leader / mentor account only the TL. target = the member row { id, role }.
  "members.edit_account": (actor, m) => !!actor && !!m && (isSelf(actor, m.id) || !PRIVILEGED_ROLES.includes(m.role) || CHECKS["members.manage_privileged"](actor)),
  // Changing a role (on top of members.manage): nobody changes their own role, except the TL. target: { member_id }
  "members.change_role": (actor, t) => !!actor && !!t && (!isSelf(actor, t.member_id) || CHECKS["members.manage_privileged"](actor)),
  "members.view_contacts": (actor, target) => isOversight(actor) || isSelf(actor, target && target.id),
  "members.view_directory": (actor) => !!actor,
  // Mobile app devices: only the owner, while the account can log in.
  "devices.manage": (actor, t) => isActiveOrAlumni(actor) && !!t && isSelf(actor, t.member_id),
  "members.view_activity": (actor) => isOversight(actor), // „văzut ultima dată” of other members
  // target (optional): { dept } of the session. Heads are MANAGERS already; headOf kept explicit.
  "attendance.mark": (actor, t) => isManager(actor) || (!!t && headOf(actor, t.dept)),
  "attendance.view_all": (actor) => isOversight(actor),
  // One member's attendance stats: OVERSIGHT or the member themself. target: { member_id }
  "attendance.view_stats": (actor, t) => isOversight(actor) || (!!t && isSelf(actor, t.member_id)),
  "absence.request": (actor) => !!actor && actor.status === "activ",
  "absence.decide": (actor) => isManager(actor),
  // Absence requests: OVERSIGHT see everyone's, the rest only their own. target: { member_id }; no target = "sees all".
  "absences.view": (actor, t) => isOversight(actor) || (!!t && isSelf(actor, t.member_id)),
  "warnings.record": (actor) => isLeader(actor),
  "warnings.view": (actor, target) => isOversight(actor) || isSelf(actor, target && target.member_id),
  // --- Comportamente (domain/behaviors.js; decizie Luca 2026-12-17) ---
  // Who can get behaviours: members, volunteers and the department heads. target = the member row.
  "behaviors.receive": (actor, m) => !!actor && !!m && BEHAVIOR_RECIPIENTS.includes(m.role) && ["activ", "pauza"].includes(m.status),
  // TL / co-leader: everyone above. A head: the members and volunteers of their department („ambele” = both heads),
  // never another head. Nobody for themselves. No target = „may record for someone”.
  "behaviors.record": (actor, m) => {
    if (!m) return isManager(actor);
    if (isSelf(actor, m.id) || !CHECKS["behaviors.receive"](actor, m)) return false;
    if (isLeader(actor)) return true;
    const d = headDept(actor);
    return !!d && !HEAD_DEPT[m.role] && (m.department === d || m.department === "ambele" || !m.department);
  },
  // The member, TL / co-leader / mentors, and the head(s) who may record for them. target = the member row.
  "behaviors.view": (actor, m) => !!m && (isSelf(actor, m.id) || isGlobalAssigner(actor) || CHECKS["behaviors.record"](actor, m)),
  "behaviors.view_team": (actor) => isOversight(actor),
  // Recorded by mistake: the author or TL / co-leader, never the one it is about. target = the behaviors row.
  "behaviors.delete": (actor, b) => !!b && !isSelf(actor, b.member_id) &&
    (isLeader(actor) || (isManager(actor) && isSelf(actor, b.recorded_by))),
  // Art. 29.9. target = the behaviors row. Once per row, by the member; a rejected one goes to a mentor.
  "behaviors.contest": (actor, b) => !!actor && !!b && isSelf(actor, b.member_id) && b.type === "negativ" && !b.contest_status,
  "behaviors.escalate": (actor, b) => !!actor && !!b && isSelf(actor, b.member_id) && b.contest_status === "respinsa",
  "behaviors.decide_contest": (actor, b) => !!b && !isSelf(actor, b.member_id) && !isSelf(actor, b.recorded_by) &&
    ((b.contest_status === "deschisa" && isLeader(actor)) || (b.contest_status === "la_mentor" && isIn(actor, ["mentor"]))),
  // --- Roluri Non-Tehnic (domain/nontech-roles.js, docs/design-roluri-nontehnic.md) ---
  // Who picks a team + role: active members / volunteers of Non-Tehnic or „ambele” (same rule as department
  // assignments). target = the member row.
  "nontech_roles.eligible": (actor, m) => !!actor && !!m && ["member", "volunteer"].includes(m.role) &&
    ["non-tehnic", "ambele"].includes(m.department) && m.status === "activ",
  // Only for themselves, while the round is open. target = the member row + { locked }; no target = „is eligible”.
  "nontech_roles.choose": (actor, t) => !!actor && actor.status === "activ" &&
    (t ? isSelf(actor, t.id) && !t.locked && CHECKS["nontech_roles.eligible"](actor, t) : CHECKS["nontech_roles.eligible"](actor, actor)),
  // The head of Non-Tehnic + TL / co-leader: matrix, assign / override, lock, coordinators, groups, reminder.
  "nontech_roles.manage": (actor) => isLeader(actor) || headOf(actor, "non-tehnic"),
  // Who is in which team (profile, roster, AI tools): any active or paused account.
  "nontech_roles.view": (actor) => !!actor && ["activ", "pauza"].includes(actor.status),
  // Area lead of target.area (no target = of any area); the actor comes from withAreaLeads.
  "nontech_roles.lead_area": (actor, t) => isAreaLead(actor, t && t.area),
  // Giving a task to someone else: managers; an active Non-Tehnic coordinator / area lead to a member of their team.
  // target (optional): { member_id, led_by_actor } — led_by_actor resolved by services/nontech-roles.leads().
  "tasks.assign": (actor, t) => isManager(actor) ||
    (!!t && !!t.led_by_actor && !!actor && actor.status === "activ" && !isSelf(actor, t.member_id)),
  "tasks.manage_any": (actor) => isManager(actor),
  // A7: everyone else sees only tasks assigned to them or created by them (also /api/reminders).
  "tasks.view_all": (actor) => isManager(actor),
  // A task someone created for themselves: they edit it (title, due date, reminder). Reassigning = tasks.assign.
  "tasks.edit_own": (actor, task) => !!actor && !!task && task.created_by === actor.id && task.assigned_member_id === actor.id,
  // target = the task row. Edit (title, due date, reminder): MANAGERS or the creator of a task for themselves.
  "tasks.edit": (actor, task) => CHECKS["tasks.manage_any"](actor) || CHECKS["tasks.edit_own"](actor, task),
  // Mark done/pending, delete: the assignee or MANAGERS.
  "tasks.update_status": (actor, task) => CHECKS["tasks.manage_any"](actor) || (!!task && isSelf(actor, task.assigned_member_id)),
  // The TikTok of Art. 29.4 is not the assignee's to delete, only to mark done.
  "tasks.delete": (actor, task) => task && task.kind === "tiktok"
    ? CHECKS["tasks.manage_any"](actor) && !isSelf(actor, task.assigned_member_id)
    : CHECKS["tasks.update_status"](actor, task),
  "events.manage": (actor) => isManager(actor),
  // Art. 51.1: emergency meetings are convened only by Team Leader, Co-Leader or an active mentor.
  "events.manage_urgenta": (actor) => isLeader(actor) || (!!actor && actor.role === "mentor" && actor.status === "activ"),
  "reminders.create_self": (actor) => !!actor,
  // Someone else's reminder (decision 2026-12-20): TL / co-leader for anyone, a department head for the members and volunteers
  // of their department. target = the member row; no target = „may do it for someone”.
  "reminders.create_other": (actor, m) => (m
    ? isLeader(actor) || (["member", "volunteer"].includes(m.role || "member") && (headOf(actor, m.department) || (m.department === "ambele" && !!headDept(actor))))
    : isManager(actor)),
  // A whole audience at once. target = { department } ("tehnic" | "non-tehnic"); department null = the whole team.
  "reminders.create_group": (actor, t) => (t ? isLeader(actor) || headOf(actor, t.department) : isManager(actor)),
  "whatsapp.send": (actor) => isLeader(actor),
  "messages.view": (actor) => isLeader(actor),
  "wa_groups.manage": (actor) => isLeader(actor),
  // Citirea nocturnă a grupurilor: vede ce a găsit, anulează / aprobă / respinge, pornește o rulare (docs/design-citire-grupuri.md).
  "wa_scan.manage": (actor) => isLeader(actor),
  "documents.review": (actor) => isLeader(actor),
  // A member's document list/status: the member or LEADERS. target: { member_id }
  "documents.view": (actor, t) => CHECKS["documents.review"](actor) || (!!t && isSelf(actor, t.member_id)),
  // Art. 41.4: the medical sheet is readable by the Team Leader and active mentors (emergency use).
  "documents.medical_other": (actor) => isIn(actor, ["team_leader", "mentor"]),
  "documents.medical_upload_other": (actor) => isIn(actor, ["team_leader"]), // upload for someone else stays TL only
  // Upload for a member: anyone for themselves; for someone else the medical sheet is TL only, the rest LEADERS.
  // Art. 41.8: nobody uploads a medical sheet for a member who left (status 'iesit'; it would be destroyed again).
  // target: { member_id, type_key, member_status? }
  "documents.upload": (actor, t) => !!t && !(t.type_key === "fisa_medicala" && t.member_status === "iesit") && (isSelf(actor, t.member_id) || (t.type_key === "fisa_medicala"
    ? CHECKS["documents.medical_upload_other"](actor) : CHECKS["members.manage"](actor))),
  // Open a document file: the owner; someone else's medical sheet = documents.medical_other, other types = LEADERS.
  // target = the member_documents row { member_id, type_key }.
  "documents.view_file": (actor, doc) => !!doc && (isSelf(actor, doc.member_id) || (doc.type_key === "fisa_medicala"
    ? CHECKS["documents.medical_other"](actor) : CHECKS["documents.review"](actor))),
  // Art. 41.2: the Team Leader is responsible for personal data -> reads the access log of medical sheets.
  "audit_log.view": (actor) => isIn(actor, ["team_leader"]),
  // A member's guardians: LEADERS or the member themself (reading them = members.view_contacts). target: { member_id }
  "guardians.manage": (actor, t) => CHECKS["members.manage"](actor) || (!!t && isSelf(actor, t.member_id)),
  "ai_usage.view": (actor) => isLeader(actor),
  // Who receives the AI crisis signal (design-ai-hardening.md §1): the active Team Leader + active mentors.
  "ai.crisis_notify": (actor) => isIn(actor, ["team_leader", "mentor"]),
  "regulament.read": (actor) => !!actor,
  "ftc_manual.manage": (actor) => isLeader(actor), // force a check + see version history (Admin panel)

  // --- Faza 2 (design-phase2.md §2) ---
  // Ședințe + proces-verbal (Art. 19, 47.4, 49, Anexa 7)
  "meetings.manage": (actor) => isManager(actor), // agendă, audio, transcriere, ciornă PV
  // Heads are MANAGERS, so they already manage every meeting (incl. whole-team ones).
  // „Verificat de Team Leader” (Anexa 7) + the head of the meeting's department (target: { dept }).
  "meetings.approve": (actor, t) => isLeader(actor) || (!!t && headOf(actor, t.dept)),
  "meetings.view_drafts": (actor) => isOversight(actor),
  "meetings.view_upcoming": (actor) => !!actor && actor.status === "activ", // dată/loc/agendă ședințe viitoare
  "meetings.view_final": (actor) => isActiveOrAlumni(actor), // Art. 49.3: PV accesibile membrilor activi
  // --- Ședințe v3 (design-sedinte-v3.md §1, §3) ---
  // target: { target_type: "echipa"|"departament"|"grup", target_dept?, team?: { department, leader_ids } }
  // Same rule as assignments.create; the whole team = LEADERS + mentors + heads of department.
  "meetings.schedule": (actor, t) => {
    if (!actor || actor.status !== "activ") return false;
    if (isGlobalAssigner(actor)) return true;
    const d = headDept(actor);
    if (!t || t.target_type === "echipa") return !!d;
    return CHECKS["assignments.create"](actor, t);
  },
  // Modify / cancel / run attendance (QR, marking, close/reopen): the schedule rule applied to the
  // meeting's audience, plus the meeting's creator. target = schedule target + { created_by }.
  "meetings.organize": (actor, t) => CHECKS["meetings.schedule"](actor, t) ||
    (!!t && isSelf(actor, t.created_by) && actor.status === "activ"),
  // Full meeting page (attendance situation, recording, PV draft): oversight + organizers.
  "meetings.view": (actor, t) => isOversight(actor) || CHECKS["meetings.organize"](actor, t),
  // The Ședințe section of the platform: oversight + group leaders (for their group's meetings).
  // target: { leads_group: boolean }
  "meetings.view_section": (actor, t) => isOversight(actor) || (!!actor && actor.status === "activ" && !!t && !!t.leads_group),
  "meetings.scan": (actor) => !!actor && actor.status === "activ", // any active account, invited or extra
  // Poze (Art. 45.4, 59)
  "photos.view": (actor) => isActiveOrAlumni(actor),
  "photos.upload": (actor) => !!actor && actor.status === "activ",
  "photos.tag_any": (actor) => isManager(actor),
  "photos.delete_any": (actor) => isLeader(actor),
  "photos.publish": (actor) => isLeader(actor), // Art. 59.5: distribuire doar cu aprobarea TL
  // target = the photo row { uploaded_by }: the uploader acts on their own photos, the rest needs the *_any right.
  "photos.tag": (actor, p) => CHECKS["photos.tag_any"](actor) || (!!p && isSelf(actor, p.uploaded_by)),
  "photos.delete": (actor, p) => CHECKS["photos.delete_any"](actor) || (!!p && isSelf(actor, p.uploaded_by)),
  // The full-size original: the uploader or LEADERS (everyone else gets the reduced variant).
  "photos.download_original": (actor, p) => CHECKS["photos.publish"](actor) || (!!p && isSelf(actor, p.uploaded_by)),
  // Resurse: bibliotecă comună; văd toți membrii (și mentorii), gestionează conducerea activă (decizie Luca 2026-10-16)
  "resources.view": (actor) => isActiveOrAlumni(actor) || isOversight(actor),
  "resources.manage": (actor) => isOversight(actor) && actor.status === "activ",
  // Tehnic (Robot 3D + Simulări, docs/design-tehnic-3d.md): the robot design is team-internal -> every active account.
  "tech.view": (actor) => !!actor && actor.status === "activ",
  // Onboarding (Art. 14, 43) + gestionare grupuri WhatsApp
  "onboarding.start": (actor) => isLeader(actor),
  "onboarding.manage": (actor) => isManager(actor), // Art. 43.1: coordonat de Șeful de Departament
  // A member's onboarding checklist: MANAGERS or the member themself. target: { member_id }
  "onboarding.view": (actor, t) => CHECKS["onboarding.manage"](actor) || (!!t && isSelf(actor, t.member_id)),
  // --- Pachet B (docs/design-pachet-b.md) ---
  // Anunțuri (Art. 23.1): TL / co-leader / mentori -> toată echipa sau un departament; șefii -> doar departamentul lor.
  // target: { audience: "echipa"|"tehnic"|"non-tehnic" }; fără target = „poate publica ceva”.
  "announcements.publish": (actor, t) => isGlobalAssigner(actor) || (!!headDept(actor) && (!t || t.audience === headDept(actor))),
  // Vede un anunț: „echipa” -> orice cont activ sau în pauză; departament -> acel departament + „ambele” + conducerea
  // lui (TL/co-leader/mentori, șeful departamentului). target = rândul anunțului.
  "announcements.view": (actor, a) => {
    if (!actor || !["activ", "pauza"].includes(actor.status) || !a) return false;
    if (a.audience === "echipa") return true;
    return isGlobalAssigner(actor) || headDept(actor) === a.audience || isSelf(actor, a.author_id) ||
      actor.department === a.audience || actor.department === "ambele";
  },
  // Șterge un anunț (greșeală de publicare): autorul sau TL / co-leader. target = rândul anunțului.
  "announcements.delete": (actor, a) => isLeader(actor) || (!!a && isSelf(actor, a.author_id) && actor.status === "activ"),
  // Termene (numărătoare inversă pe Acasă): TL / co-leader / șefii de departament.
  "deadlines.manage": (actor) => isManager(actor),

  // --- Caiet de inginerie + Outreach (docs/design-caiet-outreach.md §4) ---
  "notebook.view": (actor) => isActiveOrAlumni(actor),
  "notebook.create": (actor) => !!actor && actor.status === "activ",
  // target: { created_by, author_ids }: managers, or an active creator / listed author.
  "notebook.edit": (actor, e) => isManager(actor) || (!!actor && actor.status === "activ" && !!e &&
    (isSelf(actor, e.created_by) || (e.author_ids || []).map(Number).includes(Number(actor.id)))),
  // target: { created_by }: managers, or the active creator.
  "notebook.delete": (actor, e) => isManager(actor) || (!!actor && actor.status === "activ" && !!e && isSelf(actor, e.created_by)),
  "outreach.view": (actor) => isActiveOrAlumni(actor),
  // No "Outreach team" role yet: the non-tehnic department stands in („ambele” is everyone's default, it doesn't count).
  "outreach.manage": (actor) => isManager(actor) || isNonTech(actor),
  "sponsors.view": (actor) => isOversight(actor) || isNonTech(actor),
  "sponsors.manage": (actor) => isManager(actor) || isNonTech(actor),
  // Sponsorship amounts are financial data: TL / co-leader / heads / mentors only (they also set the amount).
  "sponsors.view_amounts": (actor) => isOversight(actor),
  // --- Buget (docs/design-buget.md; Art. 32, 46) ---
  // Balance, totals per category, planned vs spent: every member still on the team.
  "budget.view": (actor) => !!actor && ["activ", "pauza"].includes(actor.status),
  // Line items (supplier, invoices, who paid, amount per sponsor): oversight + fundraisers.
  "budget.view_details": (actor) => isOversight(actor) || isFundraiser(actor),
  "budget.record_income": (actor) => isFundraiser(actor) || isManager(actor),
  // Mentors oversee and approve (Art. 46.2), they do not record spending.
  "budget.record_expense": (actor) => isManager(actor),
  // target = the entry row { kind, created_by }: TL / co-leader, or its author while they may still record that kind.
  "budget.edit": (actor, e) => isLeader(actor) ||
    (!!e && isSelf(actor, e.created_by) && !!BUDGET_KINDS[e.kind] && CHECKS[BUDGET_KINDS[e.kind]](actor)),
  // Soft delete only, Team Leader only (Art. 32.1, 32.4): money records stay traceable.
  "budget.delete": (actor) => isIn(actor, ["team_leader"]),
  "budget.manage_plan": (actor) => isLeader(actor), // Art. 46.1
  // The ledger for the partner entity / the season report (Art. 46.3): same content as the details.
  "budget.export": (actor) => CHECKS["budget.view_details"](actor),

  // --- Teme și grupuri (design-teme-grupuri.md §2) ---
  "groups.view_all": (actor) => isGlobalAssigner(actor) || !!headDept(actor),
  // target: { department, member_departments? } — heads only inside their department.
  "groups.manage": (actor, t) => {
    if (isGlobalAssigner(actor)) return true;
    const d = headDept(actor);
    if (!d) return false;
    if (!t) return true;
    if (t.department !== d) return false;
    return (t.member_departments || []).every((x) => x === d || x === "ambele");
  },
  // target: { target_type, target_dept?, team?: { department, leader_ids } }
  "assignments.create": (actor, t) => {
    if (!actor || actor.status !== "activ") return false;
    if (isGlobalAssigner(actor)) return true;
    const d = headDept(actor);
    if (!t) return !!d;
    if (t.target_type === "departament") return !!d && t.target_dept === d;
    if (t.target_type === "grup" && t.team) {
      return (!!d && t.team.department === d) || t.team.leader_ids.map(Number).includes(Number(actor.id));
    }
    return false;
  },
  // Edit, close, delete, add new members, review. target: { created_by, dept } (row + resolved department).
  "assignments.manage": (actor, a) => isLeader(actor) ||
    (!!actor && !!a && (Number(a.created_by) === Number(actor.id) || headOf(actor, a.dept))),
  // Global oversight of every assignment; heads see their own department + mixed groups (view_dept).
  "assignments.view_all": (actor) => isLeader(actor) || isIn(actor, ["mentor"]),
  // target: { dept } - the assignment's resolved department. No target: "is a head at all" (list guard).
  "assignments.view_dept": (actor, t) => (t ? headSees(actor, t.dept) : !!headDept(actor)),
  "assignments.review": (actor, t) => CHECKS["assignments.manage"](actor, t),
  // Reading a submission (besides oversight/manage): individual -> its owner, group -> any group member.
  // target: { mode, member_id, is_group_member }
  "submissions.view": (actor, t) => !!actor && !!t && (t.mode === "grup" ? !!t.is_group_member : isSelf(actor, t.member_id)),
  // target: { status, mode, member_id, is_group_member }
  "submissions.work": (actor, t) => !!actor && !!t && t.status === "activa" &&
    (t.mode === "individual" ? isSelf(actor, t.member_id) : !!t.is_group_member),

  // --- Inventar (docs/design-inventar.md §3) ---
  "inventory.view": (actor) => !!actor && actor.status === "activ",
  // Catalog, stock, robot BOM: active leadership + active members/volunteers of the technical department.
  "inventory.edit": (actor) => isManager(actor) || (!!actor && actor.status === "activ" &&
    ["member", "volunteer"].includes(actor.role) && INVENTORY_DEPTS.includes(actor.department)),
  // „De cumpărat” lines and their status: same people today, kept separate so it can be narrowed later.
  "inventory.order": (actor) => CHECKS["inventory.edit"](actor),
  // AI photo drafts: create with inventory.edit; confirm/cancel your own (MANAGERS: anyone's). target = the draft row.
  "inventory.draft": (actor, d) => CHECKS["inventory.edit"](actor) && (!d || isSelf(actor, d.created_by) || isManager(actor)),
  // --- Portofoliu + interviu (docs/design-portofoliu.md §6) ---
  "portfolio.view": (actor) => !!actor && actor.status === "activ",
  // New/deleted pages, order, owners, deleting versions.
  "portfolio.manage": (actor) => isPortfolioEditor(actor),
  // A page's content fields: editors + the page's active owners. target = the page row with owner_ids.
  "portfolio.edit_page": (actor, p) => isPortfolioEditor(actor) ||
    (!!actor && actor.status === "activ" && !!p && (p.owner_ids || []).map(Number).includes(Number(actor.id))),
  // Upload / recheck a PDF version: editors + active owners of any page. target: { is_page_owner }
  "portfolio.upload_version": (actor, t) => isPortfolioEditor(actor) || (!!actor && actor.status === "activ" && !!t && !!t.is_page_owner),
  "portfolio.rehearsals_manage": (actor) => isPortfolioEditor(actor),
  // AI mock interview (the AI limits of ai-policy.js apply on top).
  "interview.mock": (actor) => !!actor && actor.status === "activ",
  // --- Program de lucru (docs/design-program-lucru.md §1.3) ---
  "lab.view": (actor) => !!actor && actor.status === "activ",
  // Own schedule only. target: { member_id }; no target = „may plan at all”.
  "lab.plan": (actor, t) => !!actor && actor.status === "activ" && (!t || isSelf(actor, t.member_id)),
  "lab.manage_closures": (actor) => isManager(actor),
  // --- Calendar de postări (§2.2) ---
  "posts.view": (actor) => !!actor && actor.status === "activ",
  // target (optional) = the post { owner_ids, platform_owner_id }: its responsible members and its platform's owner
  // edit it too. No target = „may create / edit posts in general”.
  "posts.edit": (actor, p) => isManager(actor) || isMedia(actor) || (!!p && !!actor && actor.status === "activ" &&
    ((p.owner_ids || []).map(Number).includes(Number(actor.id)) || isSelf(actor, p.platform_owner_id))),
  "posts.manage_owners": (actor) => isLeader(actor) || headDept(actor) === "non-tehnic",
  // --- Statistici (read-only team overview: logins, attendance, progress, AI usage) ---
  "stats.view": (actor) => isLeader(actor),
};

const ACTIONS = Object.keys(CHECKS);

// Actor-only rights the SPA needs to show/hide controls (GET /api/auth/me `permissions`). The server still
// re-checks every action with its real target; this only replaces role lists hard-coded in the UI.
const UI_ACTIONS = [
  "members.manage", "members.view_contacts", "attendance.mark", "attendance.view_all", "absence.decide",
  "warnings.record", "tasks.assign", "tasks.manage_any", "reminders.create_group", "events.manage", "events.manage_urgenta",
  "documents.review", "documents.medical_other", "audit_log.view", "wa_groups.manage", "wa_scan.manage", "ai_usage.view",
  "ftc_manual.manage", "meetings.manage", "onboarding.start", "onboarding.manage", "photos.tag_any",
  "photos.delete_any", "photos.publish", "deadlines.manage", "assignments.view_dept", "behaviors.record", "behaviors.view_team",
  "inventory.view", "inventory.edit", "inventory.order",
  "nontech_roles.choose", "nontech_roles.manage",
  "notebook.create", "outreach.manage", "sponsors.view", "sponsors.view_amounts",
  "portfolio.view", "portfolio.manage", "portfolio.rehearsals_manage",
  "lab.view", "lab.manage_closures", "posts.view", "posts.edit", "posts.manage_owners",
  "budget.view",
  "tech.view",
  "stats.view",
];
function uiPermissions(actor) {
  return Object.fromEntries(UI_ACTIONS.map((a) => [a, can(actor, a)]));
}

// can(actor, action, target?) -> boolean
function can(actor, action, target) {
  const check = CHECKS[action];
  if (!check) throw new Error(`policy.can: unknown action "${action}"`);
  return !!check(actor, target);
}

// Throws DomainError(FORBIDDEN) if `can` is false. Convenience for services.
function assertCan(actor, action, target, message) {
  if (!can(actor, action, target)) {
    throw new DomainError("FORBIDDEN", message || "Nu ai permisiunea necesară pentru această acțiune.");
  }
}

module.exports = { ROLES, LEADERS, MANAGERS, OVERSIGHT, PRIVILEGED_ROLES, HEAD_DEPT, ACTIONS, UI_ACTIONS, isIn, isLeader, isManager, isOversight, isSelf, isFundraiser, isAreaLead, headOf, headSees, can, assertCan, uiPermissions };
