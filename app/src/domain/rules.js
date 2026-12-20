const { DomainError } = require("./errors");

// The ONLY definition of team rules (seasons, thresholds, deadlines, signals), each with an
// article reference. The platform and the AI agent must display the exact text generated here,
// never reformulated (design v2 §5, §94).

// Whether a "motivat" (excused) absence counts as a miss for the percentage. Single switch per design.
// Owner decision 2026-10-01 (overrides design-v2 §5 default): motivated absences do NOT reduce
// the percentage - pct = prezent / (prezent + absent), motivat shown separately, scutit excluded.
const MOTIVATED_COUNTS_AS_ABSENCE = false;

// Session types that count towards the attendance percentage (Art. 19, 51.4). "competitie" is
// tracked separately (Art. 22); "antrenament"/"eveniment" are informative only.
const COUNTING_SESSION_TYPES = ["sedinta", "urgenta"];

const PAUSE_MAX_WEEKS = 8; // Art. 57.3
const PAUSE_ONBOARDING_WEEKS = 4; // Art. 57.5
const ABSENCE_NOTICE_HOURS = 24; // Art. 21.1
const COMPETITION_NOTICE_DAYS = 7; // Art. 22.1
const LATE_MOTIVATION_HOURS = 48; // Art. 21.1: unforeseen situations (illness, emergency) - up to 48h AFTER the meeting
const WARNING_THRESHOLD = 3; // Art. 20.2: written warning at 3 unexcused absences in the season, consecutive or not
const TOTAL_DISCUSSION_THRESHOLD = 5; // Art. 20.3: TL + mentor discussion at the 5th unexcused absence of the season

// Art. 22.1 / 22.2: regional + national competitions are mandatory; international ones are only expected
// (non-participation carries no sanctions). Existing competitions default to 'regional' (mandatory).
const COMPETITION_LEVELS = ["regional", "national", "international"];
const DEFAULT_COMPETITION_LEVEL = "regional";
const MANDATORY_COMPETITION_LEVELS = ["regional", "national"]; // Art. 22.1
// „Văzut ultima dată”: an authenticated request updates members.last_seen_at at most this often.
const LAST_SEEN_RESOLUTION_MS = 60 * 60 * 1000;
// Sliding 30-day session (design-aplicatii-mobile.md): a cookie older than this is re-issued on use.
const SESSION_REFRESH_MS = 24 * 3600 * 1000;

// Mobile push (design-aplicatii-mobile.md): Android has no delivery feedback, so its heartbeat must be fresh;
// any device unseen this long is not pushed to (WhatsApp takes over).
const PUSH_ANDROID_STALE_MS = 3 * 3600 * 1000;
const PUSH_DEVICE_IDLE_MS = 30 * 24 * 3600 * 1000;
const MIN_SESSIONS_FOR_PCT_SIGNAL = 4; // Art. 20.1, avoid noise with too few data points

// Season id "2026-2027" for any date between 2026-09-01 and 2027-08-31 (sep -> aug).
function seasonFor(date) {
  const d = date instanceof Date ? date : new Date(date);
  const month = d.getUTCMonth() + 1; // 1-12
  const year = d.getUTCFullYear();
  const startYear = month >= 9 ? year : year - 1;
  const id = `${startYear}-${startYear + 1}`;
  // Active season: September - February. Extra-season: March - August.
  const active = month >= 9 || month <= 2;
  return {
    id,
    active,
    threshold: active ? 0.75 : 0.5,
    thresholdPct: active ? 75 : 50,
    label: active ? "sezon activ" : "extra-sezon",
    article: "Art. 20.1",
    from: `${startYear}-09-01`,
    to: `${startYear + 1}-08-31`,
  };
}

// Percent = prezent / (prezent + absent + motivat), on counting sessions, in the current season.
// `statuses` = array of 'prezent' | 'absent' | 'motivat' | 'scutit'. 'scutit' (pause) is excluded entirely.
function computeAttendancePct(statuses) {
  const relevant = statuses.filter((s) => s !== "scutit");
  const present = relevant.filter((s) => s === "prezent").length;
  const denomStatuses = MOTIVATED_COUNTS_AS_ABSENCE
    ? relevant
    : relevant.filter((s) => s !== "motivat");
  if (denomStatuses.length === 0) return null;
  return Math.round((present / denomStatuses.length) * 1000) / 10; // one decimal
}

// Competition level to store for a session/event of `type`: null for non-competitions; for a
// competition the given level (validated), else `current`, else the default (Art. 22.1).
function resolveCompetitionLevel(type, level, current) {
  if (type !== "competitie") return null;
  if (level === undefined || level === null || level === "") return current || DEFAULT_COMPETITION_LEVEL;
  if (!COMPETITION_LEVELS.includes(level)) {
    throw new DomainError("INVALID", `Nivel de competiție invalid (${COMPETITION_LEVELS.join(", ")}).`, "Art. 22");
  }
  return level;
}

