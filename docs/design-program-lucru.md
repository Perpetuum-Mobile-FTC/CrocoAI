# CrocoAI — Program de lucru (lab schedule) + Calendar de postări (design, 2026-12-19)

Branch `feat/program-lucru`, migration `043_program_lucru.sql`. Same golden rule as everywhere: routes and AI tools
are thin wrappers over `src/services/*` with `actor`; permissions only in `src/domain/policy.js` (rows in
`test/policy-matrix.test.js`), rules/limits only in `src/domain/rules.js`, times in Europe/Bucharest via
`src/domain/time.js`.

## 0. Where it lives in the UI
No new top-level section (the menu test and the phone bar stay as they are): the **Calendar** section gets tabs
`Calendar` · `Laborator` · `Postări` (`/calendar?tab=laborator`, `/calendar?tab=postari`). Each tab is shown from
`GET /api/auth/me` permissions (`lab.view`, `posts.view`). Acasă gets one card: **„Cine e azi la laborator”**.

## 1. Program de lucru (lab schedule)

### 1.1 Rules (`rules.LAB_SCHEDULE`)
- `slotMin` (60; 30 also works) — grid step. Intervals are stored in minutes and must be multiples of it.
- `hours` — lab opening window per weekday (1 = Monday … 7 = Sunday), `null` = closed that weekday.
  Default: Mon–Fri 14:00–21:00, Sat–Sun 10:00–18:00 (change it here, nowhere else).
- `weeksAhead` (8) — how far ahead a member may plan. Past days are read-only (a save never touches them).
- `closureReasonMax` (200).

### 1.2 Model
- `lab_default_intervals(member_id, weekday, start_min, end_min)` — the member's usual week („programul obișnuit”),
  set once.
- `lab_weeks(member_id, week_start)` — marks a week the member set explicitly (even empty = „nu vin săptămâna asta”).
- `lab_plan_intervals(member_id, date, start_min, end_min)` — intervals of explicitly set weeks.
- `lab_closures(id, date_from, date_to, start_min?, end_min?, reason, created_by)` — lab closed (holiday, no access);
  whole days, or a time range on each day of the period.

**Effective plan** of a member for a date = the week's explicit intervals if `lab_weeks` has that week, else the
default pattern for the weekday; then clipped to the opening hours and with closures cut out. Changing the default
therefore also changes weeks that were never set explicitly (incl. past ones — accepted, history is informative).

