// Tehnic → Robot 3D (docs/design-tehnic-3d.md §3). three.js is vendored as one ES module and imported only here,
// on demand. Model files come from the authorized /api/tech/robot3d routes (GLB in mm, Z up).
import { api } from "../api.js";
import { esc, errorHtml, toast } from "../ui.js";

const THREE_URL = "/vendor/three/three-bundle.min.js";
const FILE_URL = (name) => `/api/tech/robot3d/files/${encodeURIComponent(name)}`;
const KIND_COLORS = { bought: "#c3c9d2", cnc: "#5b8bd0", printed: "#e8643c" };
const KIND_LABELS = { bought: "Cumpărată", cnc: "CNC", printed: "Printată" };
const BG = 0x0b0e0b;

// Page styles live in css/tehnic.css (kept out of the shared style.css), loaded once on first use.
export function ensureTehnicCss() {
  if (document.querySelector('link[href="/css/tehnic.css"]')) return;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = "/css/tehnic.css";
  document.head.appendChild(l);
}

export function mountTehnicRobot(container) {
  let disposed = false;
  let viewer = null;
  ensureTehnicCss();
  container.innerHTML = `
    <div class="container r3d">
      <div class="page-header"><h1>Robot 3D</h1><p class="muted small" id="r3d-version"></p></div>
      <div class="r3d-layout">
        <div class="r3d-stage" id="r3d-stage">
          <canvas id="r3d-canvas" aria-label="Modelul 3D al robotului. Trage pentru a roti, ciupește sau rotița pentru zoom, atinge o piesă pentru detalii." role="img"></canvas>
          <div class="r3d-status" id="r3d-status" aria-live="polite">Se încarcă modelul…</div>
          <div class="r3d-info hidden" id="r3d-info" aria-live="polite"></div>
        </div>
        <aside class="r3d-panel" id="r3d-panel" aria-label="Opțiuni de vizualizare"></aside>
      </div>
    </div>`;

  (async () => {
    let manifest, THREE;
    try {
      [manifest, THREE] = await Promise.all([api.get("/api/tech/robot3d"), import(THREE_URL)]);
    } catch (e) {
      if (disposed) return;
      container.querySelector(".r3d-layout").innerHTML = errorHtml(e.status ? e : { message: "Nu am putut încărca vizualizatorul 3D." });
      container.querySelector("[data-retry]")?.addEventListener("click", () => mountTehnicRobot(container));
      return;
    }
    if (disposed) return;
    container.querySelector("#r3d-version").textContent = `${manifest.name || "Robot"} · generat ${manifest.generated_at || ""}`;
    viewer = createViewer(THREE, manifest, container);
    viewer.load().catch((e) => { if (!disposed) viewer.status(e.message || "Eroare la încărcarea modelului.", true); });
  })();

  return () => { disposed = true; if (viewer) viewer.dispose(); };
}

