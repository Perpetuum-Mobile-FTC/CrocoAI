// Physics for the Simulări tab (docs/design-tehnic-3d.md §4). Pure: no DOM, no team data - the constants come from
// GET /api/tech/simulations (`constants`, each { value, unit, source, estimate? }), so node tests can import this file.
// Units: SI (m, kg, s, rad/s) unless the name says otherwise (rpm, deg).

const RPM = Math.PI / 30; // rpm -> rad/s

// { key: { value } } -> { key: value }
export function values(constants) {
  return Object.fromEntries(Object.entries(constants || {}).map(([k, c]) => [k, c.value]));
}

// ─── Shooter ───

// Ball exit speed: η · ω · r (surface speed of the 4 in wheel times the calibrated efficiency).
export function exitSpeed(rpm, C) {
  return C.fly_eta * rpm * RPM * C.fly_wheel_r;
}

// Exit elevation (deg) vs deflector angle (deg): linear through the simulated points (21° -> 56°, 25° -> 53°).
export function exitAngle(phi, C) {
  return C.theta_ref + C.theta_slope * (phi - C.phi_ref);
}

// Drag factor k = ρ Cd A / (2 m), so a = -k |v| v.
export function dragK(ballD, ballM, C) {
  return (0.5 * C.rho * C.cd * Math.PI * (ballD / 2) ** 2) / ballM;
}

// The CELL opening (2D, robot frame: x forward from the shooter axis, z up): lower edge A, direction t along the
// opening, normal n towards the robot (sim_tabel.py margine()).
export function hiveGeometry(d, C) {
  const a = (C.hive_tilt * Math.PI) / 180;
  const A = { x: d, z: C.hive_z };
  const t = { x: Math.cos(a), z: Math.sin(a) };
  const n = { x: -Math.sin(a), z: Math.cos(a) };
  return { A, t, n, len: C.hive_len, B: { x: A.x + t.x * C.hive_len, z: A.z + t.z * C.hive_len } };
}

// Flight with quadratic drag (explicit Euler, dt = 1 ms, as sim_tabel.py). Returns the path and, if the ball crosses
// the opening plane coming from the robot side, `c` = where along the opening (m from the lower edge) and
// `margin` = distance to the nearer edge minus the ball radius (>= 0 = hit).
export function trajectory({ rpm, phi, d, ballD, ballM }, C, { dt = 0.001, keepPath = true } = {}) {
  const v0 = exitSpeed(rpm, C);
  const theta = exitAngle(phi, C);
  const k = dragK(ballD, ballM, C);
  const H = hiveGeometry(d, C);
  const e = (theta * Math.PI) / 180;
  let x = 0, z = C.launch_z, u = v0 * Math.cos(e), w = v0 * Math.sin(e);
  const path = keepPath ? [{ x, z }] : null;
  let s0 = null, cross = null, apex = z, tFlight = 0;
  for (let i = 0; i < 5000; i++) {
    const s = (x - H.A.x) * H.n.x + (z - H.A.z) * H.n.z;
    if (s0 !== null && s0 > 0 && s <= 0) {
      const c = (x - H.A.x) * H.t.x + (z - H.A.z) * H.t.z;
      cross = { x, z, c, margin: Math.min(c, H.len - c) - ballD / 2, t: tFlight };
      break;
    }
    s0 = s;
    const v = Math.hypot(u, w);
    u -= k * v * u * dt;
    w -= (C.g + k * v * w) * dt;
    x += u * dt;
    z += w * dt;
    tFlight += dt;
    apex = Math.max(apex, z);
    if (keepPath && i % 10 === 0) path.push({ x, z });
    if (z < 0 || x > d + 2) break;
  }
  if (keepPath) path.push({ x, z });
  return { v0, theta, k, path, cross, hit: !!cross && cross.margin >= 0, apex, hive: H };
}

// rpm range (step 2) for which the ball goes in, with everything else fixed. null if none in [lo, hi].
export function hitWindow(params, C, lo = 1000, hi = 2600) {
  let min = null, max = null;
  for (let rpm = lo; rpm <= hi; rpm += 2) {
    if (trajectory({ ...params, rpm }, C, { keepPath: false }).hit) {
      if (min === null) min = rpm;
      max = rpm;
    } else if (min !== null) break;
  }
  return min === null ? null : { min, max };
}

// rpm that puts the ball centre in the middle of the opening (the target the calibration of η used).
export function centreRpm(params, C, lo = 1000, hi = 2600) {
  for (let rpm = lo; rpm <= hi; rpm += 2) {
    const t = trajectory({ ...params, rpm }, C, { keepPath: false });
    if (t.cross && t.cross.c >= C.hive_len / 2) return rpm;
  }
  return null;
}

// The team's calibrated rpm for a distance (linear between table rows, clamped at the ends).
export function tableRpm(rows, d) {
  const r = [...rows].sort((a, b) => a.d - b.d);
  if (d <= r[0].d) return r[0].rpm;
  if (d >= r[r.length - 1].d) return r[r.length - 1].rpm;
  const i = r.findIndex((x) => x.d >= d);
  const a = r[i - 1], b = r[i];
  return a.rpm + ((b.rpm - a.rpm) * (d - a.d)) / (b.d - a.d);
}

// ─── Drivetrain ───

// Forward driving with a linear torque-speed curve, limited by traction. η applies to speed and to force.
export function drivetrain({ eta, mass, mu }, C) {
  const wheelRpm = C.drive_motor_rpm / C.drive_ratio;
  const r = C.drive_wheel_d / 2;
  const vFree = wheelRpm * RPM * r * eta;
  const fMotor = (C.drive_motors * C.drive_stall_nm * C.drive_ratio * eta) / r;
  const fTraction = mu * mass * C.g;
  const f0 = Math.min(fMotor, fTraction);
  const force = (v) => Math.min(fMotor * Math.max(0, 1 - v / vFree), fTraction);
  // time to cover 1 m and 2 m from standstill (dt = 1 ms)
  let t = 0, x = 0, v = 0, t1 = null, t2 = null;
  const dt = 0.001;
  while ((t1 === null || t2 === null) && t < 20) {
    v += (force(v) / mass) * dt;
    x += v * dt;
    t += dt;
    if (t1 === null && x >= 1) t1 = t;
    if (t2 === null && x >= 2) t2 = t;
  }
  return { wheelRpm, r, vFree, fMotor, fTraction, f0, aMax: f0 / mass, tractionLimited: fTraction < fMotor, t1, t2, tau: (mass * vFree) / fMotor };
}

// ─── Intake / lift ───

// GT2 ratios -> axle speeds -> surface speeds; ball centre ≈ half the surface speed (rolls against a fixed wall).
export function intakeLift({ ballD }, C) {
  const axleRpm = (C.intake_motor_rpm * C.intake_z_motor) / C.intake_z_axle;
  const paddleV = axleRpm * RPM * C.paddle_r;
  const beltV = axleRpm * RPM * C.belt_pulley_r;
  const liftRpm = (C.intake_motor_rpm * C.lift_z_motor) / C.lift_z_roller;
  const liftV = liftRpm * RPM * C.gecko_r;
  const ballBelt = beltV / 2;
  const ballLift = liftV / 2;
  const slowest = Math.min(ballBelt, ballLift);
  return { axleRpm, paddleV, beltV, liftRpm, liftV, ballBelt, ballLift, throughput: slowest / ballD };
}