### 1.3 Who
| Action | Who |
|---|---|
| `lab.view` | every **active** account (whole team's schedule, heatmap, „azi la laborator”) |
| `lab.plan` | an active account, **only for themselves** (target `{ member_id }`) |
| `lab.manage_closures` | MANAGERS (TL, co-leader, heads) |

### 1.4 Behaviour
- **Programul meu**: weekly grid (days × slots). Tap toggles a slot; mouse drag paints; on touch, long-press then drag
  paints (normal swipes still scroll). Day header toggles the whole day. Buttons: „Copiază săptămâna trecută”,
  „Ca de obicei” (drop the explicit week → default pattern), „Golește”, „Salvează ca program obișnuit”. Closed slots
  (outside hours / closures) are not selectable. Save = one PUT of the whole week; the server keeps past days as they
  were and cuts closures out (answer says how many intervals were cut).
- **Echipa**: week navigation, filter (Toți / Tehnic / Non-Tehnic / a group the viewer can see), heatmap per slot
  (total; tap → names + Tehnic / Non-Tehnic / Ambele counts), day view (who comes when, as timeline bars), closures
  list; managers add/remove closures. A new closure notifies (in-app + push, **no WhatsApp**) the members who had
  planned time in it.
- Department counting: `tehnic`, `non-tehnic`, `ambele` are counted separately; filter „Tehnic” = tehnic + ambele,
  „Non-Tehnic” = non-tehnic + ambele.
- **Acasă**: today's people with their intervals, how many are there now, the closure if any, and the viewer's own
  plan for today (or a link to fill it in).
- Planned vs actual attendance: **not done** — attendance is per meeting session, not per lab hour, so there is
  nothing to compare against without a check-in feature.

### 1.5 API (`/api/lab`)
`GET /me?week=` · `PUT /me/weeks/:week` `{ days: { "YYYY-MM-DD": [{start,end}] } }` · `DELETE /me/weeks/:week`
(back to default) · `POST /me/weeks/:week/copy-previous` · `PUT /me/default` `{ days: { "1": [{start,end}] } }` ·
`PUT /me/days/:date` `{ intervals: ["16:00-19:00"] }` · `GET /team?week=&dept=&group=` · `GET /day?date=` ·
`GET /member/:id?from=&days=` · `GET /closures` · `POST /closures` · `DELETE /closures/:id`.

### 1.6 AI
- `cine_vine_la_laborator { data? }` → `GET /api/lab/day?date=` („cine vine mâine la robotică?”).
- `programul_membrului { membru_id?, nume? }` → `GET /api/lab/member/:id` (next 7 days; default the writer;
  „când vine X?”). A name matching several members lists them instead.
- `seteaza_programul_meu { data, intervale[] }` → `PUT /api/lab/me/days/:date`, **with confirmation**: the tool
  validates and creates a pending action (`ai/pending.js`, kind `lab_day`); it runs only when the member answers
  „DA” within 10 minutes (same path as `trimite_whatsapp`). In `WRITE_TOOLS`. Not available in WhatsApp groups.

### 1.7 Retention
`rules.RETENTION.labSchedule` (6 months): plan rows and closures older than that are deleted by the daily job.

## 2. Calendar de postări (social media content calendar)

### 2.1 Model
- `social_posts`: `title` (idea / hook, required), `platform` (`tiktok`, `ig_reels`, `ig_post` = post/carusel,
  `ig_story`, `facebook`, `yt_shorts`), `format` (free text with suggestions: Trend, Tutorial, Behind the scenes…),
  `planned_at` (ISO UTC, optional — an idea can have no date), `hook`, `script` (script / caption), `status`
  (`idee → script → filmat → editat → programat → publicat`), `link` (http/https, after publishing),
  `published_at` (set when status becomes `publicat`), `tags` (comma-separated, e.g. `exemplu`), reminder flags,
  `created_by`.
- `social_post_owners(post_id, member_id)` — responsible member(s).
- `social_post_metrics(post_id, checkpoint '48h'|'7d', views, likes, shares, saves, comments, follows)` — manual.
- `social_platform_owners(platform, member_id)` — „responsabil de platformă”.
- Seed: 4 example ideas tagged `exemplu` (no date); „Șterge exemplele” removes them in one click.

### 2.2 Who
| Action | Who |
|---|---|
| `posts.view` | every active account |
| `posts.edit` | MANAGERS; active members/volunteers of the Non-Tehnic department (`non-tehnic` only — `ambele` is everyone's default) = „Media”; on a given post also its responsible members and its platform's owner |
| `posts.manage_owners` | TL, co-leader, head of Non-Tehnic |

**Assumption:** there are no per-team roles (Media) on this branch yet, so „Media” = Non-Tehnic department. At
integration with the Non-Tehnic roles feature, only the `posts.edit` check changes (one function in policy.js).

### 2.3 Behaviour
- Views: **Săptămână** (7 day columns on desktop, stacked days on the phone, platform colour + status chip) and
  **Listă** (filters: status, platform, „ale mele”; ideas without a date at the end). Editor in a modal.
- **De urmărit** (for platform owners and responsible members): posts in the next 7 days that are not `programat` /
  `publicat`, and published posts whose 48h / 7d metrics are due but empty.
- Reminders (`reminder-scheduler` tick, in-app + push only, never WhatsApp): `rules.POSTS.reminderHours` (24) before
  `planned_at` to the responsible members + the platform owner, if the post is not yet `publicat`; 48h and 7d after
  `published_at` a reminder to enter metrics. Moving `planned_at` re-arms the reminder.

### 2.4 API (`/api/posts`)
`GET /?from=&to=&status=&platform=&mine=` · `GET /:id` · `POST /` · `PATCH /:id` · `DELETE /:id` ·
`PUT /:id/metrics/:checkpoint` · `DELETE /examples` · `GET /overview` · `GET /owners` · `PUT /owners/:platform`
`{ member_id | null }` · `GET /meta` (platforms, statuses, format suggestions).

No AI tool for posts in this iteration (not asked for).

## 3. Tests
`test/program-lucru.test.js`: rules (slots, clipping, closures, past days, week bounds), effective plan
(default vs explicit week, copy previous), team heatmap counts per department + filters, closures (permission,
notification without WhatsApp), Acasă card, AI tools (read parity with the routes, write tool → pending → DA),
`test/postari.test.js`: CRUD + permissions (media / tehnic member / responsible / manager), status → published_at,
metrics, platform owners, overview, reminders (once, no WhatsApp, re-armed on move), example cleanup, migration seed.
