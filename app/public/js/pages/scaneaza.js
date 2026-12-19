// /scaneaza: scans the meeting attendance QR with the camera (jsQR, vendored in /vendor, loaded on demand because
// CSP is script-src 'self'). A valid code leads to /p/<token>, which marks the attendance (pages/scan.js).
// No static imports: parseScan stays testable in plain node.

const TEAM_ORIGIN = "https://crocoai.perpetuummobile.tech";
// Same token shape as services/meeting-attendance.js: <meeting id>.<16 chars base64url>
const TOKEN = "\\d+\\.[A-Za-z0-9_-]{16}";
const NOT_ATTENDANCE = "Codul nu este un cod de prezență CrocoAI.";

// QR text -> "/p/<token>" (same-origin path) or null.
export function parseScan(text, origin = globalThis.location && globalThis.location.origin) {
  const s = String(text || "").trim();
  const re = new RegExp(`^/p/(${TOKEN})$`);
  let m = re.exec(s);
  if (m) return `/p/${m[1]}`;
  let url;
  try { url = new URL(s); } catch { return null; }
  if (url.origin !== TEAM_ORIGIN && url.origin !== origin) return null;
  if (url.search || url.hash || url.username || url.password) return null;
  m = re.exec(url.pathname);
  return m ? `/p/${m[1]}` : null;
}

function loadJsQR() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/vendor/jsQR.js";
    s.onload = () => (window.jsQR ? resolve(window.jsQR) : reject(new Error("jsQR")));
    s.onerror = () => reject(new Error("jsQR"));
    document.head.appendChild(s);
  });
}

export function mountScaneaza(container) {
  container.innerHTML = `<div class="container"><h1 class="sr-only">Scanează prezența</h1><div class="card scan-result">
    <h2>Scanează prezența</h2>
    <p class="muted scan-hint">Îndreaptă camera spre codul QR afișat la ședință.</p>
    <video class="scan-video" playsinline muted autoplay></video>
    <p class="scan-msg" role="status" aria-live="polite"></p>
    <a href="/" data-link class="btn btn-ghost">Acasă</a>
  </div></div>`;
  const video = container.querySelector(".scan-video");
  const msg = container.querySelector(".scan-msg");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let stream = null;
  let raf = 0;
  let stopped = false;
  let lastWrong = "";

  function stop() {
    stopped = true;
    cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
  }
  function fail(text) {
    stop();
    video.hidden = true;
    container.querySelector(".scan-hint").hidden = true;
    msg.textContent = text;
  }

  function tick(jsQR) {
    if (stopped) return;
    if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
      if (code && code.data) {
        const path = parseScan(code.data);
        if (path) {
          stop();
          import("../router.js").then((r) => r.navigate(path));
          return;
        }
        if (code.data !== lastWrong) { lastWrong = code.data; msg.textContent = NOT_ATTENDANCE; }
      }
    }
    raf = requestAnimationFrame(() => tick(jsQR));
  }

  (async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return fail("Camera nu este disponibilă în acest browser.");
    }
    try {
      const jsQR = await loadJsQR();
      if (stopped) return;
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      video.srcObject = s;
      await video.play().catch(() => {});
      tick(jsQR);
    } catch (e) {
      fail(e && e.message === "jsQR" ? "Scannerul nu a putut fi încărcat. Reîncearcă." : "Nu am acces la cameră. Permite camera în setările browserului și reîncearcă.");
    }
  })();

  return stop;
}
