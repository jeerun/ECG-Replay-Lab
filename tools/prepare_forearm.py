"""Build the isolated wrist surface in the sensor lab's millimetre frame.

Uses the two pinned BodyParts3D v4.0 inputs listed in web/BRAIN-CREDITS.txt.
Run python tools/prepare_forearm.py with NumPy installed. The only exported
component is the hand and forearm near the virtual packet display.
"""
import hashlib
from pathlib import Path
import struct
import zipfile

import numpy as np

from prepare_brain import ROOT, ZIP_SHA, TABLE_SHA, confirm, group, load_obj


def registered_skin():
    archive = ROOT / "build/isa_BP3D_4.0_obj_99.zip"
    table = ROOT / "build/isa_element_parts.txt"
    confirm(archive, ZIP_SHA)
    confirm(table, TABLE_SHA)
    brain, skin = set(), set()
    for line in table.read_text(encoding="utf8").splitlines()[1:]:
        fma, name, element = line.split("\t")
        if group(int(fma[3:]), name) in {"left", "right", "cerebellum", "stem"}:
            brain.add(element)
        if name == "skin":
            skin.add(element)
    if skin != {"FJ2810"}:
        raise ValueError("Unexpected skin element")
    with zipfile.ZipFile(archive) as z:
        paths = {Path(n).stem: n for n in z.namelist() if n.endswith(".obj")}
        cortex = np.concatenate([load_obj(z, paths[e])[0] for e in sorted(brain)])
        center = (cortex.min(axis=0) + cortex.max(axis=0)) / 2
        v, tri = load_obj(z, paths["FJ2810"])
        return (v - center)[:, [0, 2, 1]] * [1, 1, -1], tri


def forearm(vertices, faces):
    x, y, _ = vertices.T
    bounds = (x > 135) & (y < -482) & (y > -960)
    faces = faces[bounds[faces].all(axis=1)]
    connected = {}
    for a, b, c in faces:
        connected.setdefault(a, set()).update((b, c))
        connected.setdefault(b, set()).update((a, c))
        connected.setdefault(c, set()).update((a, b))
    seed = min(connected, key=lambda k: np.linalg.norm(vertices[k] - [255, -705, 58]))
    todo, keep = [seed], {seed}
    while todo:
        new = connected[todo.pop()] - keep
        keep.update(new)
        todo.extend(new)
    ids = sorted(keep)
    inside = np.full(len(vertices), -1, dtype=np.int32)
    inside[ids] = np.arange(len(ids))
    selected = inside[faces]
    return vertices[ids], selected[(selected >= 0).all(axis=1)]


def main():
    v, tri = forearm(*registered_skin())
    if len(v) != 5303 or len(tri) != 10519 or v[:, 0].min() < 165 or v[:, 1].max() > -482:
        raise ValueError("Unexpected hand and forearm crop")
    # This connected surface from FJ2810 faces inward. Reverse its winding
    # once so both renderers light the outside. Positions stay registered.
    tri = tri[:, [0, 2, 1]]
    header = struct.pack("<4sII", b"ARM1", len(v), len(tri))
    data = header + np.rint(v * 16).astype("<i2").tobytes() + tri.astype("<u2").tobytes()
    (ROOT / "web/forearm.bin").write_bytes(data)
    print(len(data), hashlib.sha256(data).hexdigest())


if __name__ == "__main__":
    main()
