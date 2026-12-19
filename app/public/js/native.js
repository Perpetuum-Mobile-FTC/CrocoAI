// Native bridge for the CrocoAI mobile apps (docs/design-aplicatii-mobile.md). Active only inside the Capacitor
// shell (window.Capacitor, injected by the app); in a browser every export is a no-op. No imports on purpose:
// plugins are reached through window.Capacitor.Plugins, and fetch / storage / clock / navigation are injectable
// so test/native-bridge.test.js drives it with fakes.
//
// Plugins used (Tasks 10-12): PushNotifications (iOS), CrocoPush (Android ntfy listener), CrocoRecorder,
// BiometricAuthNative, AppShortcuts, Badge, App, Browser.

const ORIGIN = "https://crocoai.perpetuummobile.tech";
const DEVICE_KEY = "crocoai.deviceId";
const BIOMETRIC_KEY = "crocoai.biometric";
const PUSH_OFF_KEY = "crocoai.pushOff"; // the user turned "Notificări push" off on this phone
const BATTERY_KEY = "crocoai.batteryAsked";
const SESSIONS_KEY = "crocoai.recSessions"; // recorder sessionId -> { meetingId, rid, kept? }, for leftovers after a restart
const NO_NTFY_KEY = "crocoai.noNtfy"; // Android row registered while the server had no ntfy URL: register again at launch
const LOCK_AFTER_MS = 5 * 60 * 1000;
const SEGMENT_SECONDS = 60;
const HTTP_TIMEOUT_MS = 20 * 1000;
const SEGMENT_TIMEOUT_MS = 2 * 60 * 1000; // up to 15 MB on a slow connection
const STOP_TIMEOUT_MS = 3 * 60 * 1000; // the server concatenates with ffmpeg (120 s cap) before answering
const KEPT_MSG = "Înregistrarea a fost oprită pe server între timp. Audio-ul rămas e păstrat pe telefon - folosește „Urcă ca înregistrare nouă” pe pagina ședinței.";

const win = () => (typeof window !== "undefined" ? window : undefined);

export function isNative(cap = win() && win().Capacitor) {
  return !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
}

// Same rule as the login redirect (safe-next.js, safeNext(n, ORIGIN)): a same-origin path or "/".
function samePath(n) {
  if (!/^\/(?![\/\\])/.test(n)) return "/";
  let u;
  try { u = new URL(n, ORIGIN); } catch (e) { return "/"; }
  if (u.origin !== ORIGIN) return "/";
  if (/^\/[\/\\]/.test(u.pathname)) return "/"; // "/.//evil.com" & co. resolve to "//evil.com"
  return u.pathname + u.search + u.hash;
}

// Push / deep links: a same-origin path, or an absolute URL on the app's own origin (ntfy `click`); else "/".
export function safeLink(link) {
  if (typeof link !== "string" || !link) return "/";
  if (/^https?:/i.test(link)) {
    let u;
    try { u = new URL(link); } catch (e) { return "/"; }
    if (u.origin !== ORIGIN) return "/";
    return samePath(u.pathname + u.search + u.hash);
  }
  return samePath(link);
}

function defaultStorage() {
  try { return win().localStorage; } catch (e) { return null; }
}
function store(storage) {
  return {
    get: (k) => { try { return storage ? storage.getItem(k) : null; } catch (e) { return null; } },
    set: (k, v) => { try { if (storage) storage.setItem(k, v); } catch (e) { /* private mode */ } },
    del: (k) => { try { if (storage) storage.removeItem(k); } catch (e) { /* private mode */ } },
  };
}