// Builds the signal list (NOT automatic sanctions - TL + Co-Leader decide, Art. 30.1).
// `records` = chronological array of { date, status, session_type } for ONE member, already
// filtered to counting session types within the current season.
function computeSignals({ records, pctAllTime, sessionCount, pauseWeeks, pauseReturnGapWeeks, warnedThisSeason = false }) {
  const signals = [];

  // Art. 20.2: total unexcused absences in the season (consecutive or not). Not repeated for a member
  // who already got a written warning (or worse) this season (`warnedThisSeason`).
  const totalUnexcused = records.filter((r) => r.status === "absent").length;
  if (totalUnexcused >= WARNING_THRESHOLD && !warnedThisSeason) {
    signals.push({
      code: "avertisment_nemotivate_sezon",
      article: "Art. 20.2",
      message: `Avertisment scris recomandat — ${totalUnexcused} absențe nemotivate în acest sezon (Art. 20.2).`,
    });
  }

  if (totalUnexcused >= TOTAL_DISCUSSION_THRESHOLD) {
    signals.push({
      code: "total_nemotivate_sezon",
      article: "Art. 20.3",
      message: `Discuție TL + mentor — ${totalUnexcused} absențe nemotivate în acest sezon (Art. 20.3).`,
    });
  }

  if (pctAllTime !== null && sessionCount >= MIN_SESSIONS_FOR_PCT_SIGNAL) {
    const season = seasonFor(new Date());
    if (pctAllTime < season.thresholdPct) {
      signals.push({
        code: "sub_prag",
        article: "Art. 20.1",
        message: `Sub pragul minim de prezență — ${pctAllTime}% din ședințe, sub pragul de ${season.thresholdPct}% pentru ${season.label} (Art. 20.1).`,
      });
    }
  }

  if (pauseWeeks !== undefined && pauseWeeks !== null && pauseWeeks > PAUSE_MAX_WEEKS) {
    signals.push({
      code: "pauza_depasita",
      article: "Art. 57.3",
      message: `Pauza depășește maximul — ${pauseWeeks} săptămâni, peste limita de ${PAUSE_MAX_WEEKS} săptămâni per sezon (Art. 57.3).`,
    });
  }

  if (pauseReturnGapWeeks !== undefined && pauseReturnGapWeeks !== null && pauseReturnGapWeeks > PAUSE_ONBOARDING_WEEKS) {
    signals.push({
      code: "revenire_onboarding",
      article: "Art. 57.5",
      message: `Revenire după pauză de ${pauseReturnGapWeeks} săptămâni (peste ${PAUSE_ONBOARDING_WEEKS}) — necesită parcurgerea pașilor de onboarding (Art. 57.5).`,
    });
  }

  return signals;
}

// Absence request deadline check. `sessionType` = 'competitie' uses the 7-day rule (Art. 22.1),
// everything else uses the 24h rule (Art. 21.1). `competitionLevel` 'international' has no deadline and
// no sanctions (Art. 22.2). After the session started, a request is still accepted up to
// LATE_MOTIVATION_HOURS later (Art. 21.1, unforeseen situations); beyond that it is refused.
// Returns { status, onTime, ulterioara, expired, article, requiredHours, message? } where status is
// 'in_termen' | 'tardiva' (too late before the start) | 'ulterioara' (after the start, <= 48h) | 'expirata'.
function checkAbsenceNotice({ now, sessionStart, sessionType, competitionLevel }) {
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const startMs = (sessionStart instanceof Date ? sessionStart : new Date(sessionStart)).getTime();
  const diffHours = (startMs - nowMs) / 3600000;
  const isCompetition = sessionType === "competitie";
  const make = (status, article, requiredHours, message) => ({
    status, onTime: status === "in_termen", ulterioara: status === "ulterioara", expired: status === "expirata", article, requiredHours, message,
  });
  if (isCompetition && competitionLevel === "international") return make("in_termen", "Art. 22.2", 0);
  const article = isCompetition ? "Art. 22.1" : "Art. 21.1";
  const requiredHours = isCompetition ? COMPETITION_NOTICE_DAYS * 24 : ABSENCE_NOTICE_HOURS;
  if (diffHours >= requiredHours) return make("in_termen", article, requiredHours);
  if (diffHours >= 0) return make("tardiva", article, requiredHours);
  if (-diffHours <= LATE_MOTIVATION_HOURS) return make("ulterioara", "Art. 21.1", requiredHours);
  return make("expirata", "Art. 21.1", requiredHours,
    `Termenul de motivare a expirat: în situații neprevăzute absența se poate motiva cel mult ${LATE_MOTIVATION_HOURS} de ore după ședință (Art. 21.1).`);
}

// Who is on the attendance roster of whole-team sessions (Art. 11, 12: mentors and alumni guide the team, they have
// no attendance duty). Also decides the student-only Acasă cards (Prezența mea, Cere motivare, documente lipsă).
const NO_ATTENDANCE_ROLES = ["mentor", "alumni"];
function hasAttendanceDuty(member) {
  return !!member && !NO_ATTENDANCE_ROLES.includes(member.role || "member");
}

// Acasă: a deadline this many days away (0 = today, 1 = tomorrow) or already past is marked urgent on the number cards.
const HOME_URGENT_DAYS = 1;

// Art. 21.1: a motivation request says why (min length, so an empty / one-letter request isn't sent to the managers).
const ABSENCE_REASON_MIN = 3;
const ABSENCE_REASON_MAX = 1000;
function absenceReasonError(reason) {
  const s = typeof reason === "string" ? reason.trim() : "";
  if (s.length < ABSENCE_REASON_MIN) return `Scrie motivul absenței (cel puțin ${ABSENCE_REASON_MIN} caractere).`;
  if (s.length > ABSENCE_REASON_MAX) return `Motivul poate avea cel mult ${ABSENCE_REASON_MAX} de caractere.`;
  return null;
}

