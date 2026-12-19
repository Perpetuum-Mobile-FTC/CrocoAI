// Tehnic → Simulări (docs/design-tehnic-3d.md §4): interactive physics with the formulas and numbers shown, plus the
// MuJoCo results of the CAD project. Formulas: ../tehnic-physics.js (pure); constants + sources: GET /api/tech/simulations.
import { api } from "../api.js";
import { esc, loadingHtml, errorHtml } from "../ui.js";
import { ensureTehnicCss } from "./tehnic-robot.js";
import { values, trajectory, hitWindow, centreRpm, tableRpm, drivetrain, intakeLift, dragK } from "../tehnic-physics.js";

const nf = (d) => new Intl.NumberFormat("ro-RO", { minimumFractionDigits: d, maximumFractionDigits: d });
const f = (x, d = 2) => (x == null || !Number.isFinite(x) ? "–" : nf(d).format(x));
const EST = `<span class="sim-est" title="Valoare estimată, nu măsurată">estimare</span>`;
const SERIES = ["#4a8fe0", "#6db43e"]; // validated for the dark surface (dataviz validator, CVD ΔE 26)

export function mountTehnicSimulari(container) {
  let disposed = false;
  ensureTehnicCss();
  container.innerHTML = `<div class="container sim"><div class="page-header"><h1>Simulări</h1></div><div id="sim-body">${loadingHtml()}</div></div>`;
  const body = container.querySelector("#sim-body");
  const load = () => api.get("/api/tech/simulations").then((data) => { if (!disposed) render(body, data); }).catch((e) => {
    if (disposed) return;
    body.innerHTML = errorHtml(e);
    body.querySelector("[data-retry]")?.addEventListener("click", () => { body.innerHTML = loadingHtml(); load(); });
  });
  load();
  return () => { disposed = true; };
}

function slider(id, label, { min, max, step, value, unit }) {
  return `<div class="sim-slider">
    <label for="${id}">${esc(label)} <output id="${id}-out" for="${id}"></output>${unit ? ` <span class="muted">${esc(unit)}</span>` : ""}</label>
    <input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}">
  </div>`;
}

