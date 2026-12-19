"""Splits the robot's full STEP export into one small STEP per named product (part id), without loading the whole
model into OpenCASCADE (the ~450 MB file needs many GB of RAM there). Memory-light: an mmap + an id -> offset index.

    python split_step.py <robot.step> <out dir> part-id [part-id ...]

For a product P it keeps: the SHAPE_DEFINITION_REPRESENTATION of P and of every product below it (vendor
sub-assemblies), the NEXT_ASSEMBLY_USAGE_OCCURRENCE / CONTEXT_DEPENDENT_SHAPE_REPRESENTATION that place the children,
the SHAPE_REPRESENTATION_RELATIONSHIPs that hang off those representations, and everything they reference.
The link from the robot assembly to P is left out, so P is the only root of its file (in P's own frame).
"""
import mmap, os, re, sys
import numpy as np

ENT = re.compile(rb"(?m)^#(\d+) = ")
REF = re.compile(rb"#(\d+)")
SMALL = re.compile(rb"(?m)^#(\d+) = (PRODUCT|PRODUCT_DEFINITION_FORMATION(?:_WITH_SPECIFIED_SOURCE)?|PRODUCT_DEFINITION|"
                   rb"PRODUCT_DEFINITION_SHAPE|SHAPE_DEFINITION_REPRESENTATION|NEXT_ASSEMBLY_USAGE_OCCURRENCE|"
                   rb"CONTEXT_DEPENDENT_SHAPE_REPRESENTATION|SHAPE_REPRESENTATION_RELATIONSHIP)\(")


class Step:
    def __init__(self, path):
        self.f = open(path, "rb")
        self.mm = mmap.mmap(self.f.fileno(), 0, access=mmap.ACCESS_READ)
        self.data_at = self.mm.find(b"\nDATA;") + 1
        self.end_at = self.mm.find(b"\nENDSEC;", self.data_at)
        ids, offs = [], []
        for m in ENT.finditer(self.mm, self.data_at, self.end_at):
            ids.append(int(m.group(1)))
            offs.append(m.start())
        ids = np.array(ids, np.int64)
        offs = np.array(offs + [self.end_at + 1], np.int64)
        self.start = np.full(ids.max() + 1, -1, np.int64)
        self.stop = np.full(ids.max() + 1, -1, np.int64)
        self.start[ids] = offs[:-1]
        self.stop[ids] = offs[1:]
        self.small = {}
        for m in SMALL.finditer(self.mm, self.data_at, self.end_at):
            i = int(m.group(1))
            self.small[i] = (m.group(2).decode(), self.text(i))

    def text(self, i):
        return self.mm[self.start[i]:self.stop[i]]

    def refs(self, i):
        body = self.text(i)
        body = body[body.index(b"=") + 1:]
        return [int(x) for x in REF.findall(body)]


def products(step):
    """name -> product definition id; plus the relations needed to walk assemblies."""
    by_type = {}
    for i, (t, _) in step.small.items():
        by_type.setdefault(t, []).append(i)
    name = {}
    for i in by_type.get("PRODUCT", []):
        m = re.search(rb"PRODUCT\('((?:[^']|'')*)'", step.text(i))
        name[i] = m.group(1).decode("latin-1") if m else ""
    pdf_prod = {i: step.refs(i)[0] for t in ("PRODUCT_DEFINITION_FORMATION", "PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE") for i in by_type.get(t, [])}
    pd_name = {}
    for i in by_type.get("PRODUCT_DEFINITION", []):
        pdf = step.refs(i)[0]
        pd_name[i] = name.get(pdf_prod.get(pdf), "")
    pds_def = {i: step.refs(i)[0] for i in by_type.get("PRODUCT_DEFINITION_SHAPE", [])}
    sdr = [(i, step.refs(i)) for i in by_type.get("SHAPE_DEFINITION_REPRESENTATION", [])]
    nauo = [(i, step.refs(i)) for i in by_type.get("NEXT_ASSEMBLY_USAGE_OCCURRENCE", [])]   # refs: parent pd, child pd
    cdsr = [(i, step.refs(i)) for i in by_type.get("CONTEXT_DEPENDENT_SHAPE_REPRESENTATION", [])]  # refs: rel, pds
    srr = [(i, step.refs(i)) for i in by_type.get("SHAPE_REPRESENTATION_RELATIONSHIP", [])]
    return dict(pd_name=pd_name, pds_def=pds_def, sdr=sdr, nauo=nauo, cdsr=cdsr, srr=srr)


def extract(step, rel, pd, out_path):
    # the product and everything below it
    keep_pd, todo, child_links = {pd}, [pd], []
    while todo:
        p = todo.pop()
        for i, r in rel["nauo"]:
            if r[0] == p:
                child_links.append(i)
                if r[1] not in keep_pd:
                    keep_pd.add(r[1]); todo.append(r[1])
    link_set = set(child_links)
    roots = [i for i, r in rel["sdr"] if rel["pds_def"].get(r[0]) in keep_pd] + child_links
    roots += [i for i, r in rel["cdsr"] if rel["pds_def"].get(r[1]) in link_set]
    seen = set()

    def close(start):
        stack = list(start)
        while stack:
            i = stack.pop()
            if i in seen:
                continue
            seen.add(i)
            stack.extend(j for j in step.refs(i) if j not in seen)

    close(roots)
    while True:   # representation relationships point at the representations, not the other way round
        extra = [i for i, r in rel["srr"] if i not in seen and any(j in seen for j in r)]
        if not extra:
            break
        close(extra)
    with open(out_path, "wb") as f:
        f.write(step.mm[:step.data_at])   # ISO header + HEADER section; data_at points at "DATA;"
        f.write(b"DATA;\n")
        for i in sorted(seen):
            f.write(step.text(i).rstrip() + b"\n")
        f.write(b"ENDSEC;\nEND-ISO-10303-21;\n")
    return len(seen)


def split(step_path, out_dir, wanted):
    os.makedirs(out_dir, exist_ok=True)
    print(f"indexing {step_path} ...", flush=True)
    step = Step(step_path)
    rel = products(step)
    by_name = {}
    for pd, n in rel["pd_name"].items():
        by_name.setdefault(n, pd)
    written = {}
    for part in wanted:
        if part not in by_name:
            continue
        out = os.path.join(out_dir, f"{part}.step")
        n = extract(step, rel, by_name[part], out)
        written[part] = out
        print(f"  {part}: {n} entities", flush=True)
    return written


if __name__ == "__main__":
    split(sys.argv[1], sys.argv[2], sys.argv[3:])
