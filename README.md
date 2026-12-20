# CrocoAI 🐊

**The team platform and WhatsApp AI assistant of a FIRST® Tech Challenge team.**

Built by and for [Perpetuum Mobile](https://perpetuummobile.tech), FTC #17870, Romania. It runs the team's
day-to-day work: members and roles, meetings and attendance, assignments, tasks, documents and announcements.
An AI assistant, "the crocodile", answers on WhatsApp and in the web app.

> 🇷🇴 **Pe scurt:** CrocoAI este platforma internă a echipei Perpetuum Mobile. Include membri și roluri, ședințe cu
> prezență prin cod QR și înregistrare audio, procese-verbale generate de AI, teme pe departamente și grupuri,
> taskuri cu remindere pe WhatsApp, documente GDPR și un asistent AI care răspunde din regulamentul echipei și din
> manualul FTC. Are și inventar, buget, sponsori și outreach, caietul de inginerie cu portofoliul, programul
> laboratorului, statistici și aplicații native pentru iOS și Android. Interfața e în română. Platforma funcționează
> și fără AI (vezi [Fără AI](#using-it-without-ai)).

> **Using CrocoAI in your team?** Keep the "Bazat pe CrocoAI de Perpetuum Mobile #17870" line, and FTC teams must
> credit us in their engineering portfolio. See [Attribution](#attribution-if-your-team-uses-crocoai).

| Home (team leader) | Assignment review (head of department) |
|---|---|
| ![Home](docs/img/home-desktop.png) | ![Assignment](docs/img/tema-desktop.png) |

| Meeting page | Calendar |
|---|---|
| ![Meeting](docs/img/sedinta-desktop.png) | ![Calendar](docs/img/calendar-desktop.png) |

| Phone: home | Phone: to-do list | Phone: meetings | Phone: registration |
|---|---|---|---|
| ![](docs/img/home-mobile.png) | ![](docs/img/teme-mobile.png) | ![](docs/img/sedinte-mobile.png) | ![](docs/img/inscriere-mobile.png) |

*The screenshots use demo data; all names are made up.*

---

## Contents

- [Features](#features)
- [Roles](#roles)
- [How the team uses it](#how-the-team-uses-it), with walkthroughs and examples
- [The AI assistant](#the-ai-assistant): what it is built on, what it can do, its safety limits and costs
- [Using it without AI](#using-it-without-ai)
- [Quick start](#quick-start) and [production install](docs/instalare.md)
- [Configuration](#configuration)
- [Architecture](#architecture)
- [Adapting it for your team](#adapting-it-for-your-team)
- [Development](#development)
- [Attribution](#attribution-if-your-team-uses-crocoai)
- [License](#license)

---

## Features

| Area | What it does |
|---|---|
| **Home** | Number cards (assignments, to-dos, next meeting, attendance, missing documents), a *Ce ai de făcut* list with setup progress, then announcements and meetings. Urgent cards stand out. Leaders also see what waits for their decision: submissions, registration requests, absence excuses and contested behaviours. |
| **Members** (*Echipă*) | One searchable, filterable list with a pop-up per person: contact, roles, groups, documents, attendance and behaviours in one place. Profiles (first name and last name stored separately), roles, departments (technical / non-technical / both), statuses (active, paused, left, alumni), groups of members. The leadership and the mentors see when each member was last active. |
| **Non-Tehnic teams** | The non-technical department is split into 4 teams: *Parteneriate & Finanțare*, *Media & Brand*, *Documentare & Portofoliu* and *Outreach & Comunitate*. Each member picks a team and a role in it, plus an optional second role. Each role says what it does, what it delivers and which FTC awards it feeds. The head of department appoints a coordinator per team and area leads (e.g. *Responsabil TikTok*), and can lock the round. Each team becomes a group, so it can get its own assignments and meetings. |
| **Removing a member** | The Team Leader, the co-leader and the mentors can remove a member from the team. The account is set to *left*, which also destroys the medical sheet, and the member is taken out of the team's groups and out of every WhatsApp group the bot tracks. When someone leaves a tracked WhatsApp group on their own, the people who could remove them get an alert. Nobody is removed automatically. |
| **Self-registration** | A public form (`/inscriere`), on the web only (the mobile apps link to the login page instead). The phone number is verified with a 6-digit code sent on WhatsApp, the new member accepts the team rules, and the username is generated (`firstname.lastname`). Leaders approve the requested role. |
| **Forgotten password** | *Am uitat parola* on the login page sends a 6-digit WhatsApp code to the account's phone, with the same send limits as registration. A new password closes all old sessions. Leaders can also reset an account to a temporary password, which must be changed at the next login. |
| **Meetings** (*Ședințe*) | Scheduling, including weekly series, with an agenda. Attendance by QR code: the organiser shows a code that changes every 30 s and members scan it with their phones. The meeting can be recorded live in the browser, or a recording uploaded afterwards. The recording is transcribed into draft minutes (*proces-verbal*), which are approved and exported. Each meeting has an audience: the whole team, a department, a Non-Tehnic team or a group. Heads schedule for their department, and group leaders for their group. |
| **Attendance** | Per-member statistics, absence excuses (*motivări*) with approval, export. |
| **Assignments** (*Teme*) | Given to a department or a group (individual or team work), with materials, a to-do checklist and a deadline. Members submit files, links and text. Leaders accept the work or send it back for changes. Heads of department manage everything in their department. |
| **Tasks and reminders** | Personal or assigned tasks with an optional "remind me at" time, delivered in the app, as a push notification on the mobile apps, or on WhatsApp. Heads of department set reminders for their department, the Team Leader and the co-leader for anyone or for the whole team (one message in the WhatsApp group instead of one per person). |
| **To-do list** (*De făcut*) | Assignments, tasks and reminders in one list, nearest deadline first, with one-tap done, filters and pop-ups. |
| **Behaviours** (*Comportamente*) | Positive and negative behaviours (general and robotics-specific) that leaders record for members, counted per season. Thresholds follow the team rules: a talk with the head of department at 3 negatives, a team TikTok at every 5, messages to the leaders at 10 and 15. A negative one needs a written reason, and the member can contest it: a leader who did not record it decides, then a mentor. While contested it does not count. |
| **Calendar** | Team events (meetings, training, competitions, events) with weekly series and Google Meet links. A list of the next 30 days also shows your own deadlines and the team's, and competition days stand out; the month view is one tap away. A *Laborator* tab shows who will be at the lab and when: each member sets a usual week and can change single weeks, within the opening hours and closures. |
| **Announcements** | For the whole team or for a department, optionally also posted to the team's WhatsApp group. |
| **Approvals** (*Admin*) | *De aprobat*, at the top of *Admin*, gathers everything that waits for the viewer's decision. |
| **Documents** | GDPR consents and participation forms with an approval matrix, document templates, and data retention rules. Each member sees only the forms for their age (minor or adult). A medical sheet is destroyed automatically when its owner leaves the team. |
| **Outreach** | Outreach events with impact numbers and evidence, STEM contacts, sponsors (level and benefits computed from the amount, follow-up dates become tasks), a social media post planner with owners and metrics at 48 h and 7 days, and team photo albums with consent checks. |
| **Engineering notebook and portfolio** (*Caiet & Portofoliu*) | Notebook entries with authors, award tags and evidence files. A portfolio planner (cover + 15 pages, owners, deadlines, award coverage), PDF versions with an automatic check against the A201 portfolio rules (page count, page size, file size, font size), and interview prep: a question bank, timed rehearsals and an AI mock interview. |
| **Inventory** (*Inventar*) | A parts catalog, stock (every change is logged), the robot's parts list and a *De cumpărat* shopping list. Parts can be added from a photo: the AI proposes the lines and nothing reaches the stock until a person confirms them. |
| **Budget** (*Buget*) | Income, expenses and a planned amount per category and season. Everyone sees the totals; the line items are for the leadership, the mentors and the *Parteneriate & Finanțare* team. |
| **Tehnic** | A 3D viewer of the robot (three.js) and interactive physics simulations that show their formulas. |
| **Statistics** (*Statistici*) | For the Team Leader and the co-leader: member activity, attendance and assignments, progress towards the next competition (inventory, notebook, portfolio, outreach, posts, budget), and app usage. Read-only. |
| **Resources** | A shared library of files and links. |
| **Rules** | The team's internal rules, the FTC Romania rules and the FTC Competition Manual, all searchable. The manual tab has the same reading view as the internal rules (contents by section, every rule, search that jumps to the rule) and a link to the official PDF. The manual is checked monthly for a new version. |
| **Nightly group reading** | Optional (`WA_SCAN_ENABLED`). Once a night an AI model reads the new messages in the tracked WhatsApp groups and adds clear events, tasks, links, contacts and sponsors to the platform. Anything uncertain becomes a proposal for a leader. Phone numbers and emails are removed first, everything added can be undone, and private messages are never read. Tell your team before you turn it on. |
| **PWA** | Installable on phones, works offline (shows an offline page), safe-area aware, built for small screens. The UI uses monochrome SVG icons, no emoji. |
| **Mobile apps** | Native iOS and Android apps (Capacitor) that load the live site and add push notifications, a native meeting recorder, an in-app QR scanner, biometric unlock and an icon badge. Registration stays on the web. |

**The menu.** Each person sees only the sections they may open. The Team Leader sees 13: Acasă · Ședințe (Ședințe,
Prezență) · De făcut · Calendar (Calendar, Laborator) · Echipă · Outreach (Evenimente, Contacte STEM, Sponsori,
Postări, Poze) · Documente · Inventar (Stoc, De cumpărat) · Caiet & Portofoliu (Caiet, Planificare, Versiuni,
Interviu) · Buget · Tehnic (Robot 3D, Simulări) · Chat AI · Admin (Admin, Statistici). Groups, Non-Tehnic roles and
behaviours open from *Echipă*. The QR scanner is a button on *Prezență*, and on *Acasă* on days with a meeting. Links
to tabs that moved still work.

## Roles

| Role | In short |
|---|---|
| **Team Leader** | Everything, including privileged accounts (co-leader, mentors), the data access log and *Statistici*. |
| **Co-Leader** | Runs the team with the Team Leader (members, meetings, assignments, announcements, *Statistici*). Can remove members from the team, except privileged accounts. |
| **Head of department** (technical / non-technical) | Can do for their department and its groups everything the Team Leader can. In mixed groups, both heads see the work. |
| **Mentor** | Oversight: sees and reviews, but has no student duties (no attendance quota, no student documents). Can remove members from the team, except privileged accounts. |
| **Member / Volunteer** | Their own assignments, tasks, attendance, documents and profile. A group leader can also give assignments to their group and schedule its meetings. In Non-Tehnic, the team coordinator leads the team's group, and coordinators and area leads can give tasks to their team's members. |
| **Alumni** | Read-only access to the team's knowledge. |

Every permission lives in one file, [`app/src/domain/policy.js`](app/src/domain/policy.js). A test,
`test/policy-matrix.test.js`, holds the full action × role × status table and fails when a new action has no row.
The UI never checks roles. It asks the server what the user may do (`GET /api/auth/me` → `permissions`).

## How the team uses it

### A weekly meeting, start to finish

1. **Schedule it.** In *Ședințe* → *Ședință nouă*, a head of department picks a date, time, place or Google Meet, and
   the audience (e.g. *Departament Tehnic*, or one Non-Tehnic team), then adds agenda items. Everyone in the audience
   gets a notification and a reminder: a push notification on the mobile apps, otherwise on WhatsApp.
2. **Take attendance.** At the meeting the organiser presses **Prezență cu cod QR**. Members scan the QR with their
   phones (**Scanează prezența** on *Acasă* or *Prezență*) and are marked present. People from other departments can
   join too and are recorded as extras. The organiser can still mark anyone P / A / M (present / absent / excused) by
   hand.
3. **Record it.** **Înregistrează** records the room audio in the browser in small chunks, so a dropped connection
   loses nothing. You can also upload a recording made with a phone.
4. **Minutes.** After the meeting, **Generează ciorna** transcribes the audio (Groq Whisper) and asks the AI for draft
   minutes: attendance, decisions, tasks with owners. The organiser edits and approves them, and they can be exported
   or printed.
5. **Follow up.** Members ask the assistant on WhatsApp: *„ce s-a decis la ședința de azi?”* ("what was decided at
   today's meeting?").

### An assignment for the non-technical department

1. The head of non-technical creates **Temă nouă**: *„Idee de activitate”*, audience *Departament Non-Tehnic*,
   deadline in a week, a template file attached and a checklist ("pick a date", "fill in the form").
2. Members see it on their home page, tick off the checklist and upload their filled-in form.
3. Home shows the head **„3 predări de verificat”**. They open each submission and either **Acceptă** it or send it
   back with **De refăcut** and a comment. The member is notified either way.

### A new member joins

1. A leader shares `https://<your-domain>/inscriere`.
2. The student fills in their first and last name, class, school, password and phone, accepts the team rules, and
   picks *recrut nou*, *membru vechi*, *șef de departament*, *mentor*… Registration works only on the web, not in the
   mobile apps.
3. They receive a WhatsApp code, type it in, and are logged in. The app shows them their generated username
   (`firstname.lastname`). A requested role other than plain member waits for approval in **Admin → De aprobat**.
4. A new Non-Tehnic member then picks a team and a role in **Echipă → Rolul meu**. Once the round is locked, the head
   of Non-Tehnic sets it for them.

### Someone leaves the team

1. A member leaves a team WhatsApp group. The Team Leader, the co-leader and the mentors get an in-app and push
   alert with a link to the member's profile.
2. One of them opens the profile and presses **Elimină din echipă**. The member is set to *left*, their medical
   sheet is destroyed, and the bot removes them from the team's groups and from every WhatsApp group it tracks.

A member who forgot their password presses **Am uitat parola** on the login page and gets a WhatsApp code.

### Talking to the bot on WhatsApp

```text
Member:  taskuri
Croco:   Taskurile tale deschise:
         1. Postare Instagram despre meciul de calificare — termen 24.10
         2. Fișa de activitate — termen 26.10 🔔

Member:  amintește-mi mâine la 17 să încarc fișa medicală
Croco:   Gata, ți-am pus un reminder pentru 20.10, ora 17:00: „Încarcă fișa medicală”. 🐊

Member:  câte absențe pot avea până primesc avertisment?
Croco:   Conform Art. 20.1 din Regulamentul intern, prezența minimă este … (cites the article)

Member:  what's the max robot size at inspection?
Croco:   According to the Competition Manual, … (searches the current FTC manual and cites the section)
```

Several messages sent in a row get one answer. While it works, the bot puts 👀 on the message, and it remembers what
the team's number sent to that person in the last 3 days (reminders, announcements, files).

In a team WhatsApp group, the bot answers only when it is called by name, mentioned, or when someone replies to it. It
quotes the question it answers. It can also pin and unpin messages (*„croco, dă pin la mesajul ăsta”*): for 1, 7 or 30
days, or with no end date. In a group it
only uses public knowledge (rules, the manual, events, resources). For anything personal it answers
*„Scrie-mi în privat pentru asta.”* ("Message me privately for that").

## The AI assistant

### What it is built on

- **[Claude Agent SDK](https://docs.anthropic.com/en/docs/claude-code/sdk)** with **Claude Sonnet** (configurable
  with `AI_MODEL`). The agent runs in-process with ~45 tools registered as an in-process MCP server. It is
  isolated: a fixed empty HOME, no host plugins or MCP servers, no session persistence.
- **The same services as the web app.** Every tool calls the same `app/src/services/*` function as the
  matching HTTP route, as the logged-in member, so the bot can never do more than that member could in the UI.
  `test/f2-ai-parity.test.js` fails if a tool has no matching route.
- **A fallback chain.** If a provider fails, the next one is tried:
  **Claude (main) → Claude (backup token) → any OpenAI-compatible model (e.g. self-hosted Qwen) → Groq.** A failing
  provider is skipped for a cooldown. There is no failover after a tool has already written something, so nothing
  is done twice.
- **Groq Whisper** (`whisper-large-v3`) transcribes meeting audio. The audio is first split with ffmpeg into
  10-minute segments.

### What it can do

Some of the tools:

| Tool | Example request |
|---|---|
| `cauta_regulament`, `cauta_manual_ftc` | "What does the rulebook say about the drive team?" |
| `evenimente_urmatoare`, `anunturi_recente` | "When is the next meeting?" |
| `taskurile_mele`, `creeaza_task`, `creeaza_reminder` | "Remind me Friday at 18:00 to charge the batteries" |
| `temele_mele`, `detalii_tema`, `status_predari_tema` | "What do I still have to hand in?" / (leader) "Who hasn't submitted the activity idea?" |
| `prezenta`, `cere_motivare_absenta`, `decide_motivare` | "Excuse my absence on Tuesday, I had an olympiad" |
| `ultimul_proces_verbal`, `deciziile_sedintei`, `cauta_procese_verbale` | "What did we decide about the budget?" |
| `documentele_mele`, `documente_lipsa_echipa` | "Which forms am I missing?" |
| `cauta_resurse` | "Do we have the CAD tutorial?" |
| `stoc_inventar`, `de_cumparat` | "Do we still have servos in stock?" / "What do we still have to buy?" |
| `cine_vine_la_laborator`, `seteaza_programul_meu` | "Who is at the lab on Saturday?" |
| `propune_intrare_caiet`, `cauta_caiet` | "Add a notebook entry: we tested the new intake today" (saved after **DA**) |
| `portofoliu_plan`, `intrebari_interviu`, `porneste_interviu_simulat` | "Start a mock judging interview" |
| `rolul_meu_nontehnic`, `echipa_nontehnic` | "What does my Non-Tehnic role have to deliver?" |
| `buget_echipa` | "How much money do we have left?" |
| `trimite_whatsapp` (leaders) | "Tell Vlad the lab is closed tomorrow". The message is not sent until the leader replies **DA** (yes) within 10 minutes. |

It also writes the meeting minutes draft, and summarises what changed when FIRST publishes a new version of the
Competition Manual. The summary is posted as an announcement. A photo of parts sent on WhatsApp becomes an inventory
draft, added to the stock only after **DA**.

### Safety and limits

- **Scope.** The assistant only talks about the team, FTC and robotics. The model tags off-topic requests
  (`[REFUZ:…]`), and the server replaces the whole answer with a fixed text, so a jailbreak can't leak a creative
  answer. A crisis tag (`[CRIZA]`) gives a fixed message with help resources and alerts the Team Leader and the
  mentors. Only the category is logged, never the content.
- **Limits** (`app/src/domain/ai-policy.js`, overridable from `.env`):
  - 1500 characters per message;
  - 5 messages per minute;
  - a daily quota per member (3× for leaders);
  - a global daily token budget;
  - a daily cost alert to the Team Leader.
- **Privacy.** In groups the bot refuses all personal data. Ex-members and strangers can't use it. Write
  actions on behalf of others need explicit confirmation.

**Measured cost** with Claude Sonnet:

| Request | Cost |
|---|---|
| Deterministic command | $0 |
| Fixed refusal | ≈ $0.008 |
| A question with a search in the manual or the rules | ≈ $0.015–0.06 |
| Meeting minutes draft | a few cents |

## Using it without AI

AI is optional. With no AI key set, CrocoAI is a complete team platform.

| Feature | Without AI |
|---|---|
| Members, registration, roles, groups | ✅ fully |
| Meetings, QR attendance, recording, minutes | ✅. Write the minutes by hand in the editor. With only `GROQ_API_KEY` you still get the transcript. |
| Assignments, tasks, reminders, calendar, announcements, documents, photos | ✅ fully |
| Inventory, budget, outreach, sponsors, notebook, portfolio planner and A201 check, lab schedule, statistics | ✅ fully |
| Adding inventory from a photo, AI mock interview | ❌. Add parts by hand; rehearse with the question bank. |
| Searching the rules and the FTC manual | ✅ in the web app (*Documente → Regulament / Manuale FTC*) |
| FTC manual updates | ✅ detected monthly. The announcement lists the changed rules without an AI summary. |
| WhatsApp bot, deterministic commands | ✅ `taskuri`, `sedinta` / `evenimente`, `prezenta`, `documente`, `date` / `profil`, `ajutor` |
| WhatsApp bot, free-text questions | ❌. It replies that the assistant isn't configured and lists the commands. |
| Web "Chat AI" page | ❌ (same message) |

Without a WhatsApp gateway, all notifications stay in the app (bell icon), and self-registration is disabled,
because it needs the WhatsApp code. In that case leaders create the accounts and the app shows a one-time password.
*Am uitat parola* needs WhatsApp too, so leaders reset forgotten passwords the same way.

## Quick start

Requirements: Node.js 22, plus ffmpeg and poppler-utils if you want transcription and manual updates.

```bash
git clone https://github.com/Perpetuum-Mobile-FTC/CrocoAI.git
cd CrocoAI/app
cp .env.example .env     # set at least JWT_SECRET and ADMIN_INITIAL_PASSWORD
npm install
npm start                # → http://localhost:3001
```

Log in as `admin` (or `ADMIN_USERNAME`) with `ADMIN_INITIAL_PASSWORD`. You'll be asked to choose a new password.
Then:

1. **Echipă → + Membru nou**: add a few members, or import a CSV / vCard.
2. **Admin**: set your competition deadlines (*Termene*).
3. **Ședințe → Ședință nouă**: schedule a meeting, open it and try **Prezență cu cod QR** from your phone.

For a production setup (Docker, HTTPS, WhatsApp gateway, backups), see **[docs/instalare.md](docs/instalare.md)**.

## Configuration

Everything is set through `app/.env`. [`.env.example`](app/.env.example) documents every variable.

| Variable | Needed for |
|---|---|
| `JWT_SECRET`, `ADMIN_INITIAL_PASSWORD`, `ADMIN_USERNAME` / `ADMIN_FULL_NAME` / `ADMIN_PHONE` | always |
| `APP_BASE_URL` | links in WhatsApp messages |
| `WA_GATEWAY_URL`, `WA_SHARED_SECRET`, `TEAM_GROUP_ID`, `OWNER_PHONE` | WhatsApp ([gateway contract](docs/instalare.md#4-whatsapp-gateway)) |
| `ANTHROPIC_API_KEY` (or `CLAUDE_CODE_OAUTH_TOKEN`), `AI_MODEL` | the AI assistant |
| `CLAUDE_CODE_OAUTH_TOKEN_BACKUP`, `QWEN_*`, `GROQ_API_KEY` + `GROQ_CHAT_MODEL` | AI fallbacks |
| `GROQ_API_KEY` | meeting transcription |
| `GOOGLE_CLIENT_ID` / `_SECRET` / `GOOGLE_TEAM_REFRESH_TOKEN` | automatic Google Meet links |
| `AI_DAILY_LIMIT_MEMBER`, `AI_DAILY_TOKEN_BUDGET`, `AI_DAILY_COST_ALERT_USD`, … | AI limits |
| `APNS_*` (iOS), `NTFY_URL` / `NTFY_PUBLIC_URL` / `NTFY_TOKEN` (Android), `APK_DIR` | push to the mobile apps, Android APK downloads |

## Architecture

```
app/
├── server.js                 Express app, security headers (CSP without inline scripts), SPA routes
├── src/
│   ├── domain/               pure rules, no database
│   │   ├── policy.js         every permission (action × role × status)
│   │   ├── rules.js          thresholds, deadlines, retention, each citing an article of the team rules
│   │   ├── ai-policy.js      AI scope, refusal / crisis texts, limits
│   │   ├── nontech-roles.js  Non-Tehnic teams, roles and area leads
│   │   └── team.js           team name, number, schools, URL: the file another team edits
│   ├── services/             all business logic; called by routes AND AI tools, as the acting member
│   ├── routes/               thin HTTP wrappers (no SQL)
│   ├── ai/                   agent, tools, fallback chain, deterministic commands, confirmations
│   └── db/                   SQLite + numbered migrations (automatic backup before each one)
├── public/                   vanilla ES-module SPA, no build step, PWA (service worker, manifest)
├── knowledge/                team rules, FTC documents (searchable by the app and the AI)
└── test/                     node:test, ~1100 tests
mobile/                       Capacitor 7 shell for iOS and Android (loads the live site, adds native plugins)
```

Every personal notification goes through `services/delivery.js`: first in the app, then as a push notification to
the member's installed apps (APNs directly for iOS, a self-hosted ntfy server for Android, no Firebase), and on
WhatsApp only when no push got through.

The golden rule: **routes and AI tools have no logic of their own.** Both call the same service, so the web app
and the bot always agree. Permissions are defined only in `policy.js`, rules only in `rules.js`, and AI behaviour
only in `ai-policy.js`. Design documents, in Romanian, are in [`docs/`](docs/).

Stack: Node.js 22 · Express 5 · SQLite (better-sqlite3) · Claude Agent SDK · Capacitor 7 · three.js · Docker · `node:test`.

## Adapting it for your team

1. **`app/src/domain/team.js`:** team name, FTC number, schools offered at registration, school email domain,
   public URL.
2. **`app/knowledge/regulament-intern.md` and `anexe.md`:** your own team rules. `rules.js` cites articles from
   them (e.g. `Art. 20.1` for minimum attendance). Adjust the numbers and thresholds there.
3. **Departments:** `tehnic`, `non-tehnic`, `ambele`, defined in `app/src/domain/audience.js`. The Non-Tehnic teams,
   roles and area leads are in `app/src/domain/nontech-roles.js`, and the behaviour catalog in
   `app/src/domain/behaviors.js`.
4. **Branding:** the icons in `app/public/` and the colours in `app/public/css/style.css`.
5. **Mobile apps:** the app id and the site address are in `mobile/capacitor.config.json` (see
   [`mobile/README.md`](mobile/README.md)).
6. **Language:** the UI and the bot are in Romanian. Translating means editing the page modules in
   `app/public/js/pages/` and the texts in `ai-policy.js` / `format.js`.

The FIRST® and Nație Prin Educație documents in `app/knowledge/ftc/` and `app/templates/` belong to their owners
(see [NOTICE.md](NOTICE.md)).

## Development

```bash
cd app
npm test                 # ~1100 tests; the AI is always mocked, no network calls
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues privately, as described in
[SECURITY.md](SECURITY.md): the platform stores data about minors.

## Attribution: if your team uses CrocoAI

> 🇷🇴 **Dacă echipa voastră folosește CrocoAI** (codul, părți din el sau ideea), trebuie să menționați echipa
> **Perpetuum Mobile #17870** în **portofoliul tehnic** (engineering portfolio) și când prezentați platforma
> jurizării. Spuneți ce ați preluat de la noi și ce ați construit voi. Mențiunea „Bazat pe CrocoAI de Perpetuum
> Mobile #17870” de pe pagina de login trebuie să rămână. Detalii în [NOTICE.md](NOTICE.md).

Two rules apply to anyone who uses CrocoAI:

1. **Keep the attribution.** The line *"Bazat pe CrocoAI de Perpetuum Mobile #17870"* on the login page and in your
   docs must stay. This is an additional term of the license (AGPL-3.0 §7(b)).
2. **FTC teams: credit us in your engineering portfolio.** Say that the idea and/or code comes from Perpetuum Mobile
   #17870, and what you changed. Gracious Professionalism® means presenting your own work honestly to judges.

See [NOTICE.md](NOTICE.md) for the exact wording.

## License

[GNU AGPL-3.0](LICENSE), with the attribution requirement in [NOTICE.md](NOTICE.md). You may use, modify and host CrocoAI. If you run a modified version for other people,
you must publish your changes under the same license.

Made with 🐊 by Perpetuum Mobile. FIRST® and FIRST® Tech Challenge are trademarks of FIRST®. This project is not
affiliated with FIRST®.