function render(body, data) {
  const K = data.constants;
  const C = values(K);
  const est = (key) => (K[key] && K[key].estimate ? ` ${EST}` : "");
  const rows = data.shooting_table.rows;
  const winPct = data.shooting_table.window_pct;
  body.innerHTML = `
    <p class="muted">Modele simple pe baza robotului ${esc(data.version)}. Valorile marcate ${EST} nu sunt măsurate; sursa fiecărei
      constante e în tabelul de la final. Rezultatele MuJoCo vin din simularea completă a proiectului CAD.</p>

    <section class="card">
      <h2>Shooter: turație → traiectorie</h2>
      <div class="sim-grid">
        <div class="sim-controls">
          ${slider("s-rpm", "Turația roții", { min: 1200, max: 2000, step: 5, value: tableRpm(rows, 1.6), unit: "rpm" })}
          ${slider("s-phi", "Unghiul deflectorului", { min: 16, max: 26, step: 0.5, value: C.phi_ref, unit: "°" })}
          ${slider("s-d", "Distanța până la HIVE", { min: 1.0, max: 2.4, step: 0.05, value: 1.6, unit: "m" })}
          ${slider("s-bd", "Diametrul bilei", { min: 68.6, max: 73.7, step: 0.1, value: C.ball_d * 1000, unit: "mm" })}
          ${slider("s-bm", "Masa bilei", { min: 15, max: 45, step: 1, value: C.ball_m * 1000, unit: "g" })}
          <div class="sim-btns"><button type="button" class="btn btn-ghost btn-small" id="s-table">Turația din tabel</button>
            <button type="button" class="btn btn-ghost btn-small" id="s-reset">Valori inițiale</button></div>
        </div>
        <div class="sim-plot-wrap"><svg id="s-plot" class="sim-plot" role="img" aria-labelledby="s-plot-title"><title id="s-plot-title">Traiectoria bilei</title></svg>
          <div id="s-verdict" class="sim-verdict" aria-live="polite"></div></div>
      </div>
      <div class="sim-formulas" id="s-formulas"></div>
      <h3 class="sim-h3">Tabelul de tragere al echipei (deflector ${f(C.phi_ref, 0)}°)</h3>
      <div class="table-wrap"><table class="sim-table">
        <thead><tr><th>Distanță</th><th>Turație tabel</th><th>Model: centrul deschiderii</th><th>Fereastră model</th><th></th></tr></thead>
        <tbody>${rows.map((r) => {
          const p = { phi: C.phi_ref, d: r.d, ballD: C.ball_d, ballM: C.ball_m };
          const w = hitWindow(p, C);
          return `<tr><td>${f(r.d, 1)} m</td><td>${r.rpm} rpm</td><td>${centreRpm(p, C) ?? "–"} rpm</td><td>${w ? `${w.min}–${w.max}` : "–"} rpm</td>
            <td><button type="button" class="btn btn-ghost btn-small" data-use="${r.d}">Folosește</button></td></tr>`;
        }).join("")}</tbody></table></div>
      <p class="muted small">Sursa: ${esc(data.shooting_table.source)}. Fereastra bună din simulare e ~±${winPct}% (cu erori de orientare ±4° și bile
        amestecate); fereastra modelului 2D e mai largă pentru că nu are dispersie.</p>
    </section>

    <section class="card">
      <h2>Drivetrain</h2>
      <div class="sim-grid">
        <div class="sim-controls">
          ${slider("d-eta", "Randament transmisie", { min: 0.6, max: 1, step: 0.01, value: 1, unit: "" })}
          ${slider("d-m", "Masa robotului", { min: 8, max: 20, step: 0.5, value: C.robot_mass, unit: "kg" })}
          ${slider("d-mu", "Aderența μ", { min: 0.4, max: 1.1, step: 0.05, value: C.drive_mu, unit: "" })}
          <p class="muted small">Masa reală e necunoscută: implicit ${f(C.robot_mass, 0)} kg ${EST} (masa din simularea MuJoCo).</p>
        </div>
        <div class="sim-formulas" id="d-out"></div>
      </div>
    </section>

    <section class="card">
      <h2>Intake și lift</h2>
      <div class="sim-formulas" id="i-out"></div>
    </section>

    <section class="card">
      <h2>Rezultate MuJoCo</h2>
      <div class="sim-legend"><span><i style="background:${SERIES[0]}"></i>adunate</span><span><i style="background:${SERIES[1]}"></i>în CELL</span></div>
      ${barsChart(data.results.ball_size, true)}
      ${rangeChart(data.results.orientation)}
      ${barsChart(data.results.tape, false)}
      ${robustList(data.results.robust)}
      <p class="muted small">${esc(data.results.film || "")}</p>
      <div id="sim-video"></div>
    </section>

    <section class="card">
      <details><summary><h2 class="sim-summary">Constante și surse</h2></summary>
        <div class="table-wrap"><table class="sim-table">
          <thead><tr><th>Mărime</th><th>Valoare</th><th>Sursă</th></tr></thead>
          <tbody>${Object.entries(K).map(([k, c]) => `<tr><td>${esc(c.label)}</td><td class="nowrap">${esc(String(c.value).replace(".", ","))} ${esc(c.unit || "")}</td>
            <td>${esc(c.source)}${c.estimate ? ` ${EST}` : ""}</td></tr>`).join("")}</tbody></table></div>
      </details>
    </section>`;

  // ── shooter ──
  const $ = (id) => body.querySelector(`#${id}`);
  const read = () => ({ rpm: Number($("s-rpm").value), phi: Number($("s-phi").value), d: Number($("s-d").value), ballD: Number($("s-bd").value) / 1000, ballM: Number($("s-bm").value) / 1000 });
  function updateShooter() {
    const p = read();
    $("s-rpm-out").textContent = p.rpm;
    $("s-phi-out").textContent = f(p.phi, 1);
    $("s-d-out").textContent = f(p.d, 2);
    $("s-bd-out").textContent = f(p.ballD * 1000, 1);
    $("s-bm-out").textContent = f(p.ballM * 1000, 0);
    const t = trajectory(p, C);
    const w = hitWindow(p, C);
    const tab = tableRpm(rows, p.d);
    const lo = Math.round(tab * (1 - winPct / 100)), hi = Math.round(tab * (1 + winPct / 100));
    drawPlot($("s-plot"), t, p);
    const cross = t.cross;
    $("s-verdict").className = `sim-verdict ${t.hit ? "sim-hit" : "sim-miss"}`;
    $("s-verdict").textContent = t.hit ? `INTRĂ în CELL (marjă ${f(cross.margin * 1000, 0)} mm)` : cross ? `RATEAZĂ (${cross.c < C.hive_len / 2 ? "prea jos" : "prea sus"}, ${f(-cross.margin * 1000, 0)} mm în afară)` : "RATEAZĂ (nu ajunge la deschidere)";
    const k = dragK(p.ballD, p.ballM, C);
    $("s-formulas").innerHTML = `
      <p><b>Viteza la ieșire</b> v = η · ω · r = ${f(C.fly_eta, 3)}${est("fly_eta")} · (${p.rpm} · 2π/60) · ${f(C.fly_wheel_r, 4)} m = <b>${f(t.v0)} m/s</b></p>
      <p><b>Unghiul la ieșire</b> θ = ${f(C.theta_ref, 0)}° ${C.theta_slope < 0 ? "−" : "+"} ${f(Math.abs(C.theta_slope), 2)} · (${f(p.phi, 1)}° − ${f(C.phi_ref, 0)}°) = <b>${f(t.theta, 1)}°</b>${est("theta_slope")}</p>
      <p><b>Rezistența aerului</b> a = −k·|v|·v − g, k = ρ·Cd·π·r² / (2m) = ${f(C.rho, 1)} · ${f(C.cd, 1)}${est("cd")} · π · ${f(p.ballD / 2, 4)}² / (2 · ${f(p.ballM, 3)}) = <b>${f(k, 4)} 1/m</b></p>
      <p><b>Lansare</b> de pe axa shooterului, la ${f(C.launch_z * 1000, 0)} mm; vârful traiectoriei ${f(t.apex, 2)} m${cross ? `, ajunge la HIVE după ${f(cross.t, 2)} s` : ""}.</p>
      <p><b>Ținta</b> CELL-ul de sus: marginea de jos la ${f(C.hive_z, 3)} m, deschidere de ${f(C.hive_len * 1000, 0)} mm înclinată la ${f(C.hive_tilt, 0)}°.
        ${cross ? `Centrul bilei trece la ${f(cross.c * 1000, 0)} mm de marginea de jos; marja = min(c, L − c) − r = ${f(cross.margin * 1000, 0)} mm.` : ""}</p>
      <p><b>Fereastra modelului</b> ${w ? `${w.min}–${w.max} rpm` : "nicio turație între 1000 și 2600 rpm"} ·
        <b>tabelul echipei</b> la ${f(p.d, 2)} m: ${Math.round(tab)} rpm, fereastra bună ±${winPct}% = ${lo}–${hi} rpm
        ${p.rpm >= lo && p.rpm <= hi ? "(turația aleasă e în ea)" : "(turația aleasă e în afara ei)"}.</p>`;
  }
  body.querySelectorAll("#s-rpm, #s-phi, #s-d, #s-bd, #s-bm").forEach((el) => el.addEventListener("input", updateShooter));
  $("s-table").addEventListener("click", () => { $("s-rpm").value = Math.round(tableRpm(rows, Number($("s-d").value)) / 5) * 5; updateShooter(); });
  $("s-reset").addEventListener("click", () => {
    $("s-phi").value = C.phi_ref; $("s-d").value = 1.6; $("s-bd").value = C.ball_d * 1000; $("s-bm").value = C.ball_m * 1000; $("s-rpm").value = tableRpm(rows, 1.6);
    updateShooter();
  });
  body.querySelectorAll("[data-use]").forEach((b) => b.addEventListener("click", () => {
    const d = Number(b.dataset.use);
    $("s-d").value = d; $("s-phi").value = C.phi_ref; $("s-rpm").value = tableRpm(rows, d);
    updateShooter();
    $("s-plot").scrollIntoView({ behavior: "smooth", block: "center" });
  }));
  updateShooter();

  // ── drivetrain ──
  function updateDrive() {
    const p = { eta: Number($("d-eta").value), mass: Number($("d-m").value), mu: Number($("d-mu").value) };
    $("d-eta-out").textContent = f(p.eta, 2);
    $("d-m-out").textContent = f(p.mass, 1);
    $("d-mu-out").textContent = f(p.mu, 2);
    const r = drivetrain(p, C);
    $("d-out").innerHTML = `
      <p><b>Turația roții</b> n = ${C.drive_motor_rpm} rpm / ${f(C.drive_ratio, 0)} (conic 2:1) = <b>${f(r.wheelRpm, 0)} rpm</b></p>
      <p><b>Viteza maximă</b> v = n/60 · π · D · η = ${f(r.wheelRpm, 0)}/60 · π · ${f(C.drive_wheel_d, 3)} m · ${f(p.eta, 2)} = <b>${f(r.vFree)} m/s</b></p>
      <p><b>Forța motoarelor</b> F = ${C.drive_motors} · T<sub>blocat</sub> · 2 · η / r = ${C.drive_motors} · ${f(C.drive_stall_nm, 3)} N·m · 2 · ${f(p.eta, 2)} / ${f(r.r, 3)} m = <b>${f(r.fMotor, 0)} N</b></p>
      <p><b>Limita de aderență</b> F = μ · m · g = ${f(p.mu, 2)}${est("drive_mu")} · ${f(p.mass, 1)} kg · ${f(C.g, 2)} = <b>${f(r.fTraction, 0)} N</b>
        → ${r.tractionLimited ? "roțile ar patina la pornire cu putere maximă" : "limitează motoarele, nu aderența"}</p>
      <p><b>Accelerația maximă</b> a = ${f(r.f0, 0)} N / ${f(p.mass, 1)} kg = <b>${f(r.aMax, 1)} m/s²</b> · constanta de timp τ = m·v/F = ${f(r.tau, 2)} s</p>
      <p><b>De pe loc</b> (cuplu liniar cu turația): 1 m în <b>${f(r.t1, 2)} s</b>, 2 m în <b>${f(r.t2, 2)} s</b>.</p>
      <p class="muted small">Doar înainte/înapoi; lateral, roțile mecanum au viteză și forță mai mici (role la 45°).</p>`;
  }
  body.querySelectorAll("#d-eta, #d-m, #d-mu").forEach((el) => el.addEventListener("input", updateDrive));
  updateDrive();

  // ── intake / lift ──
  const il = intakeLift({ ballD: C.ball_d }, C);
  $("i-out").innerHTML = `
    <p><b>Axele de intake</b> n = ${C.intake_motor_rpm} rpm · ${C.intake_z_motor}T/${C.intake_z_axle}T (GT2) = <b>${f(il.axleRpm, 1)} rpm</b> (axul din față prin GT2 20:20, aceeași turație)</p>
    <p><b>Vârful paletelor TPU</b> v = n · 2π/60 · r = ${f(il.axleRpm, 1)} · 2π/60 · ${f(C.paddle_r, 3)} m = <b>${f(il.paddleV)} m/s</b></p>
    <p><b>Curelele rotunde din canal</b> v = ${f(il.axleRpm, 1)} · 2π/60 · ${f(C.belt_pulley_r, 4)} m = <b>${f(il.beltV)} m/s</b></p>
    <p><b>Lift</b> n = ${C.intake_motor_rpm} rpm · ${C.lift_z_motor}T/${C.lift_z_roller}T = <b>${f(il.liftRpm, 0)} rpm</b>; Gecko 48 mm: v = ${f(il.liftRpm, 0)} · 2π/60 · ${f(C.gecko_r, 3)} m = <b>${f(il.liftV)} m/s</b>
      (rolele curbei: aceeași turație, sens invers)</p>
    <p><b>Viteza bilei</b> ≈ ½ din viteza suprafeței (bila se rostogolește pe peretele fix): canal ${f(il.ballBelt)} m/s, lift ${f(il.ballLift)} m/s ${EST}</p>
    <p><b>Debit teoretic</b> n = v<sub>bilă</sub> / d = ${f(Math.min(il.ballBelt, il.ballLift))} / ${f(C.ball_d, 3)} = <b>${f(il.throughput, 1)} bile/s</b> ${EST} — limită superioară
      (bile lipite una de alta). În simulare: 4 bile adunate în 2,7 s (cu deplasarea robotului) și o rafală de 4 în 0,7 s.</p>`;

  // ── video (authorized endpoint, Range-capable) ──
  api.get("/api/tech/robot3d").then((m) => {
    if (!m.video || !body.isConnected) return;
    body.querySelector("#sim-video").innerHTML = `<h3 class="sim-h3">Filmul simulării</h3>
      <video class="sim-video" controls preload="none" playsinline src="/api/tech/robot3d/files/${encodeURIComponent(m.video.file)}"></video>
      <p class="muted small">${f(m.video.bytes / 1048576, 1)} MB</p>`;
  }).catch(() => {});
}