// Minor = age < 18 today, from birthdate. Unknown birthdate -> treated as minor (documents, Art. 14.2/59/50.3).
function isMinor(birthdate, now = new Date()) {
  if (!birthdate) return true;
  const b = new Date(birthdate);
  if (isNaN(b.getTime())) return true;
  const ref = now instanceof Date ? now : new Date(now);
  let age = ref.getFullYear() - b.getFullYear();
  const m = ref.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && ref.getDate() < b.getDate())) age--;
  return age < 18;
}

// Minor or adult for documents and consents. Mentors register without a birthdate and are adults (also while the role
// waits for confirmation); for anyone else an unknown birthdate counts as minor.
function memberIsMinor(member) {
  if (!member.birthdate && (member.role === "mentor" || member.requested_role === "mentor")) return false;
  return isMinor(member.birthdate);
}

// --- Faza 2 (design-phase2.md §3) ---
const MINUTES_RETENTION_SEASONS = 3; // Art. 49.2: procese verbale — 3 sezoane
const MAJOR_DECISION_NOTICE_DAYS = 3; // Art. 47.3: propunere cu minimum 3 zile înainte
const BUDDY_SESSIONS = 3; // Art. 43.2: buddy în primele 3 ședințe
const ONBOARDING_CHECK_DAYS = 30; // Art. 43.3: verificare la finalul primei luni
// Art. 43.2 — pașii procesului de integrare, în ordinea din regulament
const ONBOARDING_STEPS = [
  { key: "prezentare", label: "Prezentarea echipei, a structurii și a regulamentului intern", article: "Art. 43.2" },
  { key: "platforma", label: "Acces la platforma CrocoAI", article: "Art. 43.2" },
  { key: "grup_whatsapp", label: "Adăugare în grupul oficial de WhatsApp", article: "Art. 43.2" },
  { key: "buddy", label: `Buddy alocat pentru primele ${BUDDY_SESSIONS} ședințe`, article: "Art. 43.2" },
  { key: "siguranta", label: "Sesiune de siguranță în laborator (Art. 36.5)", article: "Art. 43.2" },
  { key: "documente", label: "Anexa 5 și Anexa 6 semnate", article: "Art. 14.2" },
];

// Art. 59.1–59.3, 45.4: o poză se poate publica doar dacă TOȚI membrii etichetați au acordul foto/video
// (Anexa 13) aprobat și neretras. `consents` = [{ member_id, name, approved: bool, withdrawn: bool }].
function photoPublication(consents) {
  const missing = consents.filter((c) => !c.approved || c.withdrawn);
  if (!missing.length) return { publishable: true, article: "Art. 59.1", message: "Toți membrii etichetați au acordul foto/video." };
  return {
    publishable: false,
    article: "Art. 59.2",
    missing: missing.map((c) => c.member_id),
    message: `Nu se publică: lipsește acordul foto/video (Anexa 13) pentru ${missing.map((c) => c.name).join(", ")} (Art. 59, 45.4).`,
  };
}

// Art. 49.2: un PV aprobat poate fi arhivat/șters doar după 3 sezoane complete.
function minutesRetentionUntil(meetingDate) {
  const season = seasonFor(meetingDate);
  const startYear = Number(String(season.id).slice(0, 4));
  return { until: `${startYear + MINUTES_RETENTION_SEASONS}-09-01`, article: "Art. 49.2" };
}

// Who signs each document and how to submit it (design v2 §7) — the ONLY definition; the
// Documente page and the AI agent both show this text. `minor` = rules.memberIsMinor(member).
const DOCUMENT_SIGNERS = {
  anexa5_confidentialitate: { minor: "Semnezi tu și părintele/tutorele.", adult: "Semnezi tu.", article: "Art. 14.2" },
  anexa6_regulament: { minor: "Semnezi tu și părintele/tutorele.", adult: "Semnezi tu.", article: "Art. 14.2" },
  anexa13_foto_video: { minor: "Semnează părintele/tutorele.", adult: "Semnezi tu.", article: "Art. 59.2" },
  fisa_medicala: { minor: "Completează părintele/tutorele (vizibilă doar ție, Team Leader-ului și mentorilor, în caz de urgență).", adult: "O completezi tu (vizibilă doar ție, Team Leader-ului și mentorilor, în caz de urgență).", article: "Art. 58.3" },
  first_policies: { minor: "Semnează părintele/tutorele.", adult: "Semnezi tu.", article: "program FTC România" },
  consimtamant_participanti_majori: { minor: "Nu se aplică minorilor.", adult: "Semnezi tu.", article: "program FTC" },
  consimtamant_imagine_majori: { minor: "Nu se aplică minorilor.", adult: "Semnezi tu.", article: "program FTC" },
  consimtamant_participanti_minori: { minor: "Semnează părintele/tutorele.", adult: "Nu se aplică majorilor.", article: "program FTC" },
  consimtamant_imagine_minori: { minor: "Semnează părintele/tutorele.", adult: "Nu se aplică majorilor.", article: "program FTC" },
  acord_parental_deplasare: { minor: "Semnează părintele/tutorele, cu cel puțin 7 zile înainte de deplasare.", adult: "Nu se aplică majorilor.", article: "Art. 50.3" },
};
const DOCUMENT_STEPS = "Pași: deschide pagina Documente din CrocoAI → „Descarcă șablonul” → semnează → „Încarcă” (scan sau poză clară) → îl aprobă Team Leader-ul sau Co-Leader-ul.";

