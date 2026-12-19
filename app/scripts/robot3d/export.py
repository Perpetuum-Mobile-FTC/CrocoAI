"""Robot 3D asset pipeline (docs/design-tehnic-3d.md §2). See README.md next to this file.

Reads the CAD project (project.json placements + parts/*/meta.json) and the full STEP export of the robot, tessellates
each part once in its local frame, decimates it, and writes one GLB per subsystem (one node per placement, meshes
shared between placements of the same part) + manifest.json into app/assets/robot3d/.

    .venv/bin/python export.py --project ~/Claude/proiecte-3d/robot-ftc-2026-v5 \
        --step ~/Downloads/Robot-FTC-2026-Perpetuum-v6.1.step [--out ../../assets/robot3d]

Placement convention (gen_project.py / vedere.py): world = R @ local + pos, pos in mm,
R = euler_matrix(*radians(rot), axes="sxyz") = Rz(rz) @ Ry(ry) @ Rx(rx).
"""
import argparse, datetime, json, math, os, shutil, struct, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

# ─── Subsystems (first matching rule wins; a rule is (prefix or exact id, optional predicate on the placement)) ───
SUBSYSTEMS = [
    ("sasiu", "Șasiu & drive", "#8a94a6", True),
    ("intake", "Intake", "#3fb27f", True),
    ("lift", "Lift & canal", "#e0a030", True),
    ("shooter", "Shooter & deflector", "#e0533d", True),
    ("electronica", "Electronică", "#4a8fe0", True),
    ("odometrie", "Odometrie", "#b06ad8", True),
    ("bile", "Bile POLLEN (nu fac parte din robot)", "#f2d43d", False),
]


def subsystem_of(part, pos):
    x, y, z = pos
    exact = {
        # chassis & drive
        "cnc-placa-laterala": "sasiu", "cnc-placa-exterioara": "sasiu", "cnc-placa-jos": "sasiu", "cnc-placa-sus": "sasiu",
        "cnc-traversa": "sasiu", "cnc-suport-motor": "sasiu", "gb-motor-1150": "sasiu", "gb-bevel-2-1": "sasiu",
        "gb-mecanum-104": "sasiu", "gb-hyper-hub": "sasiu", "gb-ax-rex-83": "sasiu", "gb-distantier-44": "sasiu",
        "gb-distantier-60": "sasiu", "gb-distantier-06": "sasiu", "gb-bloc-1-2": "sasiu", "p-placuta-numar": "sasiu",
        # intake (axles, GT2 belts and pulleys of the intake, TPU paddles, motor + its bracket)
        "gb-ax-rex-432": "intake", "curea-gt2-intake": "intake", "curea-gt2-intake-motor": "intake",
        "p-fulie-gt2-20": "intake", "p-fulie-gt2-32": "intake",
        # lift & channel (incl. the channel round belts on their pulleys, and the ball guides)
        "p-magazie": "lift", "gb-gecko-48": "lift", "gb-ax-rex-104": "lift", "gb-ax-rex-116": "lift", "gb-ax-rex-52": "lift",
        "gb-pinion-08-30": "lift", "gb-fulie-gt2-20": "lift", "p-fulie-gt2-30": "lift", "curea-rotunda-canal": "lift",
        "p-fulie-banda": "lift", "p-fulie-banda-libera": "lift",
        # shooter & deflector
        "am-stealth-4": "shooter", "am-volant-4": "shooter", "p-bucsa-hex-31": "shooter", "gb-ax-rex-72": "shooter",
        "gb-pinion-08-20": "shooter", "gb-pinion-08-40": "shooter", "gb-motor-6000": "shooter", "cnc-placa-deflector": "shooter",
        "gb-distantier-rex-88": "shooter", "gb-distantier-20": "shooter", "gb-distantier-32": "shooter", "gb-bloc-1-1": "shooter",
        "gb-axon-max": "shooter",
        # electronics
        "rev-control-hub": "electronica", "rev-expansion-hub": "electronica", "gb-baterie": "electronica",
        "p-suport-baterie": "electronica", "gb-pdb-xt30": "electronica", "gb-servo-injector": "electronica",
        "gb-floodgate": "electronica", "rev-color-v3": "electronica", "gb-led-rgb": "electronica",
        # odometry
        "gb-pinpoint-v2": "odometrie", "gb-odometrie-swingarm": "odometrie",
        "bila-polen": "bile",
    }
    if part in exact:
        return exact[part]
    prefixes = [("p-intake-", "intake"), ("p-lift-", "lift"), ("curea-gt2-lift", "lift"), ("p-ghidaj-", "lift"),
                ("cnc-shooter-", "shooter"), ("p-deflector", "shooter"), ("p-gate-", "shooter"), ("p-aparatoare-", "shooter"),
                ("p-pod-", "odometrie")]
    for p, s in prefixes:
        if part.startswith(p):
            return s
    # parts shared by several mechanisms: decided by where they sit (robot frame, mm)
    if part == "gb-motor-1620":
        return "intake" if x > 0 else "lift"
    if part == "gb-rulment-8rex":
        if abs(z - 52) < 1:
            return "sasiu"            # wheel axles
        if abs(z - 178) < 1:
            return "shooter"          # flywheel axles
        if abs(abs(y) - 213) < 1:
            return "intake"           # intake axles in the outer plates
        return "lift"                 # lift rollers, curve rollers, intermediate axle
    raise SystemExit(f"export.py: no subsystem for part {part!r} - add it to subsystem_of()")


