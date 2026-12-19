// Interviu (docs/design-portofoliu.md §4): question bank, rehearsal log + speaker rotation, and the state of the AI
// mock interview (deterministic start/skip/stop; the feedback itself is one normal agent turn, ai/agent.js).
const db = require("../db");
const { DomainError } = require("../domain/errors");
const { assertCan, can } = require("../domain/policy");
const { hasAttendanceDuty } = require("../domain/rules");
const { AWARDS, award: awardOf } = require("../domain/portfolio");
const bank = require("../domain/interview-questions");
const aiPolicy = require("../domain/ai-policy");

const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const NOTES_MAX = 4000;

function awardLabel(key) {
  return (awardOf(key) || {}).label || bank.EXTRA_LABELS[key] || key;
}

// "think" | "Think" | "inspire" | "judges choice" | "" -> award key or null (= all). Throws on an unknown award.
function parseAward(value) {
  const v = String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (!v || v === "mixt" || v === "toate" || v === "inspire") return v === "inspire" ? "inspire" : null;
  if (v === "judges choice" || v === "judges_choice") return "judges_choice";
  if (awardOf(v)) return v;
  throw new DomainError("INVALID", `Premiu necunoscut. Alege: ${AWARDS.map((a) => a.label).join(", ")}, Judges' Choice (sau nimic, pentru amestecat).`);
}

// Inspire draws on every award (6.3.1), so its pool is the whole bank.
function pool(award) {
  return bank.QUESTIONS.filter((q) => !award || award === "inspire" || q.award === award);
}

function presentQuestion(q) {
  return { id: q.id, award: q.award, award_label: awardLabel(q.award), en: q.en, ro: q.ro };
}

function questions(actor, { award } = {}) {
  assertCan(actor, "portfolio.view");
  const key = parseAward(award);
  return { source: bank.SOURCE, award: key, questions: pool(key).map(presentQuestion) };
}

// ─── Rehearsal log ───────────────────────────────────────────────────────────────────────────

function rehearsalRow(id) {
  const r = db.prepare("SELECT * FROM interview_rehearsals WHERE id = ?").get(Number(id));
  if (!r) throw new DomainError("NOT_FOUND", "Repetiție negăsită.");
  return r;
}

function presentRehearsal(r) {
  const participants = db.prepare(`SELECT m.id, m.full_name AS name FROM interview_rehearsal_participants p
    JOIN members m ON m.id = p.member_id WHERE p.rehearsal_id = ? ORDER BY m.full_name`).all(r.id);
  const answers = db.prepare(`SELECT a.id, a.question_id, a.question_text, a.member_id, m.full_name AS member_name
    FROM interview_rehearsal_answers a LEFT JOIN members m ON m.id = a.member_id WHERE a.rehearsal_id = ? ORDER BY a.id`).all(r.id)
    .map((a) => {
      const q = a.question_id ? bank.byId(a.question_id) : null;
      return { ...a, question: q ? q.ro : a.question_text, award: q ? q.award : null, award_label: q ? awardLabel(q.award) : null };
    });
  return { id: r.id, date: r.date, duration_min: r.duration_min, notes: r.notes, participants, answers, created_at: r.created_at };
}

function listRehearsals(actor) {
  assertCan(actor, "portfolio.view");
  return {
    rehearsals: db.prepare("SELECT * FROM interview_rehearsals ORDER BY date DESC, id DESC").all().map(presentRehearsal),
    can_manage: can(actor, "portfolio.rehearsals_manage"),
  };
}

function validDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
}