function documentGuidance(typeKey, minor) {
  const s = DOCUMENT_SIGNERS[typeKey];
  return { who_signs: s ? (minor ? s.minor : s.adult) : null, steps: DOCUMENT_STEPS };
}

// Resurse (biblioteca comună de fișiere și linkuri), ordinea = ordinea afișată.
const RESOURCE_CATEGORIES = [
  { key: "regulamente", label: "Regulamente & FIRST" },
  { key: "sponsorizari", label: "Sponsorizări & fundraising" },
  { key: "pr", label: "PR & comunicare" },
  { key: "programare", label: "Programare" },
  { key: "mecanica", label: "Mecanică" },
  { key: "proiectare", label: "Proiectare (CAD)" },
  { key: "organizare", label: "Organizare proiecte" },
  { key: "altele", label: "Altele" },
];
// Cloudflare tunnel caps request bodies at 100 MB; stay well under.
const RESOURCE_MAX_FILE_SIZE = 50 * 1024 * 1024;

// Portofoliu (docs/design-portofoliu.md §3) - FTC Competition Manual 2026-27, A201 (not the Regulament).
const PORTFOLIO_ARTICLE = "Competition Manual A201";
const PORTFOLIO_MAX_CONTENT_PAGES = 15; // A201.B: 1 cover + max 15 content pages
const PORTFOLIO_MAX_BYTES = 15 * 1000 * 1000; // A201.D "less than 15MB": the stricter (decimal) reading
const PORTFOLIO_WARN_BYTES = 14 * 1000 * 1000; // close to the limit -> warn
const PORTFOLIO_UPLOAD_MAX_BYTES = 40 * 1024 * 1024; // accept larger files so the checker can report them
// A201.C: US Letter (612x792 pt) or A4 (595.28x841.89 pt), either orientation.
const PORTFOLIO_PAGE_SIZES = [{ label: "A4", w: 595.28, h: 841.89 }, { label: "US Letter", w: 612, h: 792 }];
const PORTFOLIO_PAGE_SIZE_TOLERANCE_PT = 3;
// A201: "Avoid fonts under 10 pt". Font size is estimated from word heights; warn below this estimate.
const PORTFOLIO_MIN_FONT_PT = 10;
const PORTFOLIO_FONT_WARN_PT = 9.5;

// ── Securitate (docs/design-securitate-2026-10.md, decizie Luca 2026-10-16) - no Regulament article ──
// A1: one password policy everywhere (change, reset, registration). 72 = bcrypt's input limit.
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 72;
const TEMP_PASSWORD_LENGTH = 12;
function passwordError(pw) {
  const s = typeof pw === "string" ? pw : "";
  if (s.length < PASSWORD_MIN) return `Parola trebuie să aibă cel puțin ${PASSWORD_MIN} caractere.`;
  if (s.length > PASSWORD_MAX) return `Parola poate avea cel mult ${PASSWORD_MAX} de caractere.`;
  return null;
}
// A3: registration confirmed with a WhatsApp code.
const OTP_CODE_TTL_MIN = 10;
const PENDING_REGISTRATION_TTL_MIN = 30;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_AFTER_SEC = 60;
const OTP_MAX_PER_PHONE_HOUR = 3;
const OTP_MAX_PER_PHONE_DAY = 6;
// Per IP: a school Wi-Fi shares one address (same reasoning as the 30/hour registration limit).
function otpMaxPerIpHour() { return Number(process.env.OTP_MAX_PER_IP_HOUR) || 30; }
// All codes, all phones: caps how much the shared WhatsApp number can be made to send.
// Data retention (cleanup F1; GDPR art. 5(1)(e) "limitarea stocării"; Regulament Art. 41.1 doar datele necesare,
// 41.8 + 49 perioade). Applied daily by services/retention.js. Change a period here, nowhere else.
const RETENTION = {
  // Rejected public applications (Art. 14): nothing to keep them for once decided.
  rejectedApplications: { months: 6, article: "Art. 41.1, 41.8" },
  // WhatsApp message log (`messages`, `wa_message_log`), web AI chat, ai_flags rows; ai_usage aggregates stay.
  messageLogs: { days: 90, article: "Art. 41.1" },
  // Meeting audio is a working file for the PV draft; the transcript stays with the approved PV (Art. 49.2: 3 sezoane).
  meetingAudio: { daysAfterApproval: 30, article: "Art. 49.2" },
  // History of the team chat removed in pachet B (chat_* tables, no UI any more).
  oldTeamChat: { days: 90, article: "Art. 41.1" },
  // Medical-sheet access log (audit_log): long enough to answer an access request or an incident, not forever.
  auditLog: { years: 2, article: "Art. 41.2, 41.7" },
  // Behaviours (services/behaviors.js): as long as sanctions, the closest document type (3 sezoane).
  behaviors: { months: 36, article: "Art. 49.2" },
  // Registered app devices (push tokens) of members who left the team (status 'iesit').
  devices: { memberStatus: "iesit", article: "Art. 41.8" },
  // Caiet: WhatsApp photos never attached to a notebook entry (docs/design-caiet-outreach.md §2).
  notebookInbox: { hours: 24, article: "Art. 41.1" },
  // Contacte STEM: the person's name is erased this long after the last interaction; organization + learning stay.
  stemContacts: { months: 24, article: "Art. 41.1" },
  // Sponsori: the contact person of a refused sponsor is erased this long after the last change.
  sponsorContacts: { months: 24, status: "refuzat", article: "Art. 41.1" },
  // Lab schedule (services/lab-schedule.js): where a member planned to be is only useful for planning.
  labSchedule: { months: 6, article: "Art. 41.1" },
  // Citirea nocturnă a grupurilor (services/wa-scan.js): ce a găsit AI-ul (text extras) + istoricul rulărilor. Ce s-a adăugat în
  // platformă rămâne cu perioada lui; aici se șterge doar evidența citirii.
  waScan: { days: 60, article: "Art. 41.1" },
};