KIND_LABEL = {"bought": "cumpărată", "cnc": "CNC", "printed": "printată"}


def euler_sxyz(rot_deg):
    rx, ry, rz = (math.radians(a) for a in rot_deg)
    cx, sx, cy, sy, cz, sz = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry), math.cos(rz), math.sin(rz)
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return Rz @ Ry @ Rx


# ─── Geometry: STEP (all parts, incl. vendor geometry) with part.py / box fallbacks ───

def mesh_from_shape(shape, lin, ang):
    from OCP.BRepMesh import BRepMesh_IncrementalMesh
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
    from OCP.BRep import BRep_Tool
    from OCP.TopLoc import TopLoc_Location
    from OCP.TopoDS import TopoDS
    BRepMesh_IncrementalMesh(shape, lin, False, ang, True)
    V, F, n = [], [], 0
    exp = TopExp_Explorer(shape, TopAbs_FACE)
    while exp.More():
        face = TopoDS.Face_s(exp.Current())
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is not None:
            trsf = loc.Transformation()
            pts = np.array([[p.X(), p.Y(), p.Z()] for p in (tri.Node(i).Transformed(trsf) for i in range(1, tri.NbNodes() + 1))])
            tris = np.array([tri.Triangle(i).Get() for i in range(1, tri.NbTriangles() + 1)]) - 1
            if face.Orientation() == TopAbs_REVERSED:
                tris = tris[:, [0, 2, 1]]
            V.append(pts)
            F.append(tris + n)
            n += len(pts)
        exp.Next()
    if not V:
        return None
    return np.vstack(V).astype(np.float64), np.vstack(F).astype(np.int64)


def step_shape(path):
    """The single root shape of a per-part STEP written by split_step.py (in the part's own frame)."""
    from OCP.STEPControl import STEPControl_Reader
    from OCP.IFSelect import IFSelect_RetDone
    r = STEPControl_Reader()
    if r.ReadFile(path) != IFSelect_RetDone:
        return None
    r.TransferRoots()
    return r.OneShape()


def part_py_shape(project, part):
    import cadquery as cq  # noqa: F401  (part.py imports it itself)
    src = os.path.join(project, "parts", part, "part.py")
    ns = {"__file__": src}
    cwd = os.getcwd()
    os.chdir(os.path.dirname(src))
    try:
        exec(compile(open(src).read(), src, "exec"), ns)
    finally:
        os.chdir(cwd)
    res = ns["result"]
    return res.val().wrapped if hasattr(res, "val") else res.wrapped


def box_mesh(size=(20, 20, 20)):
    sx, sy, sz = (s / 2 for s in size)
    V = np.array([[x, y, z] for x in (-sx, sx) for y in (-sy, sy) for z in (-sz, sz)], float)
    F = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])
    return V, F


def weld(V, F, tol=1e-3):
    q = np.round(V / tol).astype(np.int64)
    _, idx, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    F2 = inv.reshape(-1)[F]
    keep = (F2[:, 0] != F2[:, 1]) & (F2[:, 1] != F2[:, 2]) & (F2[:, 0] != F2[:, 2])
    return V[idx], F2[keep]


def decimate(V, F, budget):
    if len(F) <= budget:
        return V, F
    import fast_simplification
    V2, F2 = fast_simplification.simplify(V.astype(np.float32), F.astype(np.int32), target_reduction=1 - budget / len(F))
    return np.asarray(V2, np.float64), np.asarray(F2, np.int64)


