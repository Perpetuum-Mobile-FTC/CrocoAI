# CrocoAI — Engineering notebook (Caiet) + Outreach (2026-12-19)

Why: FTC judging (Competition Manual 2026-27, section 6) rewards evidence — one 15-page PORTFOLIO + the interview.
Evidence that is not written down when it happens is lost. These two modules make capturing it cheap, so the portfolio
can later be written from it (the portfolio itself is built by another module, "Portofoliu").

Golden rule unchanged: routes and AI tools are thin wrappers over `services/*` with `actor`; rights only in
`domain/policy.js` (named actions + rows in `test/policy-matrix.test.js`), thresholds/lists/retention only in
`domain/rules.js`, every AI tool has a row in `test/_ai-parity.js`.

## 1. Portfolio rules applied everywhere (rules.js)
- `PORTFOLIO_EVIDENCE_FROM = "2026-01-01"` (manual A201.E: only progress since 1 Jan 2026 counts). Entries / events
  dated earlier are kept but flagged `portfolio_eligible: false` (badge in the UI, excluded from the printable export
  unless `?all=1`).
- Privacy (manual A201, "first names and last initials"): every printable export renders people as **"Prenume I."**
  (`domain/name.portfolioName`). When a member has no separate first/last name stored, names are never guessed
  (lessons 2026-10-22): initials only ("A. B.") and the print shows a note to complete the name parts.
- Award keys: `think, control, innovate, design, connect, reach, sustain` (`rules.PORTFOLIO_AWARDS`, with the
  short criterion each one asks for, shown as a hint in the form).

## 2. Caiet de inginerie (engineering notebook)
Table `notebook_entries` (+ `notebook_authors`, `notebook_files`), migration **040**.

| Field | Notes |
|---|---|
| `entry_date` | YYYY-MM-DD, not in the future |
| authors | members (`notebook_authors`); default = the writer |
| `subsystem` | `intake`, `lift_canal` (lift & canal), `shooter`, `sasiu` (șasiu & drive), `electronica`, `software`, `strategie`, `non_tehnic` |
| `type` | `lucru`, `decizie`, `test`, `problema`, `idee`, `lectie` |
| `title` | ≤ 120 chars |
| `work_done` | ce s-a făcut |
| `decision`, `options_compared`, `decision_reason` | decision + compared variants + why (Think: "comparing choices") |
| `test_method`, `test_result`, `test_value`, `test_unit` | method + result (text) + optional number/unit (e.g. 90 %) |
| `lesson`, `next_steps` | lecția, pașii următori |
| `awards` | JSON array of award keys |
| `session_id` | optional link to a meeting / session (`attendance_sessions`) |
| files | photos / PDFs / CAD screenshots, `data/jurnal/caiet/<entry>/<uuid>.<ext>`, 25 MB each, served only through `GET /api/caiet/files/:id` (images also get a 1600 px JPEG "view" variant) |
| `source` | `web` / `chat` / `whatsapp` |

Required fields per type (`rules.NOTEBOOK_TYPES[].requires`): lucru/problemă/idee → `work_done`; decizie → `decision` +
`decision_reason`; test → `test_method` + `test_result`; lecție → `lesson`.

UI: menu **Caiet** (`/caiet`, detail `/caiet/:id`): filters (subsystem, award, type, author, date range, text), list,
"+ Intrare nouă" form, detail with photos, edit/delete for author/managers, upload files. "Printează" opens
`GET /api/caiet/print?subsystem=…` or `?award=…` (chronological, photos inline, "Prenume I.", `/js/print.js`).

### WhatsApp / chat ("croco jurnal: …")
1. A message like `jurnal: am testat intake-ul, 9 din 10 bile` (WhatsApp private or web chat) reaches the agent
   (same `conversation.js` pipeline). The system prompt tells the model to call **`propune_intrare_caiet`** with the
   structured draft it infers (subsystem, type, fields, awards) and never invent numbers that are not in the message.
2. The tool validates the draft with the same service validation as the route (`notebook.validateDraft`), stores it
   as a pending action (`ai/pending.js`, now with `kind: "caiet"`; the WhatsApp-send kind is unchanged) and returns the
   draft text + "Răspunde DA în 10 minute ca să-l salvez".
3. "DA" → `pending.confirmIfAny` calls `notebook.create(actor, data, { source })` deterministically (no LLM) and
   attaches the writer's WhatsApp photos received in the last 30 minutes (below). Anything else cancels.
4. Photos: a private WhatsApp message from an active member whose caption starts with `jurnal`/`caiet` (optionally
   after `croco`) gets `want_media: true`; `/wa/media` without `groupId` stores the image as an *unattached* notebook
   file of that member (`notebook_files.entry_id IS NULL`). Unattached files older than 24 h are deleted by retention.
   **Assumption:** the gateway (`moldfix-wa`) pushes media for private chats when asked with `want_media` (it does for
   groups); if it does not, the entry is saved without the photo and photos are added from the web page.
5. Read-only tool **`cauta_caiet`** (filters subsystem / award / type / text) = `GET /api/caiet`.

