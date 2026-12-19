# Buget — banii echipei (design, 2026-12-19)

Branch `feat/buget`, migrația **044**. Un singur registru (încasări + cheltuieli) cu sold, bugete pe
categorii pe sezon, export pentru fundație și un tool AI doar de citire.

## Context
- Echipa nu are personalitate juridică: contractele și banii trec prin **Fundația Culturală TALNA
  Țara-Oașului** (Art. 32.3); TL gestionează bugetul, plățile se fac prin fundație pe bază de documente
  justificative (Art. 32.4). Platforma **ține evidența**, nu face plăți.
- Buget anual estimativ pe categorii (Art. 46.1), praguri de aprobare (Art. 46.2), raport financiar la
  final de sezon (Art. 46.3, = exportul).
- Moneda de bază **RON**. O cheltuială (sau încasare) în altă monedă (USD, EUR) are curs de schimb
  (RON pentru 1 unitate); soldul se calculează doar în RON (`amount_ron_cents`, înghețat la salvare).
- Niveluri de sponsorizare: Bronze 500–1.499 RON, Silver 1.500–4.999, Gold 5.000+ (`rules.sponsorLevel`,
  afișat la încasările de tip sponsor).

## Date (migrația `044_budget.sql`)
`budget_entries` — un rând per încasare sau cheltuială:

| Coloană | Note |
|---|---|
| `kind` | `incasare` / `cheltuiala` |
| `entry_date` | `YYYY-MM-DD` (sezonul se calculează din dată, `rules.seasonFor`) |
| `amount_cents`, `currency`, `exchange_rate`, `amount_ron_cents` | sume întregi în bani; `exchange_rate` NULL la RON |
| `source_type`, `source_name` | doar încasări: `sponsor` / `donatie` / `grant` / `scoala` / `altele` + numele |
| `sponsor_id` | **placeholder**, INTEGER NULL fără FK — vezi „Integrare” |
| `category`, `description`, `supplier`, `status` | doar cheltuieli; `status` = `planificata` / `platita` |
| `paid_by` | cine a plătit (text liber; implicit fundația) |
| `reimburse_to_member_id`, `reimburse_to_name`, `reimburse_status` | decontare: NULL = nu e nevoie; `de_rambursat` / `rambursat` |
| `inventory_item_id` | **placeholder**, INTEGER NULL fără FK — vezi „Integrare” |
| `notes` | text liber |
| `file_*`, `stored_name` | un document justificativ (contract, extras, factură), în `data/budget/` |
| `created_by`, `updated_by`, `updated_at` | cine a înregistrat / modificat |
| `deleted_at`, `deleted_by`, `delete_reason` | **soft delete**: rândul rămâne, iese din totaluri |

`budget_plan` — bugetul pe sezon: (`season`, `category`) unic, `amount_cents`.

Fără ștergere automată (retenție): sunt evidențe financiare; copiile oficiale stau la fundație.
Fișierele stau în `data/budget/` (`BUDGET_DIR`), adăugat la backup-ul off-site (`scripts/backup-db.sh`).

## Cine ce poate (`policy.js`, rânduri în `test/policy-matrix.test.js`)
Predicatul nou **`isFundraiser(actor)`** = cine strânge bani. Azi = `isManager` (TL, co-leader, ambii șefi
de departament; `head_nontech` e inclus). La integrare se leagă de apartenența la echipa
„Parteneriate & Finanțare” (ramura roluri non-tehnice) — o singură linie de schimbat, tot restul folosește
predicatul.

| Acțiune | Cine |
|---|---|
| `budget.view` — sold, totaluri pe categorii, planificat vs cheltuit | orice cont `activ` sau `pauza` |
| `budget.view_details` — rândurile: furnizor, facturi, cine a plătit, sumă per sponsor | OVERSIGHT activ (TL, co-leader, șefi, mentori) + fundraiseri |
| `budget.record_income` | fundraiseri + MANAGERS |
| `budget.record_expense` | MANAGERS (TL, co-leader, șefi). **Mentorii nu** înregistrează: în platformă mentorii supraveghează (văd tot), nu operează (la fel ca taskuri, evenimente, termene); Art. 46.2 le dă rolul de a aproba, nu de a cheltui |
| `budget.edit` (target = rândul) | TL / co-leader, sau autorul cât timp mai are dreptul de înregistrare pentru acel tip |
| `budget.delete` (soft) | doar Team Leader (Art. 32.1, 32.4) |
| `budget.manage_plan` | TL + co-leader (Art. 46.1) |
| `budget.export` | aceiași ca `view_details` (e același conținut, alt format; mentorii primesc raportul, Art. 46.3) |

