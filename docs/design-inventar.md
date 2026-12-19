# Inventar — stoc, necesar robot, de cumpărat, adăugare din poză (2026-12-19)

Branch `feat/inventar`, migrația **038**. Scop: echipa n-a început robotul v6.1 și trebuie să comande piese acum.
Inventarul pieselor devine digital, robotul are lista lui de piese (BOM), iar lista „De cumpărat” se calculează
singură și apare pe Acasă. Piesele se pot adăuga și dintr-o poză (AI), dar nimic nu intră în stoc fără confirmare.

## 1. Model de date (`038_inventory.js`)

| Tabel | Ce ține |
|-------|---------|
| `inventory_items` | catalogul: `key` (cheie stabilă de seed, ex. partea CAD `gb-hyper-hub`), `sku`, `name`, `vendor`, `category`, `source` (`cumparat` / `cnc` / `printat` / `din_stoc`), `material`, `pack_size`, `price` (**prețul unui pachet** = unitatea de cumpărare), `currency`, `url`, `notes`, poză opțională (`photo` BLOB JPEG ≤ 480 px, intră în backup-ul DB) |
| `inventory_stock` | intrări de stoc: `item_id`, `quantity` (**bucăți**, nu pachete), `location` (text liber: cutie/raft), `condition` (`ok` / `defect` / `neverificat`), `notes` |
| `inventory_log` | fiecare schimbare de cantitate: cine, când, `delta`, `quantity_after`, `reason`, `source` (`manual` / `primit` / `poza` / `seed`) — același tipar ca `audit_log`, fără date personale |
| `inventory_bom` | necesarul pe versiune de robot: `robot` (ex. `v6.1`), `item_id`, `quantity` (bucăți), `fab_status` (`de_fabricat` / `fabricat` / `montat`, doar la piese fabricate), `needs_check` + `check_note` („de verificat”) |
| `inventory_orders` | liniile din „De cumpărat” care au o stare salvată: linii manuale (consumabile) și linii calculate trecute în „comandat”. `status` = `de_comandat` → `comandat` → `primit`; `quantity` = pachete pentru o piesă din catalog, altfel cantitate liberă + `unit` |
| `inventory_drafts` | ciornele din poză: liniile propuse de AI (`lines_json`), `status` (`ciorna` / `confirmata` / `anulata`), canal, locație. Poza **nu** se păstrează |

Constantele (categorii, stări, tranziții, versiunea implicită `v6.1`) și calculul listei de cumpărături sunt în
`src/domain/inventory.js` (pur, testat separat) — ca `domain/behaviors.js`; nu e regulă din Regulament, deci nu stă în `rules.js`.

## 2. De cumpărat — calcul

Pentru fiecare linie BOM a robotului cu piesă `source = cumparat`:

```
utilizabil   = Σ stoc cu condition ∈ {ok, neverificat}         (defect nu contează)
pe_drum      = Σ comenzi ne-primite pentru piesă × pack_size   (de_comandat manual + comandat)
lipsă        = max(0, necesar − utilizabil − pe_drum)
pachete      = ceil(lipsă / pack_size);   cost = pachete × price
```

- Linia calculată nu e salvată: se recalculează la fiecare cerere. „Comandat” pe ea creează un rând în
  `inventory_orders` (status `comandat`, cantitatea în pachete, prețul copiat). „Primit” adaugă în stoc
  `pachete × pack_size` bucăți (stare `ok`, locația cerută la primire), cu rând în `inventory_log`.
- O linie BOM cu `needs_check = 1` care ar intra în listă merge separat în **„De verificat”** și nu intră în totaluri
  (Control Hub + Expansion Hub: nu apar pe factura PLEX — nu le adăugăm și nu le omitem în tăcere).
- Liniile manuale (consumabile) au cantitate/preț opționale; cele fără preț sunt numărate („N fără preț”).
- Totaluri pe monedă doar pentru ce e `de_comandat` (calculat + manual); separat totalul „comandat”.
- Piesele fabricate (CNC, printate, „din stoc” = ax tăiat dintr-o bară din inventar) nu se cumpără: au doar stare.

