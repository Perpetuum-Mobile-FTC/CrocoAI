import { api } from "../api.js";
import { esc, loadingHtml, errorHtml, emptyHtml, toast, confirmDialog, linkifyArticles } from "../ui.js";
import { icon } from "../icons.js";
import { DOC_STATUS_LABELS } from "./membri-labels.js";
import { mountResurse } from "./resurse.js";
import { documenteTarget } from "../legacy-urls.js";

const STATUS_LABEL = DOC_STATUS_LABELS;
const STATUS_CLASS = { lipsa: "badge-warn", incarcat: "", aprobat: "badge-ok", respins: "badge-danger" };

// Documente: one page, no tabs - my documents (cards), the shared Resurse library, and two cards that open the reading pages
// (Regulament intern, Manualul FTC). The members' document review moved to Echipă (the Documente section of a member's card).
export async function mountDocumente(container) {
  container.innerHTML = `
    <div class="container doc-page">
      <h1>Documente</h1>
      <section id="documentele-mele" aria-labelledby="dm-h"><h2 id="dm-h" class="doc-h">Documentele mele</h2><div id="doc-mine">${loadingHtml()}</div></section>
    </div>
    <section id="resurse" class="doc-resurse" aria-label="Resurse"><div id="doc-resurse"></div></section>
    <div class="container doc-page">
      <section id="citeste" aria-labelledby="rd-h"><h2 id="rd-h" class="doc-h">Regulamente și manuale</h2>
        <div class="doc-read-grid">
          <a class="card doc-read-card" href="/documente/regulament" data-link>
            <span class="doc-read-icon" aria-hidden="true">${icon("notebook")}</span>
            <div class="doc-read-text"><h3>Regulament intern</h3><p class="muted">Regulamentul echipei, articol cu articol. Cauți un cuvânt sau deschizi direct un articol.</p></div>
          </a>
          <a class="card doc-read-card" href="/documente/manual-ftc" data-link>
            <span class="doc-read-icon" aria-hidden="true">${icon("clipboard")}</span>
            <div class="doc-read-text"><h3>Manualul FTC</h3><p class="muted">Competition Manual (în engleză) și Regulamentul NpE. Cauți o regulă sau un termen.</p></div>
          </a>
        </div>
      </section>
    </div>`;
  const mine = loadMine(container.querySelector("#doc-mine"));
  const res = mountResurse(container.querySelector("#doc-resurse"));
  const scrollTo = (id) => { const el = id && container.querySelector(`#${id}`); if (el) el.scrollIntoView({ block: "start" }); };
  await Promise.allSettled([mine, res]);
  scrollTo(documenteTarget(location.search, location.hash).scroll);
  // The address changes inside the page (#resurse): scroll, do not remount. Old ?tab= forms go through the router.
  const cleanup = () => {};
  cleanup.onLocation = (path, search, hash) => {
    if (path !== "/documente") return false;
    const t = documenteTarget(search, hash);
    if (t.redirect) return false;
    scrollTo(t.scroll);
    return true;
  };
  return cleanup;
}

async function loadMine(pane) {
  pane.innerHTML = loadingHtml();
  try {
    const docs = await api.get("/api/documents/me");
    if (!docs.length) { pane.innerHTML = emptyHtml("Niciun document necesar pentru tine."); return; }
    pane.innerHTML = `<div class="doc-grid">${docs.map(docCard).join("")}</div>`;
    wireUploads(pane);
    wireConsentWithdraw(pane);
  } catch (e) {
    pane.innerHTML = errorHtml(e);
    pane.querySelector("[data-retry]")?.addEventListener("click", () => loadMine(pane));
  }
}

// Art. 59.3: the member withdraws their own photo/video consent, effective from now on - every
// photo tagging them becomes non-publishable on the next read, nothing retroactive.
function wireConsentWithdraw(pane) {
  pane.querySelectorAll("[data-withdraw-photo-consent]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await confirmDialog("Retragi acordul de consimțământ foto/video (Art. 59.3)? De acum nu se vor mai publica poze noi cu tine.", { danger: true });
      if (!ok) return;
      try {
        await api.post("/api/photos/consent/withdraw");
        toast("Acord foto retras.", "success");
      } catch (e) { toast(e.message, "error"); }
    });
  });
}

function docCard(d) {
  const status = d.document ? d.document.status : "lipsa";
  return `
    <div class="card doc-card" data-key="${d.key}">
      <div class="card-header">
        <h3>${esc(d.title)}</h3>
        <span class="badge ${STATUS_CLASS[status]}">${STATUS_LABEL[status]}</span>
      </div>
      <p class="muted small">${esc(d.who_signs || "")} ${d.article ? `· ${linkifyArticles(d.article)}` : ""}</p>
      ${d.document && d.document.status === "respins" && d.document.review_note ? `<p class="doc-review-note">Motiv respingere: ${esc(d.document.review_note)}</p>` : ""}
      ${d.document && !d.document.file_path && d.document.review_note ? `<p class="muted small">${esc(d.document.review_note)}</p>` : ""}
      <div class="doc-card-actions">
        ${d.source ? `<a class="btn btn-ghost btn-small" href="/api/documents/template/${d.key}" target="_blank">Descarcă șablonul</a>` : ""}
        <label class="btn btn-small file-upload-btn">
          ${status === "lipsa" ? "Încarcă" : "Re-încarcă"}
          <input type="file" accept=".pdf,.jpg,.jpeg,.png,.heic" data-upload-input class="sr-only">
        </label>
        ${d.key === "anexa13_foto_video" && status === "aprobat" ? `<button class="btn btn-ghost btn-small" data-withdraw-photo-consent>Retrag acordul foto</button>` : ""}
      </div>
      <div class="upload-progress hidden" data-progress></div>
    </div>`;
}

function wireUploads(pane) {
  pane.querySelectorAll("[data-upload-input]").forEach((input) => {
    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;
      if (file.size > 15 * 1024 * 1024) { toast("Fișierul depășește 15 MB.", "error"); input.value = ""; return; }
      const card = input.closest(".doc-card");
      const key = card.dataset.key;
      const progress = card.querySelector("[data-progress]");
      progress.classList.remove("hidden");
      progress.textContent = "Se încarcă…";
      const fd = new FormData();
      fd.append("file", file);
      try {
        await api.upload(`/api/documents/${key}/upload`, fd);
        toast("Document încărcat", "success");
        loadMine(pane);
      } catch (e) {
        progress.classList.add("hidden");
        toast(e.message, "error");
      } finally { input.value = ""; }
    });
  });
}