// ── charts (SVG, direct value labels, native tooltips) ──
const W = 420;
function barsChart(r, two) {
  const rowH = two ? 46 : 30, top = 8, left = 130, right = 40, h = top + r.rows.length * rowH + 8;
  const x = (v) => left + (v / r.total) * (W - left - right);
  const bar = (y, v, color, label) => `<g><title>${esc(label)}: ${v} din ${r.total}</title>
      <rect x="${left}" y="${y}" width="${Math.max(2, x(v) - left)}" height="16" rx="4" fill="${color}"/>
      <text x="${x(v) + 6}" y="${y + 12.5}" class="sim-val">${v}</text></g>`;
  return `<figure class="sim-fig"><figcaption>${esc(r.title)} <span class="muted small">· ${esc(r.source)}</span></figcaption>
    <svg viewBox="0 0 ${W} ${h}" class="sim-chart" role="img" aria-label="${esc(r.title)}">
      ${r.rows.map((row, i) => {
        const y = top + i * rowH;
        return `<text x="${left - 8}" y="${y + 13}" text-anchor="end" class="sim-lab">${esc(row.label)}</text>
          ${bar(y, row.a, SERIES[0], `${row.label}, ${r.a_label}`)}${two ? bar(y + 18, row.b, SERIES[1], `${row.label}, ${r.b_label}`) : ""}`;
      }).join("")}
      <line x1="${left}" x2="${left}" y1="0" y2="${h}" class="sim-axis"/>
    </svg></figure>`;
}