// JSON (or raw bytes with explicit headers) over the session cookie; errors carry .status (undefined = network or
// timeout) and the server's .reason. A request that hangs past timeoutMs is aborted and fails like a network error.
async function http(fetchFn, method, url, body, headers, timeoutMs = HTTP_TIMEOUT_MS) {
  const opts = { method, credentials: "same-origin" };
  if (body instanceof Uint8Array) { opts.headers = headers || {}; opts.body = body; }
  else if (body !== undefined) { opts.headers = { "Content-Type": "application/json" }; opts.body = JSON.stringify(body); }
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  if (ctl) opts.signal = ctl.signal;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { if (ctl) ctl.abort(); reject(new Error("Serverul nu răspunde - verifică internetul.")); }, timeoutMs);
  });
  try {
    return await Promise.race([(async () => {
      const res = await fetchFn(url, opts);
      let data = null;
      try { data = await res.json(); } catch (e) { /* empty / not JSON */ }
      if (!res.ok) {
        const err = new Error((data && data.error) || `HTTP ${res.status}`);
        err.status = res.status;
        err.reason = data && data.reason;
        throw err;
      }
      return data;
    })(), timeout]);
  } finally { clearTimeout(timer); }
}

// true when `promise` settled within ms, false otherwise (it keeps running): the meeting page renders anyway.
export function within(promise, ms) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).then(() => true, () => true),
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); }),
  ]).finally(() => clearTimeout(timer));
}

function fromBase64(b64) {
  return Uint8Array.from(atob(b64 || ""), (c) => c.charCodeAt(0));
}

