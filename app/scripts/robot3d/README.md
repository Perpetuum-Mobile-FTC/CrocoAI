# Robot 3D assets (Tehnic → Robot 3D)

Generates `app/assets/robot3d/` from the robot's CAD project: one GLB per subsystem, `manifest.json`
(subsystems, per-part metadata and quantities) and a copy of `simulare.mp4`. Design: `docs/design-tehnic-3d.md`.
`simulations.json` in the same folder is hand-written (physics constants with sources) and is **not** touched here.

The files are **committed** (deploy = `git pull`, the server has neither CadQuery nor the STEP). Regenerate only when
the robot changes, then commit the new files.

## Inputs
- CAD project (read-only): `~/Claude/proiecte-3d/robot-ftc-2026-v5/` — `project.json` (placements), `parts/*/meta.json`
  (name, kind, material, vendor, sku), `parts/*/part.py` (fallback geometry), `build/simulare.mp4`.
- Full STEP export of the robot (every part is a named product, incl. vendor geometry of bought parts), unzipped:
  `~/Downloads/Robot-FTC-2026-Perpetuum-v6.1.step.zip` → `Robot-FTC-2026-Perpetuum-v6.1.step` (~450 MB).

## Run
```bash
cd app/scripts/robot3d
python3.12 -m venv .venv && .venv/bin/pip install cadquery fast-simplification numpy   # once (.venv is gitignored)
.venv/bin/python export.py --step /path/to/Robot-FTC-2026-Perpetuum-v6.1.step \
    [--project ~/Claude/proiecte-3d/robot-ftc-2026-v5] [--version v6.1] [--lin 0.4 --ang 0.5]
```
1. `split_step.py` cuts the big STEP into one small STEP per part (`.cache/step/`) with an mmap index — loading the
   whole file in OpenCASCADE needs many GB of RAM and thrashes a 16 GB laptop.
2. Each part is tessellated once in its own frame (`--lin` mm / `--ang` rad), cached in `.cache/<part>.npz`
   (delete `.cache/` after a CAD change), welded and decimated to a per-size triangle budget (`budget_for`).
   No STEP product → `part.py` via CadQuery → else a 20 mm box (`approx: true` in the manifest).
3. Placements from `project.json` are applied as GLB node matrices (`world = R·local + pos`, `R = Rz·Ry·Rx`,
   `rot` in degrees, as `vedere.py`). Node name = `<part id>~<n>`; meshes are shared between placements.
   Units mm, Z up; no normals or materials (the viewer computes flat shading and colours).
4. Subsystem of each placement: `subsystem_of()` in `export.py` (table in the design doc). A new part id without a
   rule stops the export with an error.

Budget: < 15 MB for all GLBs + video (checked by `test/tehnic.test.js`).

## three.js
`vendor-three.sh [version]` rebuilds `public/vendor/three/three-bundle.min.js` (three + GLTFLoader + OrbitControls in
one ES module, from `three-entry.js`). Needed because the addons import the bare name `three` and an inline import map
is blocked by CSP `script-src 'self'`. Add new three.js classes to `three-entry.js` before using them in the viewer.
