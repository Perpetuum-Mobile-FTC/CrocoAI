# Portofoliu + pregătire interviu (design, 2026-12-19)

Secțiune nouă „Portofoliu” (cheie `portofoliu`, `/portofoliu`) cu trei tab-uri: **Planificare**, **Versiuni**,
**Interviu**. Sursa de adevăr pentru reguli: Competition Manual 2026-27, secțiunea 6 (A201–A215, 6.3), vendorizat în
`app/knowledge/ftc/competition-manual.md`. Nu construim caietul de inginerie, jurnalul de outreach sau „ciornă de
pagină din caiet” (alt agent, integrare ulterioară).

Regula de aur rămâne: rutele `/api/portfolio/*` și tool-urile AI apelează aceleași servicii cu `actor`; permisiunile
doar în `policy.js`, pragurile A201 doar în `rules.js`, scopul/limitele AI doar în `ai-policy.js`.

## 1. Model de date (migrația `041_portfolio.js`)

| Tabel | Ce ține |
|---|---|
| `portfolio_pages` | `position` (0 = copertă, 1..15 = pagini de conținut, numărul paginii = poziția), `is_cover`, `title` (o afirmație, nu un subiect), `summary`, `awards` (JSON, chei din `domain/portfolio.js`), `status` (`neinceput`/`ciorna`/`review`/`gata`), `due_date` (AAAA-LL-ZZ), `notes`, `due_reminded` (data pentru care s-a trimis reminderul) |
| `portfolio_page_owners` | (page_id, member_id) — responsabilii paginii |
| `portfolio_versions` | PDF-uri încărcate: `label` (v1, v2, final…), fișier în `data/portfolio/` (env `PORTFOLIO_DIR`), `check_status` (`pass`/`warn`/`fail`/`error`), `check_result` (JSON), `checked_at` |
| `interview_rehearsals` | repetiție: `date`, `duration_min`, `notes` (feedback) |
| `interview_rehearsal_participants` | (rehearsal_id, member_id) |
| `interview_rehearsal_answers` | (rehearsal_id, question_id, question_text, member_id) — cine a răspuns la ce |
| `interview_mock_sessions` | simularea AI per (member, chat_id): `award`, `plan` (JSON, ordinea întrebărilor), `current_question`, `last_activity_at`, `ended_at` |

Migrația pune harta agreată (copertă + 15 pagini, cu premii) ca date inițiale, editabile. Harta e scrisă în fișierul
migrației (istoric înghețat), nu citită din cod care se poate schimba.

## 2. Premii și acoperire (`src/domain/portfolio.js`)

Premii (6.3): Inspire, Think, Connect, Reach, Sustain, Innovate, Control, Design. Categorii (6.1, Tabelul 6-2):
**Machine** (Innovate, Control, Design), **Team** (Connect, Reach, Sustain), **Think**. Fiecare premiu are criteriile
„Required/Encouraged” rezumate (pentru UI și pentru judecătorul AI).

`coverage(pages)` (funcție pură) → pentru fiecare premiu: pagini etichetate / pagini `gata`; pentru fiecare categorie:
acoperită (≥ 1 pagină) și gata (≥ 1 pagină gata). **Inspire** cere un candidat puternic în toate trei categoriile
(6.3.1, Required 2) → avertisment pentru fiecare categorie fără pagini sau fără nicio pagină gata. Coperta nu intră
în acoperire (A201: jurații nu evaluează nimic de pe copertă).

## 3. Verificarea A201 a unei versiuni (`services/portfolio-check.js`)

La încărcare (și la „Reverifică”) rulăm poppler (deja în imaginea Docker): `pdfinfo -f 1 -l N` (pagini + dimensiuni),
`pdftotext -layout` (text pe pagină, despărțit la `\f`) și, opțional, `pdftotext -bbox` (înălțimea cuvintelor →
mărimea fontului). Analiza e o funcție pură `analyze({ fileSize, pages, members, teamNumber })`, testată fără poppler.

| Verificare | Regula | Rezultat |
|---|---|---|
| Număr de pagini | A201.A–B: 1 copertă + max 15 pagini | `fail` peste 16 (paginile în plus nu sunt citite) |
| Mărime fișier | A201.D: < 15 MB | `fail` ≥ 15.000.000 B (citirea strictă, MB zecimal); `warn` peste 14 MB |
| Format pagină | A201.C: A4 sau US Letter (orice orientare, ±3 pt) | `fail` cu paginile greșite |
| Linkuri | A201: jurații nu dau click | `warn` cu paginile |
| Nume complete ale membrilor | A201: doar prenume + inițiala numelui | `fail` (regula spune „must not be disclosed”) cu numele și paginile |
| Notă de credit AI | A201: folosirea AI se creditează (notă de subsol) | `warn` dacă nu găsim nicio mențiune |
| Numărul echipei | A201.A: pe copertă | `fail` dacă lipsește de pe copertă; `warn` cu paginile de conținut fără el |
| Font minim | A201: evitați sub 10 pt | `warn` cu paginile sub ~9,5 pt (estimare din înălțimea cuvintelor ÷ 0,9); `skip` dacă nu se poate extrage |

Numele: pentru fiecare membru (orice status) cu `first_name` + `last_name` (altfel `full_name`, dacă are ≥ 2 cuvinte),
căutăm „Prenume Nume” și „Nume Prenume” ca expresie întreagă, fără diacritice și fără majuscule, cu spațiile/rândurile
comprimate. Nu împărțim noi numele (lecția 2026-10-22).