// Citirea nocturnă a grupurilor WhatsApp (docs/design-citire-grupuri.md). Tot ce e prag/limită/oră stă aici.
const WA_SCAN = {
  runAt: "03:30", // Europe/Bucharest, după retenție (03:00) și fereastra de backup
  digestAt: "08:00", // o singură notificare către TL + Co-Leader, dacă s-a găsit ceva
  defaultModel: "claude-haiku-5-5", // suprascris de env WA_SCAN_MODEL; doar furnizorii Claude îl folosesc (rezervele își au modelul lor)
  firstLookbackHours: 24, // grup citit prima dată
  maxLookbackHours: 72, // niciodată mai vechi de atât, chiar dacă cursorul e mai vechi (datele relative „mâine” își pierd sensul)
  maxInputChars: 12000, // mesajele unui grup pe un apel; restul rămân pentru noaptea următoare (cursorul avansează doar până la ultimul citit)
  maxMessageChars: 500,
  maxItemsPerGroup: 8,
  maxOutputTokens: 1500,
  contextItems: 15, // câte elemente existente pe tip se arată modelului ca să nu le repete
  maxRunsPerDay: 3, // rularea de la 03:30 + cel mult 2 reîncercări (doar pentru grupurile eșuate)
  retryAfterMin: 30,
  staleRunMin: 30, // o rulare „în curs” mai veche de atât a fost întreruptă (repornire)
  horizonDays: 400, // o dată mai îndepărtată de atât nu e plauzibilă
  // Mesaje banale: nicio linie cu cel puțin `minWords` cuvinte și niciun link -> fără apel AI.
  trivial: { minWords: 3, minChars: 30 },
  // Teme care nu se extrag niciodată (sănătate, familie, conflict, disciplină): plasă de siguranță în cod, peste prompt.
  // Cuvinte întregi, fără diacritice, litere mici.
  sensitive: /\b(boala|bolnav\w*|spital\w*|doctor\w*|medicament\w*|diagnostic\w*|depresi\w*|anxietate|deces\w*|decedat\w*|inmormant\w*|cearta|certat\w*|conflict\w*|sanctiun\w*|mustrar\w*|exmatricul\w*|avertisment\w*|abuz\w*|divort\w*)\b/,
  // Linkuri care nu intră niciodată în Resurse (invitații de grup, scurtătoare de conversație).
  blockedHosts: ["chat.whatsapp.com", "wa.me", "api.whatsapp.com"],
};

// ── Caiet de inginerie + Outreach (docs/design-caiet-outreach.md) — FTC Competition Manual 2026-27, section 6 ──
// A201.E: the PORTFOLIO only includes progress since 1 January 2026 (judges' "current season").
const PORTFOLIO_EVIDENCE_FROM = "2026-01-01";
function portfolioEligible(date) {
  return !!date && String(date).slice(0, 10) >= PORTFOLIO_EVIDENCE_FROM;
}
// Team judged awards the evidence supports (manual §6.3), with what the judges look for.
const PORTFOLIO_AWARDS = [
  { key: "think", label: "Think", hint: "Procesul de inginerie: lecții învățate, variante comparate, calcule." },
  { key: "control", label: "Control", hint: "Componente → problemă → funcție, feedback de la senzori, fiabilitate." },
  { key: "innovate", label: "Innovate", hint: "Soluție creativă, unică, cu riscul asumat." },
  { key: "design", label: "Design", hint: "Design industrial, estetică și funcționalitate, iterații." },
  { key: "connect", label: "Connect", hint: "Plan de învățare; relații cu profesioniști STEM: ce am învățat." },
  { key: "reach", label: "Reach", hint: "Obiective + strategie de outreach; recrutare de echipe/coach/mentori/voluntari noi în FIRST." },
  { key: "sustain", label: "Sustain", hint: "Plan financiar, planificare de sezon, progres, roluri, succesiune, riscuri." },
];
const NOTEBOOK_SUBSYSTEMS = [
  { key: "intake", label: "Intake" },
  { key: "lift_canal", label: "Lift & canal" },
  { key: "shooter", label: "Shooter" },
  { key: "sasiu", label: "Șasiu & drive" },
  { key: "electronica", label: "Electronică" },
  { key: "software", label: "Software" },
  { key: "strategie", label: "Strategie" },
  { key: "non_tehnic", label: "Non-tehnic" },
];
// `requires`: fields an entry of this type must have (the AI draft is validated the same way).
const NOTEBOOK_TYPES = [
  { key: "lucru", label: "Lucru", requires: ["work_done"] },
  { key: "decizie", label: "Decizie", requires: ["decision", "decision_reason"] },
  { key: "test", label: "Test", requires: ["test_method", "test_result"] },
  { key: "problema", label: "Problemă", requires: ["work_done"] },
  { key: "idee", label: "Idee", requires: ["work_done"] },
  { key: "lectie", label: "Lecție", requires: ["lesson"] },
];
const NOTEBOOK_FIELD_LABELS = {
  work_done: "Ce s-a făcut", decision: "Decizia", options_compared: "Variante comparate", decision_reason: "Motivul",
  test_method: "Metoda de test", test_result: "Rezultatul", lesson: "Lecția", next_steps: "Pașii următori",
};
const NOTEBOOK_TEXT_MAX = 4000;
const NOTEBOOK_TITLE_MAX = 120;
const NOTEBOOK_FILE_MAX_SIZE = 25 * 1024 * 1024;
const NOTEBOOK_WA_ATTACH_MINUTES = 30; // WhatsApp photos sent this long before "DA" go with the entry

