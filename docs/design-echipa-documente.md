# Echipă + Documente — o pagină fiecare (2026-12-20)

Sursă de adevăr pentru redesign-ul paginilor Echipă și Documente (fără tab-uri).

## Echipă (`/echipa`, `public/js/pages/echipa.js`)
- O pagină: banda Cereri (doar cele în așteptare), unelte (Grupuri, Roluri Non-Tehnic / Rolul meu, Comportamente, + Membru nou, Mai multe),
  filtre (căutare fără diacritice, departament, echipă Non-Tehnic, rol, status, documente, sortare), listă.
- Implicit nu se arată `iesit` (opțiunea „Toți, inclusiv ieșiții”). Filtrele/sortările apar doar dacă spectatorul primește datele.
- „Vezi” deschide un popup (`/membri/:id?sectiune=profil|rol|grupuri|documente|comportamente|actiuni`): `renderMemberCard` din `membri-profil.js`.
  Același cod randează `/cont` (pagină, h1).
- Documente în popup: `GET /api/documents/member/:id` și `GET /api/documents/summary` (aceeași verificare `documents.review` ca matricea).
  Fișa medicală: același endpoint de fișier, cu jurnal `fisa_medicala.open`.
- Router: `cleanup.onLocation(pathname, search, hash)` — dacă întoarce `true`, nu se remontează. Back închide popup-ul (`history.state.ep`).
- Comportamente multiple: `?selectie=comportamente` (mod selecție, bară lipicioasă).

## Documente (`/documente`, `/documente/regulament`, `/documente/manual-ftc`)
Documentele mele, Resurse (căutare + categorie), două carduri care duc la paginile de citit (cu căutare și „← Documente”).

## Hartă URL vechi -> nou (`public/js/legacy-urls.js`)
| Vechi | Nou |
|---|---|
| `/membri/:id`, `?tab=info|parinti|prezenta|taskuri` | popup, `?sectiune=profil` |
| `?tab=integrare` / `documente` / `comportamente|avertismente` | `?sectiune=rol` / `documente` / `comportamente` |
| `/echipa?tab=membri` | `/echipa` |
| `/echipa?tab=grupuri|roluri|rolul-meu` | `?panou=grupuri` / `?panou=roluri` |
| `/echipa?tab=comportamente` | `?selectie=comportamente` |
| `/echipa?tab=cereri` | `/echipa#cereri` |
| `/documente?tab=matrice` | `/echipa?documente=de_verificat` |
| `/documente?tab=regulament`, `/regulament` | `/documente/regulament` (query + `#art-N` păstrate) |
| `/documente?tab=resurse`, `/documente?tab=poze` | `/documente#resurse`, `/outreach?tab=poze` |
