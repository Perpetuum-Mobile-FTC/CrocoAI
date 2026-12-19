# CrocoAI — Roluri în Departamentul Non-Tehnic (design)

Reorganizarea din 19.12.2026: Departamentul Non-Tehnic are **4 echipe** cu roluri definite. Fiecare membru
Non-Tehnic alege **o echipă + un rol principal** și, opțional, **un rol secundar**. Șeful Non-Tehnic
(`head_nontech`) și TL / Co-Leader văd cine ce a ales, pot corecta, închid runda și transformă echipele în grupuri.

Aceeași regulă de aur: rutele (`/api/nontech-roles`) și tool-urile AI apelează doar `services/nontech-roles.js`
cu `actor`; permisiunile DOAR în `policy.js` (`nontech_roles.*`); catalogul DOAR în `src/domain/nontech-roles.js`.

## 1. Cine alege (decizie, de confirmat de Luca)

Departamentul unui membru e `members.department` (`tehnic` | `non-tehnic` | `ambele`; implicit `ambele` la conturile
noi). Pentru Non-Tehnic folosim aceeași regulă ca destinatarii temelor și prezenței pe departament
(design-teme-grupuri §1.4): **rol `member` / `volunteer`, `department` = `non-tehnic` SAU `ambele`, `status` =
`activ`** (`policy "nontech_roles.eligible"`). Liderii, șefii și mentorii nu aleg (ei coordonează).
Consecință: membrii cu `ambele` (inclusiv cei rămași pe valoarea implicită) sunt rugați să aleagă. Dacă cineva e de
fapt doar la Tehnic, liderii îi corectează departamentul în profil și dispare din listă.

## 2. Catalog (`src/domain/nontech-roles.js`)

Date pure: `TEAMS = [{ key, label, about, roles: [{ key, label, does, deliverable, awards: [] }] }]`.
Echipe: `parteneriate` (Parteneriate & Finanțare), `media` (Media & Brand), `documentare` (Documentare &
Portofoliu), `outreach` (Outreach & Comunitate) — 14 roluri. Cheile se păstrează (rândurile le folosesc); un rol scos
primește `retired: true`, nu se șterge.

**Domenii cu responsabil** (`AREAS`, date — se adaugă un rând ca să apară un domeniu nou):
Media & Brand → „Responsabil TikTok”, „Responsabil Instagram”, „Responsabil Facebook/YouTube”;
Documentare & Portofoliu → „Responsabil caiete tehnice”, „Responsabil portofoliu”.

Reguli de alegere: echipa există; rolul principal e din echipa aleasă; rolul secundar e opțional, din **oricare**
echipă, diferit de principal. Grupul CrocoAI se face doar după echipă (rolul secundar nu mută pe nimeni în alt grup).

## 3. Model de date — migrația `039_nontech_roles.sql`

```sql
nontech_choices (member_id PK → members, team_key, primary_role, secondary_role NULL, chosen_by → members, updated_at)
nontech_teams   (team_key PK, coordinator_id → members NULL, group_id → teams NULL)   -- coordonator + grupul creat
nontech_area_leads (area_key PK, member_id → members, appointed_by, appointed_at)       -- un responsabil / domeniu
nontech_round   (id = 1, locked 0/1, changed_by, changed_at, notified_at)               -- runda curentă
```
Un rând pe membru (alegerea curentă). `chosen_by` ≠ membrul = setat de șef. Când un membru își schimbă echipa
(sau alegerea e ștearsă), pierde coordonarea și domeniile celeilalte echipe (o revenire cere o nouă numire).

## 4. Permisiuni (`policy.js`)

| Acțiune | Cine |
|---|---|
| `nontech_roles.eligible` (target = rândul membrului) | §1 — cine trebuie să aleagă |
| `nontech_roles.choose` (target = rândul membrului + `locked`) | doar el pentru el, eligibil, cât runda e deschisă. Fără target = „e eligibil” (tab-ul „Rolul meu”) |
| `nontech_roles.manage` | `head_nontech` activ + TL / Co-Leader activi: matricea, atribuire/corectare, închidere/redeschidere, coordonatori, „Aplică în grupuri”, notificarea |
| `nontech_roles.view` | orice cont `activ` / `pauza`: rolul cuiva (profil), componența echipelor, tool-urile AI |
| `nontech_roles.lead_area` (target `{ area }`) | responsabilul activ al domeniului; fără target = al oricărui domeniu |
| `tasks.assign` (extins, target `{ member_id, led_by_actor }`) | MANAGERS ca înainte + coordonatorul / un responsabil de domeniu activ, pentru un membru al echipei lui |

Predicat pur exportat: `policy.isAreaLead(member, area?)` citește `member.area_leads`, încărcat de
`services/nontech-roles.withAreaLeads(member)`. Alte module (ex. calendarul de conținut social media) îl folosesc așa:
`can(withAreaLeads(actor), "nontech_roles.lead_area", { area: "tiktok" })`.

Lista „cine n-a ales” și cine a setat alegerea sunt doar în matricea șefului.