function createViewer(THREE, manifest, root) {
  const canvas = root.querySelector("#r3d-canvas");
  const stage = root.querySelector("#r3d-stage");
  const panel = root.querySelector("#r3d-panel");
  const statusEl = root.querySelector("#r3d-status");
  const infoEl = root.querySelector("#r3d-info");
  const subs = manifest.subsystems;
  const subByKey = Object.fromEntries(subs.map((s) => [s.key, s]));
  const state = {
    colorBy: "subsystem",
    visible: Object.fromEntries(subs.map((s) => [s.key, s.default_visible !== false])),
    solo: null, beforeSolo: null, explode: 0, gabarit: false, selected: null, disposed: false,
  };

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  const camera = new THREE.PerspectiveCamera(38, 1, 5, 30000);
  camera.up.set(0, 0, 1); // CAD frame: X front, Y left, Z up (before the controls are created)
  const hemi = new THREE.HemisphereLight(0xffffff, 0x3a3f46, 1.6);
  hemi.position.set(0, 0, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(900, -700, 1400);
  const fill = new THREE.DirectionalLight(0xffffff, 0.6);
  fill.position.set(-900, 800, 400);
  scene.add(hemi, sun, fill);
  const robot = new THREE.Group();
  scene.add(robot);

  const { OrbitControls } = THREE;
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = true;

  // On-demand rendering (battery on phones): a frame only when something changed; damping keeps requesting.
  let pending = false;
  function request() {
    if (pending || state.disposed) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; if (state.disposed) return; controls.update(); renderer.render(scene, camera); });
  }
  controls.addEventListener("change", request);

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    request();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(stage);

  // ── materials ──
  const mats = new Map();
  function material(color) {
    if (!mats.has(color)) mats.set(color, new THREE.MeshStandardMaterial({ color: new THREE.Color(color), flatShading: true, metalness: 0.15, roughness: 0.65, side: THREE.DoubleSide }));
    return mats.get(color);
  }
  const selectedMat = new THREE.MeshStandardMaterial({ color: 0xfff27a, emissive: 0x6b5a00, flatShading: true, side: THREE.DoubleSide });
  function colorFor(mesh) {
    if (state.colorBy === "kind") return KIND_COLORS[(manifest.parts[mesh.userData.part] || {}).kind] || "#8a8f98";
    return subByKey[mesh.userData.sub].color;
  }
  function applyColors() {
    groups.forEach((g) => g.traverse((o) => { if (o.isMesh) o.material = o === state.selected ? selectedMat : material(colorFor(o)); }));
    request();
  }

  // ── geometry ──
  const groups = new Map(); // subsystem key -> Group
  const centre = new THREE.Vector3();
  const size = new THREE.Vector3();
  function bboxFromManifest() {
    const b = manifest.bbox;
    const box = new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max));
    box.getCenter(centre);
    box.getSize(size);
    return box;
  }
  const bbox = bboxFromManifest();

  function resetCamera() {
    const r = size.length() * 0.5;
    // fit the bounding sphere in the narrower of the two fields of view (portrait phones: the horizontal one)
    const vHalf = (camera.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
    const dist = (r / Math.sin(Math.min(vHalf, hHalf))) * 0.85;
    const az = (-50 * Math.PI) / 180, el = (26 * Math.PI) / 180; // same view as the CAD project's vedere.py
    camera.position.set(centre.x + dist * Math.cos(el) * Math.cos(az), centre.y + dist * Math.cos(el) * Math.sin(az), centre.z + dist * Math.sin(el));
    controls.target.copy(centre);
    controls.minDistance = r * 0.15;
    controls.maxDistance = dist * 4;
    controls.update();
    request();
  }

  // Exploded view: every subsystem moves away from the robot centre along its own direction.
  const explodeDir = new Map();
  function applyExplode() {
    const amount = (state.explode / 100) * size.length() * 0.45;
    groups.forEach((g, key) => {
      const d = explodeDir.get(key);
      if (d) g.position.copy(d).multiplyScalar(amount);
    });
    request();
  }

  // Gabarit: the declared envelope (440 × 435 × 380) and the 457 mm limit cube, standing on the floor.
  const gab = new THREE.Group();
  gab.visible = false;
  scene.add(gab);
  function boxLines(dx, dy, dz, color) {
    const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(dx, dy, dz));
    const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color }));
    l.position.set(centre.x, centre.y, bbox.min.z + dz / 2);
    return l;
  }
  const G = manifest.gabarit;
  gab.add(boxLines(G.x, G.y, G.z, 0x6db43e), boxLines(G.limit, G.limit, G.limit, 0xef4444));

  async function load() {
    resize();
    resetCamera();
    const { GLTFLoader } = THREE;
    const loader = new GLTFLoader();
    const total = subs.reduce((n, s) => n + s.bytes, 0);
    let done = 0;
    for (const s of subs) {
      if (state.disposed) return;
      status(`Se încarcă ${s.label}… ${Math.round((done / total) * 100)}%`);
      const res = await fetch(FILE_URL(s.file), { credentials: "same-origin" });
      if (!res.ok) throw new Error(res.status === 403 ? "Nu ai acces la modelul robotului." : `Nu am putut încărca ${s.label}.`);
      const gltf = await loader.parseAsync(await res.arrayBuffer(), "");
      if (state.disposed) { disposeObject(gltf.scene); return; }
      const g = new THREE.Group();
      g.add(gltf.scene);
      g.visible = state.visible[s.key];
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.userData.part = (o.name || "").split("~")[0];
        o.userData.sub = s.key;
        o.material = material(colorFor(o));
      });
      groups.set(s.key, g);
      robot.add(g);
      const c = new THREE.Box3().setFromObject(g).getCenter(new THREE.Vector3()).sub(centre);
      c.z *= 0.6;
      explodeDir.set(s.key, c.lengthSq() > 1 ? c.normalize() : new THREE.Vector3(0, 0, 0));
      done += s.bytes;
      applyExplode();
    }
    status("");
  }

  function status(text, error = false) {
    statusEl.textContent = text;
    statusEl.classList.toggle("hidden", !text);
    statusEl.classList.toggle("r3d-status-error", error);
  }

  // ── picking: a tap/click that did not move selects a part ──
  const raycaster = new THREE.Raycaster();
  let down = null;
  function onDown(e) { down = { x: e.clientX, y: e.clientY, t: Date.now() }; }
  function onUp(e) {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = Date.now() - down.t < 600;
    down = null;
    if (moved > 6 || !quick) return;
    const r = canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(p, camera);
    const meshes = [];
    groups.forEach((g, key) => { if (state.visible[key]) g.traverse((o) => { if (o.isMesh) meshes.push(o); }); });
    const hit = raycaster.intersectObjects(meshes, false)[0];
    select(hit ? hit.object : null);
  }
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);

  function select(mesh) {
    const prev = state.selected;
    state.selected = mesh;
    if (prev) prev.material = material(colorFor(prev));
    if (mesh) mesh.material = selectedMat;
    request();
    if (!mesh) { infoEl.classList.add("hidden"); infoEl.innerHTML = ""; return; }
    const id = mesh.userData.part;
    const p = manifest.parts[id] || { name: id };
    const inSub = (p.by_subsystem || {})[mesh.userData.sub];
    const row = (label, value) => (value ? `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>` : "");
    infoEl.innerHTML = `
      <div class="r3d-info-head">
        <strong>${esc(p.name)}</strong>
        <button type="button" class="btn btn-ghost btn-small r3d-close" aria-label="Închide detaliile piesei">×</button>
      </div>
      <dl class="r3d-dl">
        ${row("Cod piesă", id)}
        ${row("Tip", KIND_LABELS[p.kind] || p.kind)}
        ${row("Material", p.material)}
        ${row("Furnizor", [p.vendor, p.sku].filter(Boolean).join(" · "))}
        ${row("Subansamblu", subByKey[mesh.userData.sub].label)}
        ${row("Cantitate în robot", p.quantity ? `${p.quantity} buc.${inSub && inSub !== p.quantity ? ` (${inSub} în acest subansamblu)` : ""}` : "")}
        ${row("Notă", p.note)}
      </dl>
      ${p.approx ? `<p class="muted small">Model simplificat (fără geometrie în CAD).</p>` : ""}`;
    infoEl.classList.remove("hidden");
    infoEl.querySelector(".r3d-close").addEventListener("click", () => select(null));
  }

  // ── screenshot: 2× resolution, white background, PNG download ──
  function screenshot() {
    const w = stage.clientWidth, h = stage.clientHeight;
    const ratio = renderer.getPixelRatio();
    renderer.setPixelRatio(Math.max(2, ratio));
    renderer.setSize(w, h, false);
    scene.background = new THREE.Color(0xffffff);
    renderer.render(scene, camera);
    canvas.toBlob((blob) => {
      if (blob) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `robot-3d-${manifest.version || "model"}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      } else toast("Captura nu a reușit.", "error");
    }, "image/png");
    scene.background = new THREE.Color(BG);
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    request();
  }

  // ── panel ──
  const fmtKB = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1).replace(".", ",")} MB` : `${Math.round(b / 1024)} KB`);
  panel.innerHTML = `
    <section class="r3d-sec">
      <h2 class="r3d-h">Colorare</h2>
      <div class="r3d-seg" role="group" aria-label="Colorare">
        <button type="button" class="btn btn-small" data-color="subsystem" aria-pressed="true">Subansamble</button>
        <button type="button" class="btn btn-ghost btn-small" data-color="kind" aria-pressed="false">Tip piesă</button>
      </div>
      <ul class="r3d-legend hidden" id="r3d-kind-legend">
        ${Object.entries(KIND_LABELS).map(([k, l]) => `<li><span class="r3d-sw" style="background:${KIND_COLORS[k]}"></span>${esc(l)}</li>`).join("")}
      </ul>
    </section>
    <section class="r3d-sec">
      <h2 class="r3d-h">Subansamble</h2>
      <ul class="r3d-subs">
        ${subs.map((s) => `<li>
          <label class="r3d-check"><input type="checkbox" data-sub="${esc(s.key)}" ${state.visible[s.key] ? "checked" : ""}>
            <span class="r3d-sw" style="background:${esc(s.color)}"></span><span>${esc(s.label)}</span>
            <span class="muted small">${s.placements}</span></label>
          <button type="button" class="btn btn-ghost btn-small" data-solo="${esc(s.key)}" aria-pressed="false" aria-label="Izolează ${esc(s.label)}">Izolează</button>
        </li>`).join("")}
      </ul>
    </section>
    <section class="r3d-sec">
      <label class="r3d-h" for="r3d-explode">Vedere explodată</label>
      <input type="range" id="r3d-explode" class="r3d-range" min="0" max="100" step="1" value="0">
      <label class="r3d-check"><input type="checkbox" id="r3d-gab"><span>Gabarit ${G.x} × ${G.y} × ${G.z} mm <span class="muted">(limita ${G.limit}, roșu)</span></span></label>
    </section>
    <section class="r3d-sec r3d-actions">
      <button type="button" class="btn btn-ghost" id="r3d-reset">Resetează camera</button>
      <button type="button" class="btn" id="r3d-shot">Captură PNG</button>
    </section>
    <p class="muted small">${subs.reduce((n, s) => n + s.placements, 0)} piese plasate · ${Object.keys(manifest.parts).length} tipuri · ${fmtKB(subs.reduce((n, s) => n + s.bytes, 0))}.
      Atinge o piesă pentru detalii.</p>`;

  function syncChecks() {
    panel.querySelectorAll("[data-sub]").forEach((c) => { c.checked = state.visible[c.dataset.sub]; });
    panel.querySelectorAll("[data-solo]").forEach((b) => b.setAttribute("aria-pressed", String(state.solo === b.dataset.solo)));
    groups.forEach((g, key) => { g.visible = state.visible[key]; });
    if (state.selected && !state.visible[state.selected.userData.sub]) select(null);
    request();
  }
  panel.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.sub) { state.visible[t.dataset.sub] = t.checked; state.solo = null; syncChecks(); }
    if (t.id === "r3d-gab") { gab.visible = t.checked; request(); }
  });
  panel.addEventListener("input", (e) => {
    if (e.target.id === "r3d-explode") { state.explode = Number(e.target.value); applyExplode(); }
  });
  panel.addEventListener("click", (e) => {
    const solo = e.target.closest("[data-solo]");
    const color = e.target.closest("[data-color]");
    if (solo) {
      const key = solo.dataset.solo;
      if (state.solo === key) { state.visible = state.beforeSolo; state.solo = null; }
      else {
        if (!state.solo) state.beforeSolo = { ...state.visible };
        state.solo = key;
        state.visible = Object.fromEntries(subs.map((s) => [s.key, s.key === key]));
      }
      syncChecks();
    }
    if (color) {
      state.colorBy = color.dataset.color;
      panel.querySelectorAll("[data-color]").forEach((b) => {
        const on = b.dataset.color === state.colorBy;
        b.setAttribute("aria-pressed", String(on));
        b.classList.toggle("btn-ghost", !on);
      });
      panel.querySelector("#r3d-kind-legend").classList.toggle("hidden", state.colorBy !== "kind");
      applyColors();
    }
    if (e.target.closest("#r3d-reset")) resetCamera();
    if (e.target.closest("#r3d-shot")) screenshot();
  });

  function disposeObject(obj) {
    obj.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
  function dispose() {
    state.disposed = true;
    ro.disconnect();
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointerup", onUp);
    controls.dispose();
    disposeObject(scene);
    mats.forEach((m) => m.dispose());
    selectedMat.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return { load, dispose, status };
}