// ─── Recorder: segments from CrocoRecorder uploaded one at a time, deleted from the phone after the server has them ───
export function createNativeRecorder(deps = {}) {
  const plugin = deps.plugin || (() => { const c = win() && win().Capacitor; return c && c.Plugins && c.Plugins.CrocoRecorder; });
  const fetchFn = () => deps.fetch || globalThis.fetch;
  const st = () => store(deps.storage || defaultStorage());
  const sessions = () => { try { return JSON.parse(st().get(SESSIONS_KEY) || "{}") || {}; } catch (e) { return {}; } };
  const saveSessions = (s) => st().set(SESSIONS_KEY, JSON.stringify(s));
  const timeout = (ms) => deps.timeoutMs || ms;
  const listPending = async (P) => { const res = await P.pending(); return Array.isArray(res) ? res : (res && res.segments) || []; };
  // Sessions refused by the server (recording finalized / abandoned / gone) whose audio stays on the phone.
  const keptSessions = (meetingId) => Object.entries(sessions())
    .filter(([sid, m]) => m.kept && (meetingId === undefined || String(m.meetingId) === String(meetingId)) && !(r.active && r.active.sessionId === sid))
    .map(([sid]) => sid).sort();
  let chain = Promise.resolve();
  const queued = new Map(); // path -> result promise (an event and pending() can list the same file)
  let listening = false;
  let finishing = Promise.resolve();
  let reconciled = null;

  // "ok" (stored or duplicate, file removed), "kept" (the server closed or lost the recording: the file stays on the
  // phone for „Urcă ca înregistrare nouă”), "dropped" (segment refused as invalid: file removed), "failed" (network /
  // timeout / 401 / 5xx: file kept for the next flush), "skip" (unknown session or file already gone).
  async function uploadOne(seg) {
    const P = plugin();
    const map = sessions()[seg.sessionId];
    if (!map) return "skip";
    if (map.kept) return "kept";
    let b64;
    try { ({ base64: b64 } = await P.read({ path: seg.path })); } catch (e) { return "skip"; }
    try {
      await http(fetchFn(), "POST", `/api/meetings/${map.meetingId}/recording/${map.rid}/segment/${Number(seg.seq)}`,
        fromBase64(b64), { "Content-Type": "audio/mp4" }, timeout(SEGMENT_TIMEOUT_MS));
    } catch (e) {
      if (e.status === 404 || (e.status === 400 && e.reason === "not_active")) {
        const s = sessions();
        if (s[seg.sessionId]) {
          s[seg.sessionId].kept = true;
          if (e.status === 404) s[seg.sessionId].gone = true; // meeting (or recording) deleted: listed on /cont
          saveSessions(s);
        }
        if (r.active && r.active.sessionId === seg.sessionId) { r.active.kept = true; if (r.onChange) r.onChange(); }
        return "kept";
      }
      if (e.status !== 400) return "failed";
      await P.remove({ path: seg.path }).catch(() => {});
      return "dropped";
    }
    await P.remove({ path: seg.path }).catch(() => {});
    if (r.active && r.active.sessionId === seg.sessionId) { r.active.sent++; if (r.onChange) r.onChange(); }
    return "ok";
  }

  function enqueue(seg) {
    if (queued.has(seg.path)) return queued.get(seg.path);
    const p = chain.then(() => uploadOne(seg)).catch(() => "failed");
    chain = p.finally(() => queued.delete(seg.path));
    queued.set(seg.path, p);
    return p;
  }

  async function listen() {
    if (listening) return;
    listening = true;
    const P = plugin();
    await P.addListener("segment", (seg) => { enqueue(seg); });
    // Android: "Oprește" on the recording notification stopped the mic; finish the job as if the button was pressed.
    await P.addListener("stopped", ({ sessionId } = {}) => {
      const a = r.active;
      if (a && a.sessionId === sessionId) a.stopped = true;
      finishing = (a && a.sessionId === sessionId ? r.stop() : flush().then(({ failedSessions }) => finalizeOrphans(null, failedSessions)))
        .catch(() => {})
        .finally(() => { if (r.onChange) r.onChange(); });
      return finishing;
    });
  }

  // flushPending + the sessions that still have a segment on the phone (an upload failed or was kept): those can't be
  // finalized yet.
  async function flush(sessionId) {
    const P = plugin();
    if (!P) return { uploaded: 0, left: 0, kept: 0, failedSessions: new Set() };
    const list = (await listPending(P))
      .filter((s) => !sessionId || s.sessionId === sessionId)
      .sort((a, b) => String(a.sessionId).localeCompare(String(b.sessionId)) || a.seq - b.seq);
    const results = await Promise.all(list.map(enqueue));
    const failedSessions = new Set(list.filter((s, i) => results[i] === "failed" || results[i] === "kept").map((s) => s.sessionId));
    const count = (x) => results.filter((y) => y === x).length;
    return { uploaded: count("ok"), left: count("failed"), kept: count("kept"), failedSessions };
  }

  async function finalize(sessionId, map) {
    try { await http(fetchFn(), "POST", `/api/meetings/${map.meetingId}/recording/${map.rid}/stop`, undefined, undefined, timeout(STOP_TIMEOUT_MS)); }
    catch (e) { if (e.status !== 400 && e.status !== 404) return; } // already finalized / abandoned / gone -> forget
    const s = sessions(); delete s[sessionId]; saveSessions(s);
  }

  // Sessions no longer recording on this phone whose segments are all on the server: finalize them (transcription).
  async function finalizeOrphans(runningId, failed = new Set()) {
    for (const [sid, map] of Object.entries(sessions())) {
      if (map.kept || sid === runningId || failed.has(sid) || (r.active && r.active.sessionId === sid)) continue;
      await finalize(sid, map);
    }
  }

  const r = {
    active: null, // { meetingId, rid, sessionId, sent, stopped, kept }
    onChange: null,

    idle: () => Promise.all([chain, finishing]),

    // Once per page (app start, meeting page): reattach to a recording that survived a reload of the page, stop one
    // nobody can upload, upload leftovers and finalize the sessions that ended while no page was there.
    reconcile() {
      if (!reconciled) reconciled = (async () => {
        const P = plugin();
        if (!P) return;
        await listen();
        let st = null;
        if (P.status) { try { st = await P.status(); } catch (e) { st = null; } }
        const running = st && st.recording ? st.sessionId : null;
        if (running && !r.active) {
          const map = sessions()[running];
          if (map) r.active = { meetingId: map.meetingId, rid: map.rid, sessionId: running, sent: 0, stopped: false };
          else await P.stop().catch(() => {});
        }
        const { failedSessions } = await flush();
        if (st) await finalizeOrphans(running, failedSessions); // no status() (old build): can't tell, never finalize
        if (r.onChange) r.onChange();
      })();
      return reconciled;
    },

    async start(meetingId, { replace = false } = {}) {
      const P = plugin();
      if (!P) throw new Error("Înregistrarea nativă nu e disponibilă.");
      if (r.active) throw new Error("O altă înregistrare e în curs - oprește-o mai întâi.");
      await listen();
      const { recording_id: rid } = await http(fetchFn(), "POST", `/api/meetings/${meetingId}/recording/start`, { mode: "segments", mime: "audio/mp4", replace });
      let sessionId;
      try { ({ sessionId } = await P.start({ segmentSeconds: SEGMENT_SECONDS })); }
      catch (e) {
        await http(fetchFn(), "POST", `/api/meetings/${meetingId}/recording/${rid}/abandon`).catch(() => {});
        throw new Error(`Microfon indisponibil: ${e.message}`);
      }
      saveSessions({ ...sessions(), [sessionId]: { meetingId, rid } });
      r.active = { meetingId, rid, sessionId, sent: 0, stopped: false };
      return r.active;
    },

    // Stops capturing, uploads what is left of this session, then finalizes. Safe to repeat after an error.
    async stop() {
      const a = r.active;
      if (!a) return null;
      if (!a.stopped) { await plugin().stop(); a.stopped = true; }
      const { left, kept } = await flush(a.sessionId);
      if (kept || a.kept) { r.active = null; throw new Error(KEPT_MSG); }
      if (left) throw new Error(`${left === 1 ? "Un segment nu s-a" : `${left} segmente nu s-au`} putut trimite - verifică internetul și reîncearcă.`);
      const out = await http(fetchFn(), "POST", `/api/meetings/${a.meetingId}/recording/${a.rid}/stop`, undefined, undefined, timeout(STOP_TIMEOUT_MS));
      const s = sessions(); delete s[a.sessionId]; saveSessions(s);
      r.active = null;
      return out;
    },

    // Uploads every segment still on the phone (all sessions, or one), in seq order. Called on start-up too.
    async flushPending(sessionId) {
      const { uploaded, left } = await flush(sessionId);
      return { uploaded, left };
    },

    // Segments of this meeting kept on the phone after the server refused them (0 = nothing to offer).
    async keptCount(meetingId) {
      const P = plugin();
      const ids = keptSessions(meetingId);
      if (!P || !ids.length) return 0;
      const list = await listPending(P);
      const s = sessions();
      let n = 0;
      for (const sid of ids) {
        const k = list.filter((x) => x.sessionId === sid).length;
        if (!k) delete s[sid]; // nothing left on the phone: forget it
        n += k;
      }
      saveSessions(s);
      return n;
    },

    // Every meeting with kept audio on this phone (the /cont list „Înregistrări rămase pe telefon”).
    async keptList() {
      const P = plugin();
      const ids = keptSessions();
      if (!P || !ids.length) return [];
      const list = await listPending(P);
      const s = sessions();
      const byMeeting = new Map();
      for (const sid of ids) {
        const n = list.filter((x) => x.sessionId === sid).length;
        if (!n) { delete s[sid]; continue; }
        const key = String(s[sid].meetingId);
        const e = byMeeting.get(key) || { meetingId: s[sid].meetingId, segments: 0, gone: false };
        e.segments += n;
        e.gone = e.gone || !!s[sid].gone;
        byMeeting.set(key, e);
      }
      saveSessions(s);
      return [...byMeeting.values()];
    },

    // „Șterge de pe telefon”: drops the kept audio of a meeting. -> number of files removed.
    async discardKept(meetingId) {
      const P = plugin();
      const ids = keptSessions(meetingId);
      if (!P || !ids.length) return 0;
      const files = (await listPending(P)).filter((x) => ids.includes(x.sessionId));
      for (const f of files) await P.remove({ path: f.path });
      const s = sessions();
      for (const sid of ids) delete s[sid];
      saveSessions(s);
      return files.length;
    },

    // „Urcă ca înregistrare nouă”: a new segments recording for the meeting gets the oldest kept session's audio
    // (same seq order), then is finalized. Left-overs after a network error are finished by the next reconcile().
    async uploadKept(meetingId, { replace = false } = {}) {
      const [sid] = keptSessions(meetingId);
      if (!sid) return null;
      const { recording_id: rid } = await http(fetchFn(), "POST", `/api/meetings/${meetingId}/recording/start`, { mode: "segments", mime: "audio/mp4", replace });
      saveSessions({ ...sessions(), [sid]: { meetingId, rid } });
      const { left, kept } = await flush(sid);
      if (kept) throw new Error(KEPT_MSG);
      if (left) throw new Error(`${left === 1 ? "Un segment nu s-a" : `${left} segmente nu s-au`} putut trimite - se reîncearcă la următoarea deschidere a aplicației.`);
      const out = await http(fetchFn(), "POST", `/api/meetings/${meetingId}/recording/${rid}/stop`, undefined, undefined, timeout(STOP_TIMEOUT_MS));
      const s = sessions(); delete s[sid]; saveSessions(s);
      return out;
    },
  };
  return r;
}