## 3. Outreach (menu **Outreach**, `/outreach`, tabs)
### Evenimente (Reach, Connect)
`outreach_events`: date, name, place, objective, strategy/activity, audience type (`rules.OUTREACH_AUDIENCES`),
`people_reached` (only people **actually interacted with** — definition hint from `rules.OUTREACH_DEFINITIONS`, which
mirrors FIRST's "Outreach Terms and Definitions": reached / mentored / started), recruited **new to FIRST** as separate
counts (teams, coaches, mentors, volunteers), outcome, evidence files (`data/jurnal/outreach/<event>/…`), linked
members. Totals dashboard (events, people reached, recruited by type, members involved) for a date range that defaults
to `PORTFOLIO_EVIDENCE_FROM` → today; printable impact table `GET /api/outreach/events/print`.

### Contacte STEM (Connect)
`stem_contacts`: person (optional) and/or organization, field, interaction dates (JSON list), what we learned, what we
changed because of it. **Minimal personal data:** no phone / email / address fields. Retention
(`rules.RETENTION.stemContacts`, 24 months after the last interaction, Art. 41.1): the person's name is erased, the
organization + learning stay (team knowledge, no personal data).

### Sponsori (Sustain)
`sponsors`: company, contact person, status (`de_contactat`, `contactat`, `in_discutie`, `semnat`, `refuzat`), amount
(RON), level derived from the amount by `rules.sponsorLevel` (Bronze 500–1.499, Silver 1.500–4.999, Gold 5.000+;
below 500 = no level), benefits checklist per level (`rules.SPONSOR_BENEFITS`: site mention, logo on robot, posts,
visit/demo, events, plaque — "—" means not offered at that level), owner, next follow-up date, notes.
- Follow-up: setting/changing the date with an owner creates/updates one task for the owner (`tasks.kind =
  'sponsor_followup'`, due date = follow-up date, reminder 09:00 Bucharest if in the future and the owner has a free
  reminder slot); clearing the date or deleting the sponsor removes the pending task.
- Retention (`rules.RETENTION.sponsorContacts`): the contact person of a `refuzat` sponsor is erased 24 months after
  the last change (Art. 41.1).

## 4. Permissions (policy.js)
| Action | Who | Note |
|---|---|---|
| `notebook.view` | not left (activ / pauză / alumni) | read the notebook + files |
| `notebook.create` | every `activ` account | |
| `notebook.edit` (target `{created_by, author_ids}`) | MANAGERS, or an `activ` creator / author | |
| `notebook.delete` (target `{created_by}`) | MANAGERS, or the `activ` creator | |
| `outreach.view` | not left | events + STEM contacts |
| `outreach.manage` | MANAGERS + `activ` members of department **non-tehnic** | no "Outreach team" role exists yet → non-tehnic dept stands in (`ambele` does not count, it is everyone's default) |
| `sponsors.view` | OVERSIGHT (incl. mentors) + `activ` non-tehnic members | |
| `sponsors.manage` | MANAGERS + `activ` non-tehnic members | |
| `sponsors.view_amounts` | OVERSIGHT, active | amounts are financial data: non-tehnic members see status, level, benefits and follow-up, not the sum; only these set the amount |

UI rights come from `GET /api/auth/me` (`notebook.create`, `outreach.manage`, `sponsors.view`, `sponsors.view_amounts`
added to `UI_ACTIONS`) and per row (`can_edit`, `can_delete`).

## 5. API (all under `requireAuth`)
- `GET /api/caiet?subsystem&award&type&author_id&from&to&q` → `{ entries, can_create }`; `GET /api/caiet/meta` →
  options + recent sessions + members; `GET/PUT/DELETE /api/caiet/:id`; `POST /api/caiet`; `POST /api/caiet/:id/files`
  (multipart `files`); `GET|DELETE /api/caiet/files/:id`; `GET /api/caiet/print?subsystem|award&from&to&all` (HTML).
- `GET /api/outreach/events?from&to` → `{ events, totals, definitions, audiences, can_manage }`; `POST`, `PUT/DELETE
  /events/:id`; `POST /events/:id/files`; `GET|DELETE /api/outreach/files/:id`; `GET /events/print?from&to` (HTML).
- `GET|POST /api/outreach/contacts`, `PUT|DELETE /api/outreach/contacts/:id`.
- `GET|POST /api/outreach/sponsors`, `PUT|DELETE /api/outreach/sponsors/:id`, `PUT /api/outreach/sponsors/:id/benefits`
  `{ key, done }`.

Service entry points other modules may call (e.g. Portofoliu): `notebook.list(actor, { subsystem, award, type,
author_id, from, to, q, eligibleOnly })`, `notebook.forPortfolio(actor, { subsystem, award, from, to })` (rows with
`authors_portfolio`, files), `outreach.listEvents(actor, { from, to })` (→ `{ events, totals }`).

## 6. Tests
`test/caiet.test.js` (service + routes + print + files + retention), `test/caiet-ai.test.js` (draft tool → pending →
DA → saved, cancel, WhatsApp photo attach, `cauta_caiet` parity), `test/outreach.test.js` (events/totals/print,
contacts retention, sponsors levels/benefits/amount hiding/follow-up task, department rights). Policy matrix and AI
parity rows added; menu test updated for the two new sections.
