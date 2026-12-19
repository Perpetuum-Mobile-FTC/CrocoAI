-- Program de lucru (lab schedule) + Calendar de postări (docs/design-program-lucru.md).
-- Times of day are minutes from 00:00 Europe/Bucharest; dates are Bucharest calendar days (YYYY-MM-DD).

-- A member's usual week (weekday 1 = Monday ... 7 = Sunday), used for every week not set explicitly.
CREATE TABLE lab_default_intervals (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL CHECK (end_min > start_min),
  PRIMARY KEY (member_id, weekday, start_min)
);

-- A week the member set explicitly (even with no interval = „nu vin săptămâna asta”). week_start = Monday.
CREATE TABLE lab_weeks (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (member_id, week_start)
);

CREATE TABLE lab_plan_intervals (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL CHECK (end_min > start_min),
  PRIMARY KEY (member_id, date, start_min)
);
CREATE INDEX idx_lab_plan_date ON lab_plan_intervals(date);

-- Lab closed (holiday, no access): whole days, or the same time range on each day of the period.
CREATE TABLE lab_closures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  start_min INTEGER,
  end_min INTEGER,
  reason TEXT NOT NULL,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_lab_closures_dates ON lab_closures(date_to, date_from);

-- Social media content calendar (Media team).
CREATE TABLE social_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  platform TEXT NOT NULL,
  format TEXT,
  planned_at TEXT,
  hook TEXT,
  script TEXT,
  status TEXT NOT NULL DEFAULT 'idee' CHECK (status IN ('idee', 'script', 'filmat', 'editat', 'programat', 'publicat')),
  link TEXT,
  published_at TEXT,
  tags TEXT,
  reminded INTEGER NOT NULL DEFAULT 0,
  metrics_reminded_48h INTEGER NOT NULL DEFAULT 0,
  metrics_reminded_7d INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_social_posts_planned ON social_posts(planned_at);

CREATE TABLE social_post_owners (
  post_id INTEGER NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, member_id)
);

CREATE TABLE social_post_metrics (
  post_id INTEGER NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
  checkpoint TEXT NOT NULL CHECK (checkpoint IN ('48h', '7d')),
  views INTEGER, likes INTEGER, shares INTEGER, saves INTEGER, comments INTEGER, follows INTEGER,
  recorded_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (post_id, checkpoint)
);

-- „Responsabil de platformă”: one member per platform.
CREATE TABLE social_platform_owners (
  platform TEXT PRIMARY KEY,
  member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Example ideas, tagged „exemplu” (Calendar postări → „Șterge exemplele”).
INSERT INTO social_posts (title, platform, format, hook, script, status, tags) VALUES
  ('O zi în laborator în 30 de secunde', 'tiktok', 'Behind the scenes',
   'POV: ai 3 ore până la competiție și robotul nu pornește',
   'Cadre rapide: banc de lucru, cod pe laptop, primul test pe teren. Text pe ecran cu ora. Final: robotul punctează.', 'idee', 'exemplu'),
  ('Robotul nostru explicat în 5 slide-uri', 'ig_post', 'Prezentare robot',
   'Cum am construit robotul pentru BIOBUZZ',
   'Slide 1: robotul complet. 2: șasiu. 3: mecanismul de colectare. 4: autonomie. 5: echipa + CTA „urmărește-ne”.', 'idee', 'exemplu'),
  ('Întreabă un membru: de ce robotică?', 'ig_reels', 'Q&A',
   'Am întrebat 5 colegi de ce au intrat în echipă',
   'Răspunsuri scurte, câte 5 secunde fiecare, subtitrate. Ultimul răspuns amuzant.', 'idee', 'exemplu'),
  ('Countdown până la Etapa Regională', 'ig_story', 'Competiție',
   'Mai sunt X zile!', 'Story cu sticker de countdown + poză de la ultimul antrenament.', 'idee', 'exemplu');