**Presupunere:** stocul `neverificat` contează ca utilizabil (altfel tot ce e pe factura PLEX ar apărea de cumpărat).
UI-ul îl marchează vizibil, ca echipa să-l verifice când face inventarul fizic.

## 3. Permisiuni (`policy.js`)

| Acțiune | Cine |
|---------|------|
| `inventory.view` | orice cont `activ` (stoc, necesar, de cumpărat, cardul de pe Acasă) |
| `inventory.edit` | conducerea activă (MANAGERS) + membrii/voluntarii activi din departamentul `tehnic` sau `ambele`: catalog, stoc, BOM, stare fabricare |
| `inventory.order` | același grup, acțiune separată ca să poată fi restrânsă ulterior: liniile „De cumpărat” și stările lor |
| `inventory.draft` | `inventory.edit` + ciorna e a ta (sau ești MANAGER): ciorne din poză, confirmare/anulare |

Mentorii și alumni văd inventarul doar dacă sunt `activ`, dar nu editează (de confirmat de Luca). UI-ul primește
`inventory.view/edit/order` prin `GET /api/auth/me → permissions`.

## 4. API (`/api/inventory`, toate cu autentificare)

| Rută | Ce face |
|------|---------|
| `GET /?q=&category=` | catalog + stoc: `{ categories, sources, conditions, can_edit, can_order, items:[{…, stock:[…], usable, total}] }` |
| `POST /items`, `PUT /items/:id`, `DELETE /items/:id` | catalog (ștergere doar fără stoc/BOM/comenzi) |
| `POST /items/:id/photo`, `GET /items/:id/photo` | poza piesei (multipart `photo`) |
| `GET /items/:id/log` | istoricul cantităților |
| `POST /items/:id/stock` | intrare nouă de stoc `{quantity, location, condition, notes, reason}` |
| `PUT /stock/:id`, `DELETE /stock/:id` | modificare / ștergere intrare (`reason` intră în jurnal) |
| `GET /bom?robot=` | `{ robots, robot, bought:[…], fabricated:[…] }` |
| `POST /bom`, `PUT /bom/:id`, `DELETE /bom/:id` | linii BOM (cantitate, stare fabricare, de verificat) |
| `GET /shopping?robot=` | `{ robot, lines, to_verify, ordered, received, totals, ordered_totals, count, unpriced }` |
| `POST /orders`, `PUT /orders/:id`, `DELETE /orders/:id` | linie manuală / „comandat” pe o linie calculată / schimbare stare (`primit` adaugă în stoc) |
| `GET /drafts`, `POST /drafts` (multipart `photo`, `location`), `POST /drafts/:id/confirm`, `POST /drafts/:id/cancel` | adăugare din poză |

## 5. Adăugare din poză (AI)

- **Web:** tab „Adaugă din poză” → poza (max 15 MB; redimensionată cu `sharp` la ≤ 1568 px JPEG) → ciornă cu
  liniile propuse (piesă din catalog, cantitate estimată, încredere) → utilizatorul corectează piesa/cantitatea,
  bifează ce intră, alege starea → **Confirmă** scrie în stoc (sursa `poza` în jurnal).
- **WhatsApp (privat):** poză cu descrierea care începe cu `inventar` (restul = locația, ex. `inventar cutia 3`;
  numărul OWNER poate scrie `croco inventar`). `/wa/incoming` răspunde `want_media:true` doar dacă expeditorul are
  `inventory.edit`; gateway-ul trimite poza la `/wa/media` (fără `groupId`, contractul existent — verificat în
  `moldflix-repo/deploy/wa/index.js`). CrocoAI confirmă primirea, analizează, creează ciorna și o cerere în
  `wa_pending_actions` (`{type:"inventory_draft"}`); **DA** în 10 minute = confirmare (doar liniile potrivite cu
  catalogul), orice altceva = anulat, iar ciorna rămâne de revizuit în platformă. În grupuri nu se aplică.
- **Model:** doar Claude citește imagini — `complete.completeVision` încearcă numai furnizorii `engine=claude`
  (`providers.runWithFallback({ only })`). Dacă niciunul nu e disponibil: „Recunoașterea din poză merge doar cu
  Claude, care nu e disponibil acum…”, fără să cadă pe Qwen/Groq și fără să anunțe „AI indisponibil”.