export const nativeRecorder = createNativeRecorder();

// ─── App integration ───
let state = null; // set by initNative: { d, s, platform, plugins, iosGranted, ... } - read by the settings toggles

function resolveDeps(cap, deps) {
  const w = win();
  return {
    plugins: cap.Plugins || {},
    platform: cap.getPlatform(),
    fetch: deps.fetch || globalThis.fetch,
    storage: deps.storage || defaultStorage(),
    now: deps.now || (() => Date.now()),
    navigate: deps.navigate || ((p) => { w.location.href = p; }),
    confirm: deps.confirm || (async (m) => w.confirm(m)),
    toast: deps.toast || (() => {}),
    setLocked: deps.setLocked || ((on) => {
      w.document.documentElement.classList.toggle("native-locked", on);
      if (!on) { const el = w.document.getElementById("native-lock"); if (el) el.remove(); }
    }),
    askUnlock: deps.askUnlock || (() => lockOverlay(w.document)),
    goLogin: deps.goLogin || (() => { w.location.href = "/login"; }),
    recorder: deps.recorder || (deps.fetch || deps.storage ? createNativeRecorder({ plugin: () => (cap.Plugins || {}).CrocoRecorder, fetch: deps.fetch, storage: deps.storage }) : nativeRecorder),
  };
}