function rangeChart(r) {
  const rowH = 30, top = 8, left = 130, right = 52, h = top + r.rows.length * rowH + 22;
  const x = (v) => left + (v / r.total) * (W - left - right);
  return `<figure class="sim-fig"><figcaption>${esc(r.title)} <span class="muted small">· ${esc(r.source)}</span></figcaption>
    <svg viewBox="0 0 ${W} ${h}" class="sim-chart" role="img" aria-label="${esc(r.title)}">
      ${[0, 8, 16, 24, 32].map((v) => `<line x1="${x(v)}" x2="${x(v)}" y1="0" y2="${h - 18}" class="sim-grid-line"/><text x="${x(v)}" y="${h - 4}" text-anchor="middle" class="sim-lab">${v}</text>`).join("")}
      ${r.rows.map((row, i) => {
        const y = top + i * rowH;
        return `<g><title>${esc(row.label)}: ${row.min}–${row.max} din ${r.total} în CELL</title>
          <text x="${left - 8}" y="${y + 13}" text-anchor="end" class="sim-lab">${esc(row.label)}</text>
          <rect x="${x(row.min)}" y="${y + 2}" width="${Math.max(4, x(row.max) - x(row.min))}" height="14" rx="4" fill="${SERIES[1]}"/>
          <text x="${Math.max(x(row.max), x(row.min) + 4) + 6}" y="${y + 13}" class="sim-val">${row.min === row.max ? row.min : `${row.min}–${row.max}`}</text></g>`;
      }).join("")}
    </svg>${r.note ? `<p class="muted small">${esc(r.note)}</p>` : ""}</figure>`;
}