// FIRST "Outreach Terms and Definitions" (referenced by manual §6.1.4), as hints next to the numbers.
const OUTREACH_DEFINITIONS = {
  reached: "Persoane atinse = doar oamenii cu care echipa a interacționat efectiv (au vorbit cu voi, au încercat robotul, au participat la activitate). Nu se numără trecătorii, vizualizările sau urmăritorii online.",
  recruited: "Recrutați = echipe, coach, mentori sau voluntari NOI în FIRST (nu au mai participat înainte), aduși de voi în comunitate.",
  mentored: "Mentorat = sprijin continuu, repetat, pentru o altă echipă (nu o singură întâlnire).",
  started: "Echipă pornită = o echipă nouă înregistrată în FIRST datorită ajutorului vostru direct.",
};
const OUTREACH_AUDIENCES = [
  { key: "elevi_primar", label: "Elevi (primar)" },
  { key: "elevi_gimnaziu", label: "Elevi (gimnaziu)" },
  { key: "elevi_liceu", label: "Elevi (liceu)" },
  { key: "profesori", label: "Profesori" },
  { key: "parinti", label: "Părinți" },
  { key: "comunitate", label: "Public larg / comunitate" },
  { key: "industrie", label: "Firme / profesioniști STEM" },
  { key: "autoritati", label: "Autorități / instituții" },
  { key: "echipe_first", label: "Alte echipe FIRST" },
];
const OUTREACH_RECRUITED = [
  { key: "recruited_teams", label: "Echipe noi" },
  { key: "recruited_coaches", label: "Coach noi" },
  { key: "recruited_mentors", label: "Mentori noi" },
  { key: "recruited_volunteers", label: "Voluntari noi" },
];

// Sponsori (Sustain). Level by amount (RON); below the Bronze minimum there is no level.
const SPONSOR_STATUSES = [
  { key: "de_contactat", label: "De contactat" },
  { key: "contactat", label: "Contactat" },
  { key: "in_discutie", label: "În discuție" },
  { key: "semnat", label: "Semnat" },
  { key: "refuzat", label: "Refuzat" },
];
const SPONSOR_LEVELS = [
  { key: "gold", label: "Gold", min: 5000 },
  { key: "silver", label: "Silver", min: 1500 },
  { key: "bronze", label: "Bronze", min: 500 },
];
function sponsorLevel(amount) {
  const n = Number(amount);
  if (amount === null || amount === undefined || amount === "" || !Number.isFinite(n)) return null;
  const l = SPONSOR_LEVELS.find((x) => n >= x.min);
  return l ? l.key : null;
}
// What the team delivers per level (null = not offered at that level).
const SPONSOR_BENEFITS = [
  { key: "site", label: "Menționare pe site", bronze: "nume", silver: "nume + logo", gold: "logo mare + link + descriere" },
  { key: "robot", label: "Logo pe robot", bronze: null, silver: "mic", gold: "mare" },
  { key: "postari", label: "Postări", bronze: "1 postare", silver: "2 postări", gold: "4 postări + story" },
  { key: "vizita", label: "Vizită / demo", bronze: null, silver: "vizită în laborator", gold: "demo la sponsor" },
  { key: "evenimente", label: "Evenimente", bronze: null, silver: "1 eveniment", gold: "toate evenimentele + VIP" },
  { key: "placheta", label: "Plachetă", bronze: "diplomă", silver: "plachetă", gold: "plachetă premium + trofeu" },
];
function sponsorBenefits(level) {
  if (!level) return [];
  return SPONSOR_BENEFITS.filter((b) => b[level]).map((b) => ({ key: b.key, label: b.label, detail: b[level] }));
}
const SPONSOR_FOLLOWUP_TIME = "09:00"; // Europe/Bucharest, the reminder of the follow-up task