function cleanRehearsal(data = {}) {
  const date = String(data.date || "").trim();
  if (!validDate(date)) throw new DomainError("INVALID", "Data repetiției e obligatorie (AAAA-LL-ZZ).");
  let duration = null;
  if (data.duration_min !== undefined && data.duration_min !== null && data.duration_min !== "") {
    duration = Number(data.duration_min);
    if (!Number.isInteger(duration) || duration < 1 || duration > 600) throw new DomainError("INVALID", "Durata e în minute (1–600).");
  }
  const notes = String(data.notes || "").trim();
  if (notes.length > NOTES_MAX) throw new DomainError("INVALID", `Notele au maximum ${NOTES_MAX} de caractere.`);
  const memberOk = (id) => !!db.prepare("SELECT 1 FROM members WHERE id = ?").get(id);
  const participants = new Set((Array.isArray(data.participant_ids) ? data.participant_ids : []).map(Number));
  const answers = (Array.isArray(data.answers) ? data.answers : []).map((a) => {
    const memberId = a.member_id ? Number(a.member_id) : null;
    const qid = a.question_id ? String(a.question_id) : null;
    const text = String(a.question_text || "").trim().slice(0, 500) || null;
    if (qid && !bank.byId(qid)) throw new DomainError("INVALID", `Întrebare necunoscută: ${qid}.`);
    if (!qid && !text) throw new DomainError("INVALID", "Fiecare răspuns are o întrebare (din bancă sau scrisă).");
    if (memberId) participants.add(memberId); // whoever answered took part
    return { question_id: qid, question_text: qid ? null : text, member_id: memberId };
  });
  for (const id of participants) if (!Number.isInteger(id) || !memberOk(id)) throw new DomainError("INVALID", "Participant necunoscut.");
  if (!participants.size) throw new DomainError("INVALID", "Alege cel puțin un participant.");
  return { date, duration, notes: notes || null, participants: [...participants], answers };
}

function writeChildren(id, v) {
  db.prepare("DELETE FROM interview_rehearsal_participants WHERE rehearsal_id = ?").run(id);
  db.prepare("DELETE FROM interview_rehearsal_answers WHERE rehearsal_id = ?").run(id);
  const ip = db.prepare("INSERT INTO interview_rehearsal_participants (rehearsal_id, member_id) VALUES (?, ?)");
  for (const m of v.participants) ip.run(id, m);
  const ia = db.prepare("INSERT INTO interview_rehearsal_answers (rehearsal_id, question_id, question_text, member_id) VALUES (?, ?, ?, ?)");
  for (const a of v.answers) ia.run(id, a.question_id, a.question_text, a.member_id);
}

function createRehearsal(actor, data) {
  assertCan(actor, "portfolio.rehearsals_manage", null, "Jurnalul repetițiilor îl țin conducerea și departamentul non-tehnic.");
  const v = cleanRehearsal(data);
  const id = db.transaction(() => {
    const newId = db.prepare("INSERT INTO interview_rehearsals (date, duration_min, notes, created_by) VALUES (?, ?, ?, ?)")
      .run(v.date, v.duration, v.notes, actor.id).lastInsertRowid;
    writeChildren(newId, v);
    return newId;
  })();
  return presentRehearsal(rehearsalRow(id));
}

function updateRehearsal(actor, id, data) {
  assertCan(actor, "portfolio.rehearsals_manage", null, "Jurnalul repetițiilor îl țin conducerea și departamentul non-tehnic.");
  const r = rehearsalRow(id);
  const v = cleanRehearsal(data);
  db.transaction(() => {
    db.prepare("UPDATE interview_rehearsals SET date = ?, duration_min = ?, notes = ? WHERE id = ?").run(v.date, v.duration, v.notes, r.id);
    writeChildren(r.id, v);
  })();
  return presentRehearsal(rehearsalRow(r.id));
}

function removeRehearsal(actor, id) {
  assertCan(actor, "portfolio.rehearsals_manage", null, "Jurnalul repetițiilor îl țin conducerea și departamentul non-tehnic.");
  const r = rehearsalRow(id);
  db.prepare("DELETE FROM interview_rehearsals WHERE id = ?").run(r.id);
  return { ok: true };
}

