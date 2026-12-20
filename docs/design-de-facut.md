# De făcut — Teme + Taskuri într-o pagină (2026-12-20)

Sursă de adevăr pentru pagina `/teme` (meniu: „De făcut”), model: Echipă (`design-echipa-documente.md`). Aprobat de Team Leader.

## Pagina (`public/js/pages/de-facut.js`)
- Fără tab-uri: o listă cu teme, taskuri, remindere, remindere de grup (un rând pe lot, cu progres) și punctele de to-do din temele de grup
  (`GET /api/assignments/my-todos`). Fiecare rând: etichetă de tip, termen sau reminder, status, ce mai ai de făcut (de predat / de refăcut / N puncte).
- Implicit „Ale mele”, cel mai apropiat termen întâi (depășitele primele, fără termen la urmă); cele gata stau într-un pliu „Terminate (n)”.
- Bară ca la Echipă: căutare fără diacritice (titlu, tip, persoană), „Filtre” (pe telefon): Arată (Ale mele / Toate / Date de mine, doar cele care au conținut),
  Tip, Status (De făcut, Terminate, Arhivă, De verificat, Toate), Sortare. Modelul pur: `public/js/de-facut-model.js` (teste: `test/de-facut.test.js`).
- Bifa de pe rând = un tap (task: `PATCH /api/tasks/:id`; punct de temă: `PATCH /api/submissions/:id/todos/:id`).
- „+ Nou”: Task, Reminder (cu „Pentru” departament/echipă unde permite serverul), Temă (dacă `GET /api/assignments/targets` nu e gol).
- Drepturile vin din server: `can_edit`/`can_delete` pe rând, `GET /api/reminders/audiences` (policy `reminders.create_group`), `can_manage` la teme.

## Popup-uri (adresă proprie; Back le închide: `cleanup.onLocation`, `history.state.df`)
| Adresă | Conținut |
|---|---|
| `/teme/:id` | detaliul temei (același `mountTema` din `teme.js`: predare, fișiere, verificare, editare) — în popup, nu pagină |
| `/teme?task=ID` | task/reminder: vezi, bifează, editează, șterge |
| `/teme?grup=ID` | reminder de grup: cine l-a bifat, „Șterge pentru toți” |

## Adrese vechi (`legacy-urls.js` → `deFacutState`)
`/teme?tab=taskuri|teme`, `/taskuri`, `/remindere` → filtrul „Tip”; `/teme?filtru=de-verificat` → statusul „De verificat”; `/teme/:id`, linkurile din notificări
rămân valabile. Serverul redirecționează în continuare `/taskuri` și `/remindere` către `/teme?tab=taskuri`.