- **Limite (`ai-policy.js`):** aceleași ca la chat — limita zilnică pe membru, burst/minut, bugetul zilnic de tokeni;
  apelul se înregistrează în `ai_usage`. Răspunsul modelului e JSON validat cu zod; potrivirea se face pe `id`, apoi pe
  SKU; id-uri inventate sunt ignorate.

## 6. Acasă

`home.summary` → `inventory`: `{ robot, count, totals, top:[5 cele mai scumpe], to_verify, unpriced }` pentru cine are
`inventory.view` (altfel `null`). Cardul: „De cumpărat: N poziții · ~X USD” + primele poziții, link `/inventar?tab=de-cumparat`.

## 7. AI (tool-uri doar de citire, `tools-inventory.js`)

`stoc_inventar` (căutare + categorie → `GET /api/inventory`), `de_cumparat` (robot → `GET /api/inventory/shopping`).
Fluxul din poză nu e tool: imaginea nu trece prin agent, ci prin `/wa/media` → `services/inventory-photo.js`.

## 8. Date inițiale (seed)

- `app/knowledge/inventar/seed-v6.1.json` — fișier comis, generat de `app/scripts/build-inventory-seed.js` din:
  - proiectul CAD `robot-ftc-2026-v5/project.json` (număr de plasări per `part` = necesar) + `parts/<part>/meta.json`
    (`kind` → `source`; „N Pack” → `pack_size`; prețul din meta = preț pe pachet; mecanum = set de 4 la 189.99;
    swingarm = pod individual 3110-0001-0001 la 99.99, pachetul 3203 aduce un Pinpoint inutil; `bila-polen` ignorată);
  - axele marcate „DIN INVENTAR / tăiat din 312 / 168” = `din_stoc` (fabricate), cu excepția 72 și 52 mm, care există
    ca atare în stoc;
  - stocul din factura PLEX-20260384 (13.02.2026), toate `neverificat`, cantități în bucăți (+ 3 Axon Mk1 confirmați
    de Luca, Sonic Hub-ul socotit ca Hyper Hub — DE VERIFICAT tiparul de 16 mm);
  - consumabilele ca linii manuale (UHMW-PE, filamente, Al 6061 5 mm pentru 19 plăci, șuruburi, bile de joc).
- Importul (`applySeed` din migrația `038_inventory.js`, doar module node) rulează o dată la migrare și oricând manual cu
  `node scripts/import-inventory-seed.js` (idempotent: catalog după `key`, BOM după `(robot, item)`, stocul inițial
  doar dacă piesa n-are deja o intrare `seed` în jurnal, liniile manuale după `seed_key`). Nu suprascrie ce a schimbat
  echipa în platformă la cantități de stoc.
- Verificare: pe o bază nouă, lista calculată = mecanum ×1 set, swingarm ×2, rulmenți ×12, Hyper Hub ×7, volante ×2,
  Floodgate ×1, ax REX 432 ×2, distanțiere 44 ×5 / 60 ×4 / 6 ×4, fulii GT2 20T ×3, MOD 0.8 40T ×1, curele rotunde ×2,
  curele GT2 312/174/144/140 — **731.06 USD** cu preț cunoscut; Control Hub + Expansion Hub la „De verificat”
  (`test/inventory.test.js`).

## 9. UI

Secțiunea **Inventar** (`/inventar`), tab-uri: Stoc · Necesar robot · De cumpărat · Adaugă din poză (ultimul doar cu
`inventory.edit`). Căutare + filtre pe categorie (chips), rânduri tip card (nu tabele late) pe telefon, butoane ≥ 44 px,
fără scripturi inline. Cardul de pe Acasă în `acasa.js`.

## Întrebări deschise pentru Luca

1. `inventory.edit` include departamentul `ambele` la membri/voluntari și exclude mentorii — e bine?
2. Stocul `neverificat` contează ca disponibil — sau vreți ca lista să-l ignore până la inventarul fizic?
3. Distanțierele de pe factură (3/20/32/40/42 mm) le-am luat în **bucăți** — dacă erau pachete, se corectează din platformă.
4. Control Hub / Expansion Hub: le aveți? (marcate „De verificat”).