// Speaker rotation: active students (attendance duty) by number of answers given in rehearsals, fewest first.
// `suggested` = those with the fewest answers (judges want every student to speak, A204).
function speakers(actor) {
  assertCan(actor, "portfolio.view");
  const rows = db.prepare(`SELECT m.id, m.full_name AS name, m.role,
      (SELECT COUNT(*) FROM interview_rehearsal_answers a WHERE a.member_id = m.id) AS answers,
      (SELECT COUNT(*) FROM interview_rehearsal_participants p WHERE p.member_id = m.id) AS rehearsals,
      (SELECT MAX(r.date) FROM interview_rehearsal_answers a JOIN interview_rehearsals r ON r.id = a.rehearsal_id WHERE a.member_id = m.id) AS last_answered
    FROM members m WHERE m.status = 'activ'`).all()
    .filter((m) => hasAttendanceDuty(m))
    .sort((a, b) => a.answers - b.answers || (a.last_answered || "").localeCompare(b.last_answered || "") || a.name.localeCompare(b.name));
  const min = rows.length ? rows[0].answers : 0;
  return {
    speakers: rows.map(({ role, ...m }) => m),
    suggested: rows.filter((m) => m.answers === min).slice(0, 5).map((m) => m.id),
  };
}

// ─── AI mock interview ───────────────────────────────────────────────────────────────────────

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function endSessions(memberId, chatId) {
  db.prepare(`UPDATE interview_mock_sessions SET ended_at = ${stamp} WHERE member_id = ? AND chat_id = ? AND ended_at IS NULL`).run(memberId, chatId);
}

// The open session of this chat, or null (an idle one is closed on the way).
function activeSession(memberId, chatId) {
  if (!memberId || !chatId) return null;
  const s = db.prepare("SELECT * FROM interview_mock_sessions WHERE member_id = ? AND chat_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1").get(memberId, chatId);
  if (!s) return null;
  if (Date.now() - Date.parse(s.last_activity_at) > aiPolicy.MOCK_INTERVIEW_IDLE_MIN * 60000) {
    endSessions(memberId, chatId);
    return null;
  }
  return { ...s, plan: JSON.parse(s.plan) };
}

function questionLine(q, number, total) {
  return `*Întrebarea ${number}/${total}* (${awardLabel(q.award)}): ${q.ro}\n(EN: ${q.en})`;
}

// The web button (POST /api/portfolio/interview/mock) validates before sending „interviu <premiu>” through the chat.
function checkStart(actor, award) {
  assertCan(actor, "interview.mock", null, "Simularea de interviu e pentru membrii activi.");
  const key = parseAward(award);
  return key ? `interviu ${key === "judges_choice" ? "judges choice" : key}` : "interviu";
}