// Art. 41.8: la ieșirea din echipă (status 'iesit') fișa medicală se distruge automat (rânduri + fișiere);
// retenția zilnică acoperă membrii deja ieșiți. La reactivare nu se restaurează nimic (se încarcă o fișă nouă).
const MEDICAL_DESTRUCTION = { typeKey: "fisa_medicala", auditAction: "medical_destroyed", article: "Art. 41.8" };

function otpMaxGlobalHour() { return Number(process.env.OTP_MAX_GLOBAL_HOUR) || 60; }
// A3: caps on what one account can make the bot send.
const TASK_TITLE_MAX = 200;
const MAX_ACTIVE_REMINDERS_PER_MEMBER = 20;

// Linkuri predate la teme: doar http(s), url-ul ajunge în href în UI.
const SUBMISSION_LINK_MAX_LEN = 2000;
const SUBMISSION_LINKS_MAX_PER_VERSION = 20;
function normalizeSubmissionLink(raw) {
  const url = String(raw == null ? "" : raw).trim();
  if (!url) throw new DomainError("INVALID", "Scrie linkul.");
  if (url.length > SUBMISSION_LINK_MAX_LEN) throw new DomainError("INVALID", `Linkul e prea lung (maxim ${SUBMISSION_LINK_MAX_LEN} de caractere).`);
  let parsed;
  try { parsed = new URL(url); } catch { throw new DomainError("INVALID", "Link invalid — începe cu http:// sau https://."); }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new DomainError("INVALID", "Link invalid — sunt acceptate doar adrese http:// sau https://.");
  return url;
}

// ─── Program de lucru (docs/design-program-lucru.md) ───
// Lab opening hours per weekday (1 = Monday ... 7 = Sunday, null = closed), the grid step and how far ahead
// members may plan. Change the team's lab hours here, nowhere else.
const LAB_SCHEDULE = {
  slotMin: 60,
  hours: { 1: ["14:00", "21:00"], 2: ["14:00", "21:00"], 3: ["14:00", "21:00"], 4: ["14:00", "21:00"], 5: ["14:00", "21:00"], 6: ["10:00", "18:00"], 7: ["10:00", "18:00"] },
  weeksAhead: 8,
  closureReasonMax: 200,
  maxClosureDays: 62,
};

// ─── Calendar de postări (docs/design-program-lucru.md §2) ───
const POSTS = {
  platforms: { tiktok: "TikTok", ig_reels: "Instagram Reels", ig_post: "Instagram post / carusel", ig_story: "Instagram story", facebook: "Facebook", yt_shorts: "YouTube Shorts" },
  statuses: { idee: "Idee", script: "Script", filmat: "Filmat", editat: "Editat", programat: "Programat", publicat: "Publicat" },
  formats: ["Trend", "Tutorial", "Behind the scenes", "Prezentare robot", "Competiție", "Echipa", "Outreach", "Anunț", "Meme", "Q&A"],
  metrics: ["views", "likes", "shares", "saves", "comments", "follows"],
  checkpoints: { "48h": 48, "7d": 168 }, // hours after publishing
  reminderHours: 24, // before planned_at, to the responsible members + the platform owner
  titleMax: 200,
  textMax: 5000,
  formatMax: 60,
  tagsMax: 200,
  maxOwners: 10,
  exampleTag: "exemplu",
};

// ─── Buget (docs/design-buget.md; Art. 32.3–32.4, 46) ───
// Amounts in RON. Funds are received and paid through the partner entity (Art. 32.3), the platform only records them.
const BUDGET = {
  EXPENSE_CATEGORIES: [
    { key: "piese_robot", label: "Piese robot" },
    { key: "cnc_materiale", label: "CNC & materiale" },
    { key: "filament_consumabile", label: "Filament & consumabile" },
    { key: "inscrieri", label: "Înscrieri competiții" },
    { key: "transport_cazare", label: "Transport & cazare" },
    { key: "tricouri_branding", label: "Tricouri & branding" },
    { key: "outreach", label: "Outreach" },
    { key: "altele", label: "Altele" },
  ],
  INCOME_SOURCES: [
    { key: "sponsor", label: "Sponsor" },
    { key: "donatie", label: "Donație" },
    { key: "grant", label: "Grant" },
    { key: "scoala", label: "Școală" },
    { key: "altele", label: "Altele" },
  ],
  // RON is the ledger currency; others need an exchange rate (RON for 1 unit) and are converted at save time.
  BASE_CURRENCY: "RON",
  CURRENCIES: ["RON", "EUR", "USD", "GBP"],
  EXPENSE_STATUSES: [{ key: "planificata", label: "Planificată" }, { key: "platita", label: "Plătită" }],
  REIMBURSE_STATUSES: [{ key: "de_rambursat", label: "De rambursat" }, { key: "rambursat", label: "Rambursat" }],
  // Sponsorship levels: the single definition above (SPONSOR_LEVELS, Outreach → Sponsori).
  SPONSOR_LEVELS,
  MAX_AMOUNT: 10000000, // RON, sanity cap against typos
  TEXT_MAX: 500,
  NOTES_MAX: 2000,
  MAX_FILE_SIZE: 25 * 1024 * 1024,
  PARTNER: "Fundația Culturală TALNA Țara-Oașului",
  PARTNER_ARTICLE: "Art. 32.3",
  // Art. 46.2: who approves an expense, by value (RON). `unplanned` = no budget line for the category this season.
  // Under 100 lei: TL alone; 100–500: TL + Co-Leader; over 500, or unplanned over 200: TL + a mentor.
  APPROVAL: { tl_alone_below: 100, co_leader_up_to: 500, unplanned_mentor_above: 200 },
  APPROVAL_ARTICLE: "Art. 46.2",
};

