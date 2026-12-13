"""Extend the BodyParts3D upper-body context with registered landmarks.

Download exactly the two inputs documented in web/BRAIN-CREDITS.txt.
From this checkout run python tools/prepare_manikin.py with NumPy installed.
The source units, origin and axes match tools/prepare_circulation.py.
"""
from collections import defaultdict
import hashlib
from pathlib import Path
import re
import struct
import zipfile

import numpy as np

from prepare_brain import ROOT, ZIP_SHA, TABLE_SHA, confirm, group, load_obj, reduce_mesh

# Cell widths in mm. Large bones can be coarser than fingers or vessels.
PARTS = {
    "axial": (4.9, {
        "sacrum", "hip bone", "xiphoid process", "scapula", "lumbar vertebra",
        *(f"{n} {t}" for n in ("ninth", "tenth", "eleventh", "twelfth") for t in ("rib", "thoracic vertebra")),
    }),
    "limbs": (4.8, {"femur", "fibula", "tibia", "patella", "humerus", "ulna", "radius"}),
    "digits": (3.0, {"metacarpal bone", "metatarsal bone", "carpal bone", "tarsal bone"}),
    "artery": (1.75, {
        "abdominal aorta", "renal artery", "common iliac artery", "external iliac artery",
        "axillary artery", "brachial artery", "radial artery", "ulnar artery", "femoral artery",
        "popliteal artery", "anterior tibial artery", "posterior tibial artery",
    }),
    "renal": (3.15, {"kidney"}),
    "liver": (4.7, {
        "caudate lobe of liver", "region of anterior sector of right liver (in-vivo)",
        "region of posterior sector of right liver (in-vivo)", "region of anterior sector of left liver (in-vivo)",
    }),
    "abdominal": (3.0, {"spleen", "stomach"}),
    "muscle": (7.8, {
        "zone of deltoid", "zone of quadriceps femoris", "short head of biceps brachii",
        "long head of biceps brachii", "head of triceps brachii", "brachioradialis",
        "extensor digitorum", "flexor carpi ulnaris", "flexor digitorum superficialis",
        "head of gastrocnemius", "soleus", "tibialis anterior", "fibularis longus",
        "sartorius", "gracilis", "semitendinosus", "semimembranosus", "gluteus medius",
        "gluteus maximus", "sternocleidomastoid", "latissimus dorsi", "external abdominal oblique",
    }),
}
FINGER = re.compile(r"(proximal|middle|distal) phalanx of (thumb|(index|middle|ring|little) finger|(big|second|third|fourth|little) toe)")


def main():
    archive = ROOT / "build/isa_BP3D_4.0_obj_99.zip"
    table = ROOT / "build/isa_element_parts.txt"
    confirm(archive, ZIP_SHA)
    confirm(table, TABLE_SHA)
    elements = defaultdict(set)
    brain = set()
    for line in table.read_text(encoding="utf-8").splitlines()[1:]:
        fma, name, element = line.split("\t")
        if group(int(fma[3:]), name) in {"left", "right", "cerebellum", "stem"}:
            brain.add(element)
        for kind, (_, names) in PARTS.items():
            if name in names or (kind == "digits" and FINGER.fullmatch(name)):
                elements[kind].add(element)
    out = bytearray(struct.pack("<4sI", b"MAN1", len(PARTS)))
    with zipfile.ZipFile(archive) as z:
        paths = {Path(n).stem: n for n in z.namelist() if n.endswith(".obj")}
        cortex = np.concatenate([load_obj(z, paths[e])[0] for e in sorted(brain)])
        center = (cortex.min(axis=0) + cortex.max(axis=0)) / 2
        for kind, (step, _) in PARTS.items():
            points, faces, count = [], [], 0
            for e in sorted(elements[kind]):
                p, tri = load_obj(z, paths[e])
                p, tri = reduce_mesh(p, tri, step)
                points.append((p - center)[:, [0, 2, 1]] * [1, 1, -1])
                faces.append(tri + count)
                count += len(p)
            v, tri = np.concatenate(points), np.concatenate(faces)
            q = np.rint(v * 16)
            if len(v) >= 65536 or np.abs(q).max() >= 32767 or tri.max() >= len(v):
                raise ValueError(kind)
            out += struct.pack("<12sII", kind.encode("ascii"), len(v), len(tri))
            out += q.astype("<i2").tobytes() + tri.astype("<u2").tobytes()
            print(kind, len(elements[kind]), len(v), len(tri), v.min(axis=0).round(), v.max(axis=0).round())
    print(len(out), hashlib.sha256(out).hexdigest())
    (ROOT / "web/body-atlas.bin").write_bytes(out)


if __name__ == "__main__":
    main()