// The locked screen after a failed / cancelled unlock: the only ways out are another try or an explicit logout.
function lockOverlay(doc) {
  let el = doc.getElementById("native-lock");
  if (!el) {
    el = doc.createElement("div");
    el.id = "native-lock";
    el.className = "native-lock";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "CrocoAI blocat");
    doc.body.appendChild(el);
  }
  el.innerHTML = `<p>CrocoAI e blocat.</p>
    <button type="button" class="btn" data-lock="retry">Încearcă din nou</button>
    <button type="button" class="btn btn-ghost" data-lock="logout">Ieși din cont</button>`;
  return new Promise((resolve) => {
    el.querySelector('[data-lock="retry"]').addEventListener("click", () => resolve("retry"), { once: true });
    el.querySelector('[data-lock="logout"]').addEventListener("click", () => resolve("logout"), { once: true });
    el.querySelector('[data-lock="retry"]').focus();
  });
}

async function appVersion(S) {
  try { return await S.plugins.App.getInfo(); } catch (e) { return { version: null, build: null }; }
}

// iOS: APNs token via the `registration` listener (initNative); the permission answer is reported as push_enabled.
async function registerIos(S) {
  const P = S.plugins.PushNotifications;
  if (!P) return;
  let perm = await P.checkPermissions();
  if (perm.receive === "prompt" || perm.receive === "prompt-with-rationale") perm = await P.requestPermissions();
  S.iosGranted = perm.receive === "granted";
  await P.register();
}

// Android: a new device row (topic + heartbeat secret) handed to CrocoPush; the secret is never stored here.
async function registerAndroid(S) {
  const P = S.plugins.CrocoPush;
  let granted = true;
  if (P && P.checkPermissions) {
    let perm = await P.checkPermissions();
    if (perm.receive === "prompt" && P.requestPermissions) perm = await P.requestPermissions();
    granted = perm.receive === "granted";
  }
  const info = await appVersion(S);
  const dev = await http(S.fetch, "POST", "/api/devices", { platform: "android", app_version: info.version, push_enabled: granted });
  S.s.set(DEVICE_KEY, String(dev.id));
  // No ntfy on the server yet: the row is stored with push off (never "reachable"); the next launch registers again.
  if (!dev.ntfy_url) { S.s.set(NO_NTFY_KEY, "1"); return; }
  S.s.del(NO_NTFY_KEY);
  if (!P || !granted) return;
  await P.start({ url: dev.ntfy_url, topic: dev.topic, heartbeatUrl: `${ORIGIN}/api/devices/heartbeat`, secret: dev.secret });
  if (!S.s.get(BATTERY_KEY) && P.requestBatteryExemption) {
    S.s.set(BATTERY_KEY, "1");
    await P.requestBatteryExemption().catch(() => {});
  }
}