// Starts (or restarts) the mock interview of this chat -> the intro + the first question.
function startMock(actor, chatId, award) {
  assertCan(actor, "interview.mock", null, "Simularea de interviu e pentru membrii activi.");
  const key = parseAward(award);
  // "(Not for Initial Interviews)" questions need a CAD/photo to show: not for a text rehearsal.
  const plan = shuffle(pool(key).filter((q) => !/^\(Not for Initial/.test(q.en))).slice(0, aiPolicy.mockInterviewMaxQuestions()).map((q) => q.id);
  if (!plan.length) throw new DomainError("INVALID", "Nu am întrebări pentru acest premiu.");
  endSessions(actor.id, chatId);
  db.prepare("INSERT INTO interview_mock_sessions (member_id, chat_id, award, plan, current_question) VALUES (?, ?, ?, ?, ?)")
    .run(actor.id, chatId, key, JSON.stringify(plan), plan[0]);
  const scope = key && key !== "inspire" ? `premiul ${awardLabel(key)}` : "toate premiile";
  return `Simulare de interviu FTC (${scope}), ${plan.length} întrebări din banca oficială FIRST (rev. ${bank.SOURCE.revision}). ` +
    "Răspunde ca la jurați: concret, cu cifre. La interviul real, rotiți vorbitorii — jurații vor să audă pe toată lumea.\n" +
    "Scrie „sari” pentru altă întrebare sau „stop interviu” ca să închei.\n\n" + questionLine(bank.byId(plan[0]), 1, plan.length);
}

// The note for the agent's turn while a session is open (ai-policy.buildInterviewNote), or null.
function turnContext(actor, chatId) {
  const s = actor && activeSession(actor.id, chatId);
  if (!s) return null;
  const i = s.plan.indexOf(s.current_question);
  const q = bank.byId(s.current_question);
  if (i < 0 || !q) return null;
  const next = s.plan[i + 1] ? bank.byId(s.plan[i + 1]) : null;
  const a = awardOf(q.award);
  const note = aiPolicy.buildInterviewNote({
    awardLabel: awardLabel(q.award), section: a ? a.section : "6.3.9",
    criteria: a ? a.criteria : ["Eforturi, rezultate sau dinamică unică a echipei, care nu se încadrează în celelalte premii"],
    question: q.ro, number: i + 1, total: s.plan.length,
    nextQuestion: next ? questionLine(next, i + 2, s.plan.length) : null,
  });
  return { session_id: s.id, note };
}

// After a successful agent turn: the next question becomes current, or the session ends after the last one.
function advance(sessionId) {
  const s = db.prepare("SELECT * FROM interview_mock_sessions WHERE id = ? AND ended_at IS NULL").get(sessionId);
  if (!s) return;
  const plan = JSON.parse(s.plan);
  const next = plan[plan.indexOf(s.current_question) + 1];
  if (next) db.prepare(`UPDATE interview_mock_sessions SET current_question = ?, last_activity_at = ${stamp} WHERE id = ?`).run(next, s.id);
  else db.prepare(`UPDATE interview_mock_sessions SET ended_at = ${stamp}, last_activity_at = ${stamp} WHERE id = ?`).run(s.id);
}

const START_RE = /^(?:interviu|simulare interviu|simuleaza interviu)(?:\s+(.+))?$/;
const STOP = new Set(["stop", "stop interviu", "gata", "gata interviu", "opreste", "opreste interviul", "inchide interviul"]);
const SKIP = new Set(["sari", "alta", "alta intrebare", "urmatoarea", "next"]);

// Deterministic interview commands (ai/commands.js, no LLM). `norm` = lowercase, no diacritics. -> reply or null.
function command(actor, chatId, norm, { isGroup = false } = {}) {
  if (!actor || !chatId) return null;
  const start = norm.match(START_RE);
  if (start) {
    if (isGroup) return aiPolicy.GROUP_PRIVATE_TEXT;
    try { return startMock(actor, chatId, start[1]); } catch (err) { if (err instanceof DomainError) return err.message; throw err; }
  }
  if (isGroup) return null;
  const s = (STOP.has(norm) || SKIP.has(norm)) ? activeSession(actor.id, chatId) : null;
  if (!s) return null;
  const i = s.plan.indexOf(s.current_question);
  if (STOP.has(norm)) {
    endSessions(actor.id, chatId);
    return `Am încheiat simularea după ${i} ${i === 1 ? "întrebare" : "întrebări"}. Scrie „interviu” (sau „interviu Control”, „interviu Reach”…) ca să mai exersezi.`;
  }
  const next = s.plan[i + 1];
  if (!next) {
    endSessions(actor.id, chatId);
    return "Asta era ultima întrebare; am încheiat simularea. Scrie „interviu” ca să începi alta.";
  }
  db.prepare(`UPDATE interview_mock_sessions SET current_question = ?, last_activity_at = ${stamp} WHERE id = ?`).run(next, s.id);
  return questionLine(bank.byId(next), i + 2, s.plan.length);
}

module.exports = {
  questions, parseAward, listRehearsals, createRehearsal, updateRehearsal, removeRehearsal, speakers,
  startMock, checkStart, turnContext, advance, command, activeSession,
};