Dacă poppler lipsește sau PDF-ul e corupt: `check_status = 'error'`, rămâne doar verificarea mărimii; versiunea se
păstrează. Încărcarea acceptă doar PDF (`%PDF`), max `PORTFOLIO_UPLOAD_MAX_BYTES` (40 MB), ca să putem raporta „prea
mare” în loc să refuzăm.

## 4. Interviu

**Banca de întrebări** (`src/domain/interview-questions.js`): *Judging Question Bank*, revizia 26-27.1 (FIRST, 1 oct.
2026), descărcată de la `https://ftc-resources.firstinspires.org/ftc/event/question-bank` (URL-ul din cerere,
`…/resource_library/ftc/interview-question-bank.pdf`, dă 404). Textul original (engleză) + traducere în română,
etichetat pe premiu, cu sursa și revizia afișate. La o revizie nouă se actualizează fișierul.

**Jurnalul repetițiilor**: dată, participanți, durată, întrebări + cine a răspuns, note/feedback. **Rotația
vorbitorilor**: pentru membrii activi cu obligație de prezență (`rules.hasAttendanceDuty`), câte răspunsuri au dat în
repetiții și când ultima dată; sugestia = cei cu cele mai puține răspunsuri (jurații vor ca toți să vorbească, A204).

**Simulare de interviu cu AI** — același pipeline (`services/conversation.js` → `agent.runAgent`), deci aceleași limite
din `ai-policy.js`, pe web și WhatsApp (doar în privat):
- `interviu` / `interviu <premiu>` (comandă deterministă, cost 0) pornește sesiunea și pune prima întrebare din bancă.
  Același lucru: tool-ul `porneste_interviu_simulat` (cerere liberă: „vreau să exersez interviul pentru Control”) și
  butonul din tab-ul Interviu (`POST /api/portfolio/interview/mock` → trimite „interviu <premiu>” prin chat-ul web).
- Cât timp sesiunea e activă, fiecare mesaj e un răspuns: `runAgent` adaugă la tura curentă nota
  `ai-policy.buildInterviewNote` (rol de jurat FTC, criteriile premiului, întrebarea curentă, întrebarea următoare
  aleasă de server). Modelul dă feedback scurt (un punct tare, unul de îmbunătățit, cere cifre) și pune întrebarea
  următoare. Serverul avansează sesiunea doar după un răspuns reușit, fără tag de refuz.
- `sari` / `altă întrebare` (determinist) schimbă întrebarea; `stop interviu` / `gata` încheie. După
  `MOCK_INTERVIEW_MAX_QUESTIONS` (implicit 6) ultima tură cere un rezumat; sesiunea expiră după 30 min de inactivitate.
- Starea simulării nu e o „scriere” în sensul lanțului de rezervă (`WRITE_TOOLS`): repetarea ei pe alt furnizor doar
  repornește exercițiul.

## 5. Termene

- La 09:00 (Europe/Bucharest), în ziua `due_date`, responsabilii unei pagini care nu e `gata` primesc un reminder
  (`delivery.deliver`, ca „Task scadent azi”), o singură dată per dată (`due_reminded`). Rulat din `reminder-scheduler`.
- Acasă: cardul „Paginile mele din portofoliu” (paginile proprii care nu sunt gata, după termen).
- Termenul de predare al portofoliului pentru competiție rămâne în Admin → Termene (servicii existente).

## 6. Permisiuni (`policy.js`)

„Non-tehnic” = membru activ cu `department = 'non-tehnic'` (nu `ambele`, care e implicit pentru toată lumea).

| Acțiune | Cine |
|---|---|
| `portfolio.view` | orice cont `activ` (vede plan, versiuni, rezultate, bancă, repetiții) |
| `portfolio.manage` | MANAGERS activi + membri activi din non-tehnic: pagini noi/șterse, ordine, responsabili, ștergere versiuni |
| `portfolio.edit_page` (target: pagina cu `owner_ids`) | `portfolio.manage` + responsabilii activi ai paginii (titlu, rezumat, premii, status, termen, note) |
| `portfolio.upload_version` (target: `{ is_page_owner }`) | `portfolio.manage` + responsabilii activi ai oricărei pagini (încărcare, reverificare) |
| `portfolio.rehearsals_manage` | MANAGERS activi + membri activi din non-tehnic: jurnal repetiții |
| `interview.mock` | orice cont `activ` (limitele AI se aplică oricum) |

## 7. API (`/api/portfolio`)

`GET /` (pagini + acoperire + `can_manage`), `POST /pages`, `PUT /pages/:id`, `DELETE /pages/:id`,
`PUT /pages/order` `{ ids }`, `GET /versions`, `POST /versions` (multipart `file`, `label`), `GET /versions/:id`,
`GET /versions/:id/file`, `POST /versions/:id/recheck`, `DELETE /versions/:id`, `GET /interview/questions?award`,
`GET /interview/rehearsals`, `POST /interview/rehearsals`, `PUT/DELETE /interview/rehearsals/:id`,
`GET /interview/speakers`, `POST /interview/mock` `{ award }`.

Tool-uri AI (`ai/tools-portfolio.js`, rânduri în `test/_ai-parity.js`): `portofoliu_plan` (GET /),
`intrebari_interviu` (GET /interview/questions), `porneste_interviu_simulat` (POST /interview/mock).

## 8. Operare

`data/portfolio/` intră în `backup-db.sh` (`DATA_DIRS`). Nicio dependență nouă (poppler există deja în imagine).