def budget_for(part, V):
    """Triangle budget per part: big CNC plates keep their holes, small hardware gets few triangles."""
    diag = float(np.linalg.norm(V.max(0) - V.min(0))) if len(V) else 0
    if part.startswith("cnc-placa") or part in ("p-magazie", "p-lift-tub"):
        return 24000
    if diag > 150:
        return 12000
    if diag > 60:
        return 5000
    if diag > 25:
        return 1800
    return 500


# ─── GLB writer (positions + indices only; the viewer colours and shades) ───

def write_glb(path, meshes, nodes):
    """meshes: [(name, V float32 (n,3), F (m,3))]; nodes: [(name, mesh index, 4x4 matrix)]"""
    blob = bytearray()
    views, accessors, gmeshes = [], [], []

    def add_view(data, target):
        while len(blob) % 4:
            blob.append(0)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target})
        blob.extend(data)
        return len(views) - 1

    for name, V, F in meshes:
        V = np.ascontiguousarray(V, np.float32)
        small = len(V) < 65536
        I = np.ascontiguousarray(F.reshape(-1), np.uint16 if small else np.uint32)
        pv = add_view(V.tobytes(), 34962)
        accessors.append({"bufferView": pv, "componentType": 5126, "count": len(V), "type": "VEC3",
                          "min": V.min(0).tolist(), "max": V.max(0).tolist()})
        iv = add_view(I.tobytes(), 34963)
        accessors.append({"bufferView": iv, "componentType": 5123 if small else 5125, "count": len(I), "type": "SCALAR"})
        gmeshes.append({"name": name, "primitives": [{"attributes": {"POSITION": len(accessors) - 2}, "indices": len(accessors) - 1, "mode": 4}]})
    gnodes = []
    for name, mi, M in nodes:
        n = {"name": name, "mesh": mi}
        if not np.allclose(M, np.eye(4)):
            n["matrix"] = [float(round(v, 6)) for v in np.asarray(M).T.reshape(-1)]  # column-major
        gnodes.append(n)
    while len(blob) % 4:
        blob.append(0)
    gltf = {"asset": {"version": "2.0", "generator": "CrocoAI scripts/robot3d/export.py"},
            "scene": 0, "scenes": [{"nodes": list(range(len(gnodes)))}], "nodes": gnodes, "meshes": gmeshes,
            "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
    js = json.dumps(gltf, separators=(",", ":")).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, total))
        f.write(struct.pack("<I4s", len(js), b"JSON")); f.write(js)
        f.write(struct.pack("<I4s", len(blob), b"BIN\x00")); f.write(bytes(blob))
    return total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", default=os.path.expanduser("~/Claude/proiecte-3d/robot-ftc-2026-v5"))
    ap.add_argument("--step", default=os.path.expanduser("~/Downloads/Robot-FTC-2026-Perpetuum-v6.1.step"))
    ap.add_argument("--out", default=os.path.join(HERE, "..", "..", "assets", "robot3d"))
    ap.add_argument("--cache", default=os.path.join(HERE, ".cache"))
    ap.add_argument("--lin", type=float, default=0.4, help="linear tessellation deflection (mm)")
    ap.add_argument("--ang", type=float, default=0.5, help="angular tessellation deflection (rad)")
    ap.add_argument("--version", default="v6.1")
    a = ap.parse_args()
    out = os.path.abspath(a.out)
    os.makedirs(out, exist_ok=True)
    os.makedirs(a.cache, exist_ok=True)

    proj = json.load(open(os.path.join(a.project, "project.json")))
    P = proj["placements"]
    ids = sorted({p["part"] for p in P})

    # 1. raw tessellation per part, cached (the STEP takes minutes to read)
    raw, source = {}, {}
    missing = [i for i in ids if not os.path.exists(os.path.join(a.cache, f"{i}.npz"))]
    split = {}
    if missing and os.path.exists(a.step):
        from split_step import split as split_step
        split = split_step(a.step, os.path.join(a.cache, "step"), missing)
    for part in ids:
        cf = os.path.join(a.cache, f"{part}.npz")
        if os.path.exists(cf):
            z = np.load(cf, allow_pickle=False)
            raw[part], source[part] = (z["V"], z["F"]), str(z["src"])
            continue
        m, src = None, None
        if part in split:
            shape = step_shape(split[part])
            m, src = (mesh_from_shape(shape, a.lin, a.ang) if shape is not None else None), "step"
        if m is None and os.path.exists(os.path.join(a.project, "parts", part, "part.py")):
            m, src = mesh_from_shape(part_py_shape(a.project, part), a.lin, a.ang), "part.py"
        if m is None:
            m, src = box_mesh(), "approx"
            print(f"  ! {part}: no geometry, using a 20 mm box", flush=True)
        raw[part], source[part] = m, src
        np.savez_compressed(cf, V=m[0], F=m[1], src=src)
        print(f"  {part}: {len(m[1])} triangles ({src})", flush=True)

    # 2. weld + decimate
    mesh = {}
    for part in ids:
        V, F = weld(*raw[part])
        V, F = decimate(V, F, budget_for(part, V))
        mesh[part] = (V, F)

    # 3. metadata
    meta = {}
    for part in ids:
        mf = os.path.join(a.project, "parts", part, "meta.json")
        m = json.load(open(mf)) if os.path.exists(mf) else {}
        if part == "bila-polen":
            m = {"name": "Bilă POLLEN (~71 mm, polietilenă)", "kind": "bought", "vendor": "AndyMark", "sku": "am-5851",
                 "note": "Element de joc, nu face parte din robot."}
        meta[part] = {"name": m.get("name") or part, "kind": m.get("kind"), "kind_label": KIND_LABEL.get(m.get("kind"), m.get("kind")),
                      "material": m.get("material"), "vendor": m.get("vendor"), "sku": m.get("sku"), "note": m.get("note"),
                      "quantity": 0, "by_subsystem": {}, "approx": source[part] == "approx", "geometry": source[part]}

    # 4. one GLB per subsystem
    groups = {k: [] for k, *_ in SUBSYSTEMS}
    seen = {}
    for p in P:
        s = subsystem_of(p["part"], p["pos"])
        n = seen[p["part"]] = seen.get(p["part"], 0) + 1
        M = np.eye(4); M[:3, :3] = euler_sxyz(p["rot"]); M[:3, 3] = p["pos"]
        groups[s].append((p["part"], n, M))
        meta[p["part"]]["quantity"] += 1
        meta[p["part"]]["by_subsystem"][s] = meta[p["part"]]["by_subsystem"].get(s, 0) + 1

    subsystems, lo, hi = [], np.full(3, np.inf), np.full(3, -np.inf)
    for key, label, color, visible in SUBSYSTEMS:
        items = groups[key]
        if not items:
            continue
        parts = sorted({i[0] for i in items})
        mi = {pt: k for k, pt in enumerate(parts)}
        nodes = [(f"{pt}~{n}", mi[pt], M) for pt, n, M in items]
        fname = f"robot-{key}.glb"
        size = write_glb(os.path.join(out, fname), [(pt, *mesh[pt]) for pt in parts], nodes)
        tris = sum(len(mesh[pt][1]) for pt, _, _ in items)
        if key != "bile":
            for pt, _, M in items:
                W = mesh[pt][0] @ M[:3, :3].T + M[:3, 3]
                lo, hi = np.minimum(lo, W.min(0)), np.maximum(hi, W.max(0))
        subsystems.append({"key": key, "label": label, "color": color, "file": fname, "bytes": size,
                           "triangles": tris, "unique_triangles": sum(len(mesh[pt][1]) for pt in parts),
                           "placements": len(items), "default_visible": visible})
        print(f"{fname}: {size / 1e6:.2f} MB, {len(items)} placements, {tris} triangles rendered", flush=True)

    video = None
    mp4 = os.path.join(a.project, "build", "simulare.mp4")
    if os.path.exists(mp4):
        shutil.copyfile(mp4, os.path.join(out, "simulare.mp4"))
        video = {"file": "simulare.mp4", "bytes": os.path.getsize(mp4)}

    manifest = {
        "version": a.version,
        "name": proj.get("name"),
        "source": "CAD robot-ftc-2026-v5 (project.json + STEP export), generated by app/scripts/robot3d/export.py",
        "generated_at": datetime.date.today().isoformat(),
        "units": "mm", "up": "z",
        "gabarit": {"x": 440, "y": 435, "z": 380, "limit": 457, "source": "memory/overview.md (R102/R105)"},
        "bbox": {"min": [round(float(v), 1) for v in lo], "max": [round(float(v), 1) for v in hi]},
        "subsystems": subsystems,
        "parts": meta,
        "video": video,
    }
    json.dump(manifest, open(os.path.join(out, "manifest.json"), "w"), ensure_ascii=False, indent=1)
    total = sum(s["bytes"] for s in subsystems) + (video["bytes"] if video else 0)
    print(f"total {total / 1e6:.2f} MB -> {out}")


if __name__ == "__main__":
    sys.exit(main())