Fiecare creare / modificare / atașare de fișier / ștergere / schimbare de plan → `audit_log`
(`budget.create|update|file|delete|plan`, `object_type = budget_entry|budget_plan`, `detail` = sumele și
câmpurile schimbate, fără date personale).

## Reguli (`rules.js`)
- `BUDGET_EXPENSE_CATEGORIES` (piese robot, CNC & materiale, filament & consumabile, înscrieri competiții,
  transport & cazare, tricouri & branding, outreach, altele), `BUDGET_INCOME_SOURCES`, `BUDGET_CURRENCIES`.
- `SPONSOR_LEVELS` + `sponsorLevel(ron)`.
- `expenseApproval(ron, { unplanned })` → cine aprobă conform Art. 46.2 (informativ, afișat la cheltuială;
  „neplanificată” = categoria nu are buget pe sezon).

## Ce vede fiecare
- **Toți (Acasă + Buget)**: „Cât mai avem” = încasări − cheltuieli plătite (toate sezoanele), cât rămâne după
  cheltuielile planificate, și pentru sezonul ales: total încasat, total cheltuit, pe fiecare categorie buget /
  cheltuit / planificat / rămas. Nicio sumă per sponsor, niciun furnizor.
- **Detalii**: lista rândurilor (filtre tip/categorie/sezon, opțional și cele șterse), fișiere, nivel sponsor,
  aprobare Art. 46.2, decontări.

## API (`/api/budget`, `docs/api-v2.md`)
| Metodă | Rută | Serviciu |
|---|---|---|
| GET | `/summary?season=` | `summary` (+ catalog + drepturi `can`) |
| GET | `/entries?kind&category&season&include_deleted=1` | `listEntries` |
| GET | `/entries/:id` | `getEntry` |
| POST | `/entries` (JSON sau multipart cu `file`) | `createEntry` |
| PUT | `/entries/:id` | `updateEntry` |
| POST | `/entries/:id/file` | `attachFile` |
| GET | `/entries/:id/file` | `openFile` |
| DELETE | `/entries/:id` `{ reason }` | `removeEntry` (soft) |
| PUT | `/plan` `{ season, lines: [{ category, amount }] }` | `setPlan` |
| GET | `/export/csv?season=`, `/export/html?season=` | `ledger` (CSV `;` + BOM ca la prezență; HTML cu `/js/print.js`) |

## AI (doar citire, fără tool-uri de scriere pentru bani)
- `buget_echipa` → `GET /api/budget/summary` — „câți bani mai avem?”, „cât am cheltuit pe piese?”.
- `buget_detalii` `{ tip?, categorie? }` → `GET /api/budget/entries` — doar pentru cine are `view_details`;
  restul primesc exact refuzul rutei. Ambele au rând în `test/_ai-parity.js`. Nu sunt în
  `GROUP_PUBLIC_TOOLS` (în grupuri → „Scrie-mi în privat”).

## UI
Secțiune nouă **Buget** (`/buget`, vizibilă cu `budget.view`): carduri sold, tabel pe categorii cu bare
planificat vs cheltuit, apoi (cu drept) lista rândurilor, „+ Încasare”, „+ Cheltuială”, „Buget sezon”,
„Export CSV” / „Printează”. Card „Cât mai avem” pe Acasă pentru toți (link spre /buget). Ținte ≥ 44px.

## Integrare (după merge cu celelalte ramuri)
- **Sponsori (Outreach → Sponsori)**: `budget_entries.sponsor_id` devine referință la rândul sponsorului
  (fără FK în SQLite fără rebuild — validare în serviciu); formularul de încasare primește un select de
  sponsori; pipeline-ul poate crea încasarea când un sponsor trece în „plătit”. `SPONSOR_LEVELS` se
  deduplică cu ce definește ramura de sponsori.
- **De cumpărat (inventar)**: `inventory_item_id` leagă cheltuiala de linia de cumpărături; „comandat” poate
  propune o cheltuială `planificata`, „primit” nu schimbă banii.
- **Parteneriate & Finanțare**: `isFundraiser` → `isManager(actor) || membru activ al echipei`.