// iOS: notifications switched on/off in Settings while the app was away -> report it (both ways); granted again with
// no device row yet -> ask APNs for the token again (the registration listener posts it).
async function syncIosPermission(S) {
  const P = S.plugins.PushNotifications;
  if (!P) return;
  const granted = (await P.checkPermissions()).receive === "granted";
  if (granted === S.iosGranted) return;
  const id = S.s.get(DEVICE_KEY);
  if (!S.s.get(PUSH_OFF_KEY)) { // switched off in the app: stays off whatever Settings says
    if (id) await http(S.fetch, "PATCH", `/api/devices/${id}`, { push_enabled: granted });
    else if (granted) await P.register();
  }
  S.iosGranted = granted; // only after the server knows: a failed PATCH is retried on the next resume
}

// Launch / resume: "still here" for the stored device (re-register when the server forgot it), then the icon badge.
async function refresh(S) {
  const id = S.s.get(DEVICE_KEY);
  if (id) {
    try { await http(S.fetch, "POST", `/api/devices/${id}/touch`); }
    catch (e) {
      if (e.status === 404 || e.status === 403) { // deleted (logout elsewhere) or another member's
        S.s.del(DEVICE_KEY);
        if (S.platform === "android" && !S.s.get(PUSH_OFF_KEY)) await registerAndroid(S).catch(() => {});
      }
    }
  } else if (S.platform === "android" && !S.s.get(PUSH_OFF_KEY)) {
    await registerAndroid(S).catch(() => {});
  }
  if (S.platform === "ios") await syncIosPermission(S).catch(() => {});
  if (S.plugins.Badge) {
    try {
      const { count } = await http(S.fetch, "GET", "/api/devices/badge");
      await S.plugins.Badge.set({ count: Number(count) || 0 });
    } catch (e) { /* badge is cosmetic */ }
  }
}

async function stopAndroidPush(S) {
  if (S.platform === "android" && S.plugins.CrocoPush) await S.plugins.CrocoPush.stop().catch(() => {});
}

async function logout(S) {
  try { await http(S.fetch, "POST", "/api/auth/logout"); } catch (e) { /* the login page is shown anyway */ }
  await stopAndroidPush(S);
  S.s.del(DEVICE_KEY);
  S.goLogin();
}

// @aparajita/capacitor-biometric-auth as the remote page sees it: only the native plugin (no npm wrapper), registered
// as BiometricAuthNative with internalAuthenticate(options); it rejects with a code such as "userCancel".
const biometric = (S) => S.plugins.BiometricAuthNative;

// Face ID / Touch ID / fingerprint, falling back to the device passcode. Cancel, failure, lockout or no enrolment ->
// the locked screen with „Încearcă din nou” / „Ieși din cont”; only the latter logs out. It also clears the setting,
// so after the password login the lock does not come back (a phone whose biometry keeps failing is not locked out).
async function unlock(S) {
  const B = biometric(S);
  if (!B) { S.setLocked(false); return true; } // setting on, plugin gone (older build): never leave the page hidden
  S.locking = true;
  S.setLocked(true);
  try {
    for (;;) {
      try {
        await B.internalAuthenticate({ reason: "Deblochează CrocoAI", cancelTitle: "Anulează", allowDeviceCredential: true,
          iosFallbackTitle: "Folosește codul", androidTitle: "Deblochează CrocoAI" });
        S.setLocked(false);
        return true;
      } catch (e) {
        if ((await S.askUnlock()) !== "logout") continue;
        S.s.del(BIOMETRIC_KEY);
        await logout(S);
        return false;
      }
    }
  } finally { S.locking = false; }
}

