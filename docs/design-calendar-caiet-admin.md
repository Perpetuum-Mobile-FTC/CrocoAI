# Calendar, Caiet, Admin — trei pagini mai simple (2026-12-20)

Model: pagina Echipă (`docs/design-echipa-documente.md`). Fără dependențe noi, fără build; permisiunile rămân în `policy.js`.

## Calendar (`/calendar`, `public/js/pages/calendar.js`, `public/js/calendar-model.js`)
- Implicit pe telefon: **Listă** „Următoarele 30 de zile”, grupată pe zile (Azi / Mâine / ziua săptămânii + data). Pe ecran lat implicit **Lună**.
  Alegerea (Listă / Lună) se ține pe dispozitiv (`localStorage` `crocoai.calendar.view`).
- Sursa: `GET /api/calendar/agenda?from=&to=` (implicit azi + 29 de zile, maxim 62 de zile) = `services/agenda.js`, care doar apelează serviciile
  existente cu `actor`: `events.list` (evenimente + ședințe, ca până acum), taskurile ȘI temele deschise ale utilizatorului cu termen
  (aceleași ca pe Acasă: `tasks.list({mine})`, `home.myOpenAssignments`), termenele echipei (`deadlines.list`, doar cele cu dată).
  Nimeni nu vede mai mult decât pe paginile de unde vine elementul. Test: `test/calendar-agenda.test.js`.
- Zi de competiție = eveniment cu tipul existent `competitie` (nivelul `competition_level`: regional / național / internațional).
  Nu există un tip separat „etapă de ligă”; cele de ligă sunt tot `competitie`. Nicio dată scrisă în cod.
- O zi (titlu de zi în listă, celulă în lună) sau un eveniment din listă se deschide într-un pop-up (editare/ștergere ca înainte,
  după aceleași drepturi). Taskurile și temele duc la pagina lor; termenele echipei se văd doar ca rând.
- Nu se arată elemente întârziate (task/temă cu termen trecut): rămân pe Acasă și în Teme.

## Caiet (`/portofoliu?tab=caiet`, `public/js/pages/caiet.js`, `public/js/caiet-model.js`)
- Rămâne vizibilă doar căutarea. Subsistem, Premiu, Tip, Autor, De la, Până la stau sub butonul **Filtre (n)** (n = câte sunt active, fără căutare);
  „Șterge filtrele” apare lângă buton cât timp e vreun filtru activ și în starea „nicio intrare”.
- O intrare se deschide într-un pop-up cu adresa proprie `/caiet/:id` (aceeași schemă ca Echipă: `onLocation` în cleanup-ul paginii, fără remontare).
  Din listă, Back / X / Escape închid pop-up-ul și revin la listă; un link lipit (`/caiet/:id`) deschide pop-up-ul peste listă, iar închiderea
  duce la `/portofoliu?tab=caiet`. Editarea, ștergerea și fișierele merg ca înainte; lista din spate se reîncarcă. Pagina separată de intrare a dispărut
  (ruta `/caiet/:id` montează secțiunea Caiet & Portofoliu).

## Admin (`/admin`, `public/js/pages/admin.js`, `public/js/admin-model.js`; app.js montează doar `mountAdmin`)
- Sus, **De aprobat** (cu totalul în dreptul titlului). Grupuri: Cereri de rol (Confirmă / Respinge aici, `GET/POST /api/admin/role-requests`),
  Propuneri din grupurile WhatsApp (Adaugă / Renunță aici, `/api/admin/wa-scan/items/:id/...`, cu data/ora cerute când lipsesc),
  apoi, ca rând cu număr și „Deschide”, celelalte decizii pe care serverul spune că persoana le poate lua: cereri de înscriere, cereri de motivare,
  predări de verificat (`GET /api/home/review` = `home.review(actor)`, aceleași elemente ca „De verificat” de pe Acasă; nimic nou în policy).
  Fără nimic în așteptare: o singură linie „Nimic de aprobat acum.”.
- Fără dubluri: cererile de rol nu mai au card propriu mai jos; „Din grupuri, peste noapte” arată doar ce e deja decis/adăugat (propunerile
  care așteaptă decizia sunt sus). După o decizie se reîncarcă și „De aprobat”, și tab-ul.
- Mai jos, grupat: **Termene echipă** (`deadlines.manage`, ca înainte), **Membri** (trimite la Echipă), **WhatsApp, AI și jurnale** (tab-urile
  Grupuri WhatsApp, Din grupuri peste noapte, Utilizare AI, Manual FTC, Jurnal acces date). Un șef de departament (doar `deadlines.manage`) vede
  De aprobat (ce i se cuvine) + Termene.
- Linkuri vechi: `?tab=cereri-rol` / `?tab=termene` (alias în `sections.js` -> pagina Admin, De aprobat e sus), `?tab=statistici`, `?vedere=noapte`
  (deschide tab-ul de noapte) merg ca înainte; `/statistici` la fel.