## 5. Fluxuri

- **Membru** (Echipă → „Rolul meu”): cele 4 echipe, fiecare rol cu „ce face / livrabil / premiu”, alege echipa +
  principal (+ secundar). „Ai ales: …” sus. Poate schimba până se închide runda; după, vede alegerea read-only.
- **Șef** (Echipă → „Roluri Non-Tehnic”): sumar (aleși / fără alegere / roluri goale), matricea pe echipe și roluri,
  lista membrilor fără alegere, „Setează” per membru (și după închidere), coordonator per echipă (dintre membrii
  echipei), „Închide runda” / „Redeschide runda”.
- **Responsabili de domeniu**: șeful (sau TL / Co-Leader) numește din matrice câte un responsabil pe domeniu, dintre
  membrii echipei domeniului. Responsabilul (și coordonatorul) organizează membrii echipei cu serviciile existente:
  - **teme**: devine ★ în grupul echipei la „Aplică în grupuri”, deci are „+ Temă nouă” pentru grup (regula existentă
    `assignments.create` pentru liderul de grup) — fără sub-grupuri pe domeniu, pentru că platforma nu știe cine
    lucrează pe care domeniu (toată echipa e baza lui);
  - **taskuri**: „Task nou” pe membrii echipei din „Rolul meu” → `POST /api/tasks` (`services/tasks.create`, cu
    `tasks.assign` extins).
  Apar în matricea șefului, în „Cine e în fiecare echipă”, pe profil și în tool-ul AI `echipa_nontehnic`.
- **Aplică în grupuri**: pentru fiecare echipă, grupul CrocoAI cu `department = 'non-tehnic'` (prin
  `services/groups.js`: `create` + `setMembers`, aceleași verificări `groups.manage`). Grupul e găsit după
  `nontech_teams.group_id`, apoi după nume (eticheta echipei) în Non-Tehnic, altfel creat. Membrii = cei care au ales
  echipa (încă eligibili), coordonatorul și responsabilii de domeniu = lideri ★. Idempotent: a doua rulare dă același rezultat. Grupul **oglindește
  alegerile** — membrii adăugați manual în el sunt scoși la următoarea aplicare. Totul într-o tranzacție.
- **Notificare**: „Alege-ți rolul în Non-Tehnic” către membrii eligibili fără alegere — notificare în platformă +
  push (`delivery.deliver` fără `whatsappText`, deci **niciodată WhatsApp individual**). Opțional, un anunț pentru
  Departamentul Non-Tehnic (`announcements.publish`, fără grupul WhatsApp). Refuzat cât runda e închisă.
- **Acasă**: card „Alege-ți rolul în Non-Tehnic” pentru eligibilii fără alegere, cât runda e deschisă.
- **Profil**: „Non-Tehnic: <echipa> · <rol principal> (+ secundar) · ★ coordonator”.

## 6. API (`src/routes/nontech-roles.js`)

```
GET    /api/nontech-roles                 catalog + runda + alegerea mea + componența echipelor
PUT    /api/nontech-roles/me              { team, primary_role, secondary_role? }
GET    /api/nontech-roles/member/:id      rolul unui membru (null dacă n-a ales)
GET    /api/nontech-roles/roster?team=    componența (o echipă după cheie / nume, sau toate)
GET    /api/nontech-roles/board           matricea șefului
PUT    /api/nontech-roles/member/:id      { team, primary_role, secondary_role? } — atribuire / corectare
DELETE /api/nontech-roles/member/:id      șterge alegerea
POST   /api/nontech-roles/lock            { locked: true|false }
PUT    /api/nontech-roles/coordinator     { team, member_id|null }
PUT    /api/nontech-roles/area-lead       { area, member_id|null }
POST   /api/nontech-roles/apply-groups
POST   /api/nontech-roles/notify          { announce?: true } → { notified, announcement_id }
```

## 7. Agent AI (`src/ai/tools-nontech-roles.js`, read-only)

- `rolul_meu_nontehnic` — „ce rol am?”: echipa, rolurile, livrabil, premii, coordonatorul (= `GET /member/:id`).
- `echipa_nontehnic` `{ echipa? }` — „cine e în echipa Media?” (= `GET /roster?team=`).
Rânduri în `test/_ai-parity.js`. Nu sunt în `GROUP_PUBLIC_TOOLS` (pe grupul WhatsApp → „Scrie-mi în privat”).

## 8. Teste

`test/nontech-roles.test.js` (catalog, alegere + validare, blocare, atribuire de șef, coordonator, aplicare în
grupuri idempotentă, notificare fără WhatsApp, card Acasă, profil), rânduri în `policy-matrix.test.js`, paritate AI,
tab-urile în `meniu-v2.test.js` / `ux-fixes.test.js`.

## 9. Livrare

Migrația `039` (doar tabele noi, backup automat pre-migrare). Rollback: `git revert` + deploy; tabelele rămân,
inofensive. Grupurile create de „Aplică în grupuri” se șterg din Echipă → Grupuri dacă e nevoie.