async function checkAndroidUpdate(S) {
  let rel;
  try { rel = await http(S.fetch, "GET", "/api/app/android"); } catch (e) { return; } // 404 = nothing published
  const info = await appVersion(S);
  if (!rel || !(Number(rel.version_code) > Number(info.build))) return;
  const msg = `Versiune nouă CrocoAI disponibilă (${rel.version_name}).${rel.notes ? ` ${rel.notes}` : ""} Descarci actualizarea?`;
  if (await S.confirm(msg)) await S.plugins.Browser.open({ url: new URL(rel.url, ORIGIN).href });
}

// After login (app.js). Returns false (and does nothing) outside the app.
export async function initNative(me, deps = {}) {
  const cap = deps.capacitor || (win() && win().Capacitor);
  if (!me || !isNative(cap)) return false;
  const S = resolveDeps(cap, deps);
  S.s = store(S.storage);
  S.iosGranted = false;
  S.backgroundAt = null;
  S.locking = false;
  state = S;
  const p = S.plugins;
  const go = (link) => S.navigate(safeLink(link));

  if (S.s.get(BIOMETRIC_KEY) === "1" && !(await unlock(S))) return true;

  if (p.App) {
    await p.App.addListener("appStateChange", async ({ isActive }) => {
      const bio = S.s.get(BIOMETRIC_KEY) === "1";
      if (!isActive) {
        if (S.locking) return; // the system unlock prompt itself makes the app inactive
        S.backgroundAt = S.now();
        if (bio) S.setLocked(true); // the app switcher / resume never shows the last screen
        return;
      }
      const away = S.backgroundAt === null ? 0 : S.now() - S.backgroundAt;
      S.backgroundAt = null;
      if (bio && !S.locking) {
        if (away >= LOCK_AFTER_MS) { if (!(await unlock(S))) return; }
        else S.setLocked(false);
      }
      await refresh(S);
    });
  }
  if (p.AppShortcuts) await p.AppShortcuts.addListener("click", ({ shortcutId }) => { if (shortcutId === "scan") S.navigate("/scaneaza"); });

  if (S.platform === "ios" && p.PushNotifications) {
    await p.PushNotifications.addListener("pushNotificationActionPerformed", (a) => go(a && a.notification && a.notification.data && a.notification.data.link));
    await p.PushNotifications.addListener("registration", async ({ value }) => {
      const info = await appVersion(S);
      try {
        const dev = await http(S.fetch, "POST", "/api/devices", { platform: "ios", token: value, app_version: info.version, push_enabled: S.iosGranted && !S.s.get(PUSH_OFF_KEY) });
        S.s.set(DEVICE_KEY, String(dev.id));
      } catch (e) { /* retried on the next launch */ }
    });
    await registerIos(S).catch(() => {});
  }
  if (S.platform === "android" && p.CrocoPush) {
    await p.CrocoPush.addListener("linkOpened", ({ link }) => go(link));
    try { const { link } = await p.CrocoPush.getLaunchLink(); if (link) go(link); } catch (e) { /* no launch link */ }
  }

  // Registered earlier while the server had no ntfy: replace that push-off row with a fresh registration.
  if (S.platform === "android" && S.s.get(NO_NTFY_KEY) && !S.s.get(PUSH_OFF_KEY)) {
    const old = S.s.get(DEVICE_KEY);
    if (old) await http(S.fetch, "DELETE", `/api/devices/${old}`).catch(() => {});
    S.s.del(DEVICE_KEY);
    S.s.del(NO_NTFY_KEY);
  }
  await refresh(S);
  if (S.platform === "android" && p.Browser) await checkAndroidUpdate(S).catch(() => {});
  if (p.CrocoRecorder) await S.recorder.reconcile().catch(() => {});
  return true;
}

// app.js logout: the server deletes every device of the member; stop listening on this phone too.
export async function nativeLogout() {
  if (!state) return;
  await stopAndroidPush(state);
  state.s.del(DEVICE_KEY);
}