function robustList(r) {
  return `<figure class="sim-fig"><figcaption>${esc(r.title)} <span class="muted small">· ${esc(r.source)}</span></figcaption>
    <ul class="sim-robust">${r.rows.map((x) => `<li><span>${esc(x.label)}</span><span class="sim-meter" role="img" aria-label="${esc(x.text)}"><span style="width:${(x.a / x.b) * 100}%"></span></span><b>${esc(x.text)}</b></li>`).join("")}</ul></figure>`;
}

// Trajectory plot: x = horizontal distance from the shooter axis, z = height (m).
function drawPlot(svg, t, p) {
  const w = 420, h = 250, pad = { l: 32, r: 10, t: 10, b: 24 };
  const xmax = Math.max(p.d + 0.55, 1.6), zmax = Math.max(2.0, t.apex + 0.15);
  const X = (x) => pad.l + ((x + 0.3) / (xmax + 0.3)) * (w - pad.l - pad.r);
  const Z = (z) => h - pad.b - (z / zmax) * (h - pad.t - pad.b);
  const H = t.hive;
  const pts = t.path.map((q) => `${X(q.x).toFixed(1)},${Z(q.z).toFixed(1)}`).join(" ");
  const ticksX = [];
  for (let v = 0; v <= xmax + 1e-9; v += 0.5) ticksX.push(v);
  const ticksZ = [0, 0.5, 1, 1.5, 2].filter((v) => v <= zmax);
  const end = t.path[t.path.length - 1];
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.innerHTML = `<title>Traiectoria bilei: ${t.hit ? "intră" : "ratează"}</title>
    ${ticksX.map((v) => `<line x1="${X(v)}" x2="${X(v)}" y1="${pad.t}" y2="${h - pad.b}" class="sim-grid-line"/><text x="${X(v)}" y="${h - 8}" text-anchor="middle" class="sim-lab">${f(v, 1)}</text>`).join("")}
    ${ticksZ.map((v) => `<line x1="${pad.l}" x2="${w - pad.r}" y1="${Z(v)}" y2="${Z(v)}" class="sim-grid-line"/><text x="${pad.l - 6}" y="${Z(v) + 4}" text-anchor="end" class="sim-lab">${f(v, 1)}</text>`).join("")}
    <line x1="${X(-0.3)}" x2="${X(xmax)}" y1="${Z(0)}" y2="${Z(0)}" class="sim-axis"/>
    <rect x="${X(-0.17)}" y="${Z(0.38)}" width="${X(0.27) - X(-0.17)}" height="${Z(0) - Z(0.38)}" rx="3" class="sim-robot"><title>Robotul (440 mm, axa shooterului la x = 0)</title></rect>
    <line x1="${X(H.A.x)}" y1="${Z(H.A.z)}" x2="${X(H.B.x)}" y2="${Z(H.B.z)}" class="sim-hive"><title>Deschiderea CELL (HIVE)</title></line>
    <line x1="${X(H.A.x)}" y1="${Z(0)}" x2="${X(H.A.x)}" y2="${Z(H.A.z)}" class="sim-hive-post"/>
    <polyline points="${pts}" class="sim-traj ${t.hit ? "hit" : "miss"}"/>
    ${t.cross ? `<circle cx="${X(t.cross.x)}" cy="${Z(t.cross.z)}" r="${Math.max(3, ((p.ballD / 2) / zmax) * (h - pad.t - pad.b))}" class="sim-ball ${t.hit ? "hit" : "miss"}"/>` : `<circle cx="${X(end.x)}" cy="${Z(Math.max(0, end.z))}" r="4" class="sim-ball miss"/>`}
    <text x="${w - pad.r}" y="${h - 8}" text-anchor="end" class="sim-lab">m</text>`;
}
