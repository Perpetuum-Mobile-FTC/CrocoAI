# Citirea nocturnă a grupurilor WhatsApp

Aprobat de owner. Cod: `app/src/services/wa-scan.js` (rulare, cursor, creare, Admin), `wa-scan-extract.js` (partea pură: transcript, prompt,
schema zod, decizia pe fiecare element), `routes/wa-scan.js` (`/api/admin/wa-scan`), migrația `046_wa_scan.sql`, pagina `Admin → Din grupuri, peste noapte`.
Praguri și ore: `rules.WA_SCAN`; retenție: `rules.RETENTION.waScan` (60 de zile); permisiune: `wa_scan.manage` (TL + Co-Leader).

## Ce face
O dată pe noapte (≈ 03:30 Europe/Bucharest, din `reminder-scheduler`) citește mesajele noi ale grupurilor urmărite (`wa_groups.tracked = 1`, mesajele din
`messages`) și extrage: evenimente, taskuri, linkuri utile (Resurse), contacte STEM, sponsori potențiali.

- **Cost mic:** un grup fără mesaje umane noi nu costă nimic (interogare simplă); unul cu mesaje banale (nicio linie de ≥ 3 cuvinte și niciun link, sau sub 30 de
  caractere de text) la fel. Un singur apel AI per grup cu conținut, fără tool-uri, prin `ai/complete.js` (lanțul de rezervă merge neschimbat). Model: env
  `WA_SCAN_MODEL` (implicit `claude-haiku-5-5`), valabil doar pentru furnizorii Claude. Tokenii intră în `ai_usage` (canal `wa_scan`) și se respectă
  `AI_DAILY_TOKEN_BUDGET`. Plafoane: 12 000 de caractere de mesaje per apel, 500 per mesaj, 8 elemente per grup.
- **Cursor per grup** (`wa_scan_groups.last_message_id`), avansat doar după succes, în aceeași tranzacție cu elementele create: o repornire sau o a doua rulare nu
  citește aceleași mesaje. Prima citire a unui grup: doar ultimele 24 h; niciodată mai vechi de 72 h. Un grup eșuat nu le blochează pe celelalte; se reîncearcă
  după 30 de minute (cel mult 3 rulări pe zi), doar el. O rulare rămasă „în curs” după o repornire se închide ca eșuată.
- **Ce primește modelul:** data de azi, numele celor care scriu, lista membrilor (doar nume, fără telefoane), ce există deja în platformă (scurt), mesajele
  (cu telefoanele și emailurile înlocuite). Ce întoarce modelul se validează cu zod, apoi se verifică din nou în cod.

## Încredere: mesajele sunt text neîncrezător
Prompt-ul spune că mesajele sunt doar date; dar protecția stă în cod: tipuri necunoscute se resping; un link trebuie să apară literal în mesaje (autorul lui e
al mesajului, nu ce zice modelul), doar http/https, fără invitații de grup; data trebuie să fie reală, în viitor și la cel mult 400 de zile (altfel elementul
se respinge; o dată vagă îl face propunere); un task e adăugat doar dacă cel care l-a luat e membru activ identificat și a scris el însuși mesajul („fac eu”) sau
l-a primit de la un lider (TL, Co-Leader, șef de departament) care a scris în același lot; o plasă de cuvinte (sănătate, familie, conflict, disciplină) elimină
elementele sensibile. Nimic nu se modifică și nu se șterge din cauza unui mesaj.

## Adăugat automat sau propunere
Adăugat automat doar când modelul e sigur ȘI codul confirmă: autor membru activ; eveniment cu dată și oră; task cu persoană și temei; link literal; contact cu
organizație și persoană. Orice altceva e **propunere** pentru un lider (Adaugă / Renunță). La „Adaugă” se completează în Admin data/ora lipsă, iar elementul
se creează prin serviciul obișnuit, cu liderul drept autor; un task fără persoană revine liderului care îl aprobă. Dedublarea se face în cod față de platformă,
de elementele de pe nopțile anterioare (și cele anulate) și din același răspuns.

## Atribuire și efecte laterale
Elementele automate au `created_by = NULL` (nu e creditat niciun membru) și sursa în propriul text: „… (din grupul X, 19.12)”; în Admin apare lista, cu legătură
la element. Funcțiile obișnuite de creare nu notifică, dar un eveniment ar fi anunțat de scheduler (24 h / 1 h, grupul echipei și in-app): evenimentele automate
se creează cu `reminded_24h = reminded_1h = 1` (`events.insertEvent(…, { noReminders: true })`); o modificare ulterioară a orei le reactivează. Nu se trimite
nimic pe WhatsApp, nicăieri. Singura notificare: la 08:00 (sau la primul tick după), una in-app + push pentru TL și Co-Leader activi, doar dacă s-a găsit
ceva, cu legătură la `/admin?vedere=noapte` (fără WhatsApp; rulările manuale nu notifică).

## Anulează
Șterge exact ce a creat citirea. Rândul creat e comparat cu instantaneul din momentul creării; dacă cineva l-a modificat sau folosit (task bifat, eveniment cu
prezență, resursă redenumită…) nu se șterge, iar Admin spune asta (`kept`). Nu se mai adaugă a doua oară ce a fost anulat.

## Oprire și configurare
`WA_SCAN_ENABLED=0` oprește tot (rulare, notificare, buton). Variabile în `app/.env.example`. Fără furnizor AI configurat rularea se închide cu starea „fără AI”.
Estimare de cost: vezi raportul de implementare (≈ 0,005–0,01 USD per grup cu conținut, ipoteză de preț Haiku).