// Level of a sponsor amount as { key, label } (budget view); sponsorLevel() above gives the key only.
function sponsorLevelInfo(ron) {
  const key = sponsorLevel(ron);
  const l = SPONSOR_LEVELS.find((x) => x.key === key);
  return l ? { key: l.key, label: l.label } : null;
}

function expenseApproval(ron, { unplanned = false } = {}) {
  const v = Number(ron) || 0;
  const a = BUDGET.APPROVAL;
  const label = v > a.co_leader_up_to || (unplanned && v > a.unplanned_mentor_above) ? "Team Leader + cel puțin un mentor"
    : v >= a.tl_alone_below ? "Team Leader + Co-Leader" : "Team Leader";
  return { label, article: BUDGET.APPROVAL_ARTICLE };
}

module.exports = {
  PORTFOLIO_EVIDENCE_FROM,
  portfolioEligible,
  PORTFOLIO_AWARDS,
  NOTEBOOK_SUBSYSTEMS,
  NOTEBOOK_TYPES,
  NOTEBOOK_FIELD_LABELS,
  NOTEBOOK_TEXT_MAX,
  NOTEBOOK_TITLE_MAX,
  NOTEBOOK_FILE_MAX_SIZE,
  NOTEBOOK_WA_ATTACH_MINUTES,
  OUTREACH_DEFINITIONS,
  OUTREACH_AUDIENCES,
  OUTREACH_RECRUITED,
  SPONSOR_STATUSES,
  SPONSOR_LEVELS,
  sponsorLevel,
  SPONSOR_BENEFITS,
  sponsorBenefits,
  SPONSOR_FOLLOWUP_TIME,
  LAB_SCHEDULE,
  POSTS,
  BUDGET,
  sponsorLevelInfo,
  expenseApproval,
  SUBMISSION_LINK_MAX_LEN,
  SUBMISSION_LINKS_MAX_PER_VERSION,
  normalizeSubmissionLink,
  LAST_SEEN_RESOLUTION_MS,
  SESSION_REFRESH_MS,
  PUSH_ANDROID_STALE_MS,
  PUSH_DEVICE_IDLE_MS,
  RETENTION,
  WA_SCAN,
  MEDICAL_DESTRUCTION,
  PASSWORD_MIN,
  PASSWORD_MAX,
  TEMP_PASSWORD_LENGTH,
  passwordError,
  OTP_CODE_TTL_MIN,
  PENDING_REGISTRATION_TTL_MIN,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_AFTER_SEC,
  OTP_MAX_PER_PHONE_HOUR,
  OTP_MAX_PER_PHONE_DAY,
  otpMaxPerIpHour,
  otpMaxGlobalHour,
  TASK_TITLE_MAX,
  MAX_ACTIVE_REMINDERS_PER_MEMBER,
  RESOURCE_CATEGORIES,
  RESOURCE_MAX_FILE_SIZE,
  PORTFOLIO_ARTICLE,
  PORTFOLIO_MAX_CONTENT_PAGES,
  PORTFOLIO_MAX_BYTES,
  PORTFOLIO_WARN_BYTES,
  PORTFOLIO_UPLOAD_MAX_BYTES,
  PORTFOLIO_PAGE_SIZES,
  PORTFOLIO_PAGE_SIZE_TOLERANCE_PT,
  PORTFOLIO_MIN_FONT_PT,
  PORTFOLIO_FONT_WARN_PT,
  DOCUMENT_SIGNERS,
  DOCUMENT_STEPS,
  documentGuidance,
  MINUTES_RETENTION_SEASONS,
  MAJOR_DECISION_NOTICE_DAYS,
  BUDDY_SESSIONS,
  ONBOARDING_CHECK_DAYS,
  ONBOARDING_STEPS,
  photoPublication,
  minutesRetentionUntil,
  MOTIVATED_COUNTS_AS_ABSENCE,
  COUNTING_SESSION_TYPES,
  PAUSE_MAX_WEEKS,
  PAUSE_ONBOARDING_WEEKS,
  ABSENCE_NOTICE_HOURS,
  COMPETITION_NOTICE_DAYS,
  WARNING_THRESHOLD,
  LATE_MOTIVATION_HOURS,
  COMPETITION_LEVELS,
  DEFAULT_COMPETITION_LEVEL,
  MANDATORY_COMPETITION_LEVELS,
  resolveCompetitionLevel,
  TOTAL_DISCUSSION_THRESHOLD,
  seasonFor,
  computeAttendancePct,
  computeSignals,
  checkAbsenceNotice,
  NO_ATTENDANCE_ROLES,
  hasAttendanceDuty,
  ABSENCE_REASON_MIN,
  HOME_URGENT_DAYS,
  ABSENCE_REASON_MAX,
  absenceReasonError,
  isMinor,
  memberIsMinor,
};
