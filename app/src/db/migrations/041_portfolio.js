// Portofoliu + pregătire interviu (docs/design-portofoliu.md §1). Seeds the agreed page map (cover + 15 content
// pages, editable afterwards). The map is written here on purpose: a migration is history, it must not change when
// code changes. Only plain SQL here - never services (CLAUDE.md: circular require with src/db).

const SEED = [
  { title: "Copertă", summary: "17870, numele echipei, logo, poza robotului, cuprins", awards: [] },
  { title: "Echipa", summary: "Organigrama, obiectivele sezonului", awards: ["sustain", "inspire"] },
  { title: "Sustenabilitate", summary: "Buget, sponsori, regulament, succesiune", awards: ["sustain"] },
  { title: "Dezvoltarea membrilor și experți STEM", summary: "Planul de învățare al membrilor, experții STEM cu care lucrăm", awards: ["connect"] },
  { title: "Outreach", summary: "Plan, evenimente, cifre, recrutări", awards: ["reach"] },
  { title: "Strategia de joc BIOBUZZ", summary: "Analiza jocului și strategia aleasă", awards: ["think", "design"] },
  { title: "Robotul pe scurt", summary: "CAD, gabarit, subsisteme", awards: ["design"] },
  { title: "Intake", summary: "Palete TPU, banda UHMW", awards: ["innovate", "think"] },
  { title: "Liftul și canalul", summary: "Liftul și canalul de transport", awards: ["think"] },
  { title: "Shooter", summary: "Fără turelă, deflector 16–26°", awards: ["think", "innovate"] },
  { title: "Matematică și simulare", summary: "Calculele și simulările din spatele deciziilor", awards: ["think"] },
  { title: "Control", summary: "Senzori, limita de 4 bile, anti-blocare, odometrie", awards: ["control"] },
  { title: "Autonomul", summary: "Rutinele autonome", awards: ["control"] },
  { title: "Arhitectura software și testare", summary: "Structura codului și cum testăm", awards: ["control", "think"] },
  { title: "Iterații v4.1 → v6.1", summary: "Evoluția robotului între versiuni", awards: ["think"] },
  { title: "Ce urmează și lecții", summary: "Planurile următoare și lecțiile sezonului", awards: ["think", "sustain"] },
];

function up(db) {
  db.exec(`
    CREATE TABLE portfolio_pages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      position INTEGER NOT NULL, -- 0 = cover, 1..15 = content page number
      is_cover INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      summary TEXT,
      awards TEXT NOT NULL DEFAULT '[]', -- JSON array of domain/portfolio.js AWARD_KEYS
      status TEXT NOT NULL DEFAULT 'neinceput' CHECK (status IN ('neinceput', 'ciorna', 'review', 'gata')),
      due_date TEXT, -- YYYY-MM-DD (Europe/Bucharest day)
      notes TEXT,
      due_reminded TEXT, -- the due_date the owners were already reminded about
      created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE portfolio_page_owners (
      page_id INTEGER NOT NULL REFERENCES portfolio_pages(id) ON DELETE CASCADE,
      member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      PRIMARY KEY (page_id, member_id)
    );
    CREATE INDEX idx_portfolio_owners_member ON portfolio_page_owners(member_id);

    CREATE TABLE portfolio_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      stored_name TEXT NOT NULL,
      uploaded_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
      uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      check_status TEXT, -- pass | warn | fail | error
      check_result TEXT, -- JSON (services/portfolio-check.js)
      checked_at TEXT
    );

    CREATE TABLE interview_rehearsals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL, -- YYYY-MM-DD
      duration_min INTEGER,
      notes TEXT,
      created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE interview_rehearsal_participants (
      rehearsal_id INTEGER NOT NULL REFERENCES interview_rehearsals(id) ON DELETE CASCADE,
      member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      PRIMARY KEY (rehearsal_id, member_id)
    );
    CREATE TABLE interview_rehearsal_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rehearsal_id INTEGER NOT NULL REFERENCES interview_rehearsals(id) ON DELETE CASCADE,
      question_id TEXT, -- domain/interview-questions.js id, NULL for a question not in the bank
      question_text TEXT,
      member_id INTEGER REFERENCES members(id) ON DELETE SET NULL
    );
    CREATE INDEX idx_rehearsal_answers_member ON interview_rehearsal_answers(member_id);

    CREATE TABLE interview_mock_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      chat_id TEXT NOT NULL,
      award TEXT, -- NULL = mixed
      plan TEXT NOT NULL DEFAULT '[]', -- JSON array of question ids, in the order they are asked
      current_question TEXT, -- id of the question waiting for an answer
      started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      last_activity_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      ended_at TEXT
    );
    CREATE INDEX idx_mock_sessions_chat ON interview_mock_sessions(member_id, chat_id);
  `);
  const insert = db.prepare("INSERT INTO portfolio_pages (position, is_cover, title, summary, awards) VALUES (?, ?, ?, ?, ?)");
  SEED.forEach((p, i) => insert.run(i, i === 0 ? 1 : 0, p.title, p.summary, JSON.stringify(p.awards)));
}

module.exports = { up };