// ─── Settings on /cont (only inside the app) ───
const escHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Kept recordings (recorder.keptList()) with a discard button each; "" when there is nothing.
export function keptListHtml(list) {
  if (!list || !list.length) return "";
  const rows = list.map((k) => {
    const id = Number(k.meetingId);
    const what = `${k.segments === 1 ? "un segment" : `${k.segments} segmente`}`;
    const where = k.gone ? `ședința #${id} (ședința nu mai există)` : `<a href="/sedinte/${id}" data-link>ședința #${id}</a>`;
    return `<li>${where}: ${escHtml(what)} <button type="button" class="btn btn-small btn-ghost" data-kept-discard="${id}">Șterge de pe telefon</button></li>`;
  }).join("");
  return `<h4>Înregistrări rămase pe telefon</h4>
      <p class="muted small">Audio netrimis, refuzat de server (înregistrare oprită sau ședință ștearsă).</p>
      <ul class="native-kept">${rows}</ul>`;
}

export function nativeSettingsHtml() {
  if (!state) return "";
  const pushOn = !state.s.get(PUSH_OFF_KEY);
  const bioOn = state.s.get(BIOMETRIC_KEY) === "1";
  return `<div class="card native-settings">
      <h3>Aplicația pe acest telefon</h3>
      <label class="checkbox-row"><input type="checkbox" data-native="push" ${pushOn ? "checked" : ""}> Notificări push</label>
      ${biometric(state) ? `<label class="checkbox-row"><input type="checkbox" data-native="biometric" ${bioOn ? "checked" : ""}> Deblocare cu Face ID / amprentă</label>` : ""}
      <div data-native-kept></div>
    </div>`;
}

export function bindNativeSettings(el) {
  const S = state;
  if (!S || !el) return;
  const keptBox = el.querySelector("[data-native-kept]");
  if (keptBox && S.plugins.CrocoRecorder) renderKeptList(S, keptBox);
  const push = el.querySelector('[data-native="push"]');
  const bio = el.querySelector('[data-native="biometric"]');
  if (push) push.addEventListener("change", async () => {
    push.disabled = true;
    try { await setPush(S, push.checked); }
    catch (e) { push.checked = !push.checked; S.toast(e.message, "error"); }
    finally { push.disabled = false; }
  });
  if (bio) bio.addEventListener("change", async () => {
    if (!bio.checked) { S.s.del(BIOMETRIC_KEY); return; }
    bio.disabled = true;
    try { // turn on only after one successful check, so nobody locks themselves out
      await biometric(S).internalAuthenticate({ reason: "Activează deblocarea CrocoAI", cancelTitle: "Anulează", allowDeviceCredential: true });
      S.s.set(BIOMETRIC_KEY, "1");
    } catch (e) { bio.checked = false; }
    finally { bio.disabled = false; }
  });
}

async function renderKeptList(S, box) {
  let list = [];
  try { list = await S.recorder.keptList(); } catch (e) { return; }
  box.innerHTML = keptListHtml(list);
  for (const b of box.querySelectorAll("[data-kept-discard]")) {
    b.addEventListener("click", async () => {
      if (!(await S.confirm("Ștergi definitiv de pe telefon audio-ul acestei înregistrări? Nu mai poate fi urcat."))) return;
      try { await S.recorder.discardKept(Number(b.dataset.keptDiscard)); } catch (e) { S.toast(e.message, "error"); }
      renderKeptList(S, box);
    });
  }
}

async function setPush(S, on) {
  const id = S.s.get(DEVICE_KEY);
  if (!on) {
    if (id) await http(S.fetch, "PATCH", `/api/devices/${id}`, { push_enabled: false });
    await stopAndroidPush(S);
    S.s.set(PUSH_OFF_KEY, "1");
    return;
  }
  S.s.del(PUSH_OFF_KEY);
  if (S.platform === "ios") {
    await registerIos(S); // the registration listener re-posts the token with the permission state
    if (!S.iosGranted) S.toast("Notificările sunt oprite din setările iPhone-ului (Setări → CrocoAI → Notificări).", "error");
    return;
  }
  // Android: the old topic/secret were cleared by CrocoPush.stop() - start over with a new device row.
  if (id) { await http(S.fetch, "DELETE", `/api/devices/${id}`).catch(() => {}); S.s.del(DEVICE_KEY); }
  await registerAndroid(S);
}
