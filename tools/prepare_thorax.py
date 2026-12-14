"""Pack registered reference geometry for the continuity monitor.

Run from the checkout, with NumPy and the same two BodyParts3D v4.0 inputs
as tools/prepare_brain.py. See web/BRAIN-CREDITS.txt for attribution.
"""
from contextlib import contextmanager
import hashlib
from itertools import product
import struct
from pathlib import Path
from zipfile import ZipFile

import numpy as np

from prepare_brain import ROOT, ZIP_SHA, TABLE_SHA, confirm, group, load_obj, reduce_mesh


LAYERS = (
    ("ribs", 2.85, ("rib", "costal cartilage", "manubrium", "body of sternum", "xiphoid process")),
    ("support", 3.8, ("thoracic vertebra", "cervical vertebra", "clavicle", "scapula", "humerus")),
    ("intercostal", 3.25, ("external intercostal muscle",)),
    ("muscle", 3.9, ("serratus anterior", "clavicular part of pectoralis major",
                     "abdominal part of pectoralis major", "sternocostal part of pectoralis major",
                     "pectoralis minor", "sternocleidomastoid", "descending part of trapezius",
                     "transverse part of trapezius", "ascending part of trapezius")),
    ("diaphragm", 2.5, ("diaphragm",)),
)


PULMONARY = (
    ("airways", 0, ("segment of tracheobronchial tree",)),
    ("arteries", 0, ("pulmonary artery", "pulmonary arterial trunk")),
    ("veins", 0, ("pulmonary vein", "pulmonary venous tree organ", "trunk of pulmonary vein")),
)


def ambient_light(coords, triangles):
    """Approximate ambient light through the three layers in 26 directions.

    Orthographic depth maps sample both vertices and triangle centres. Smooth
    the integer hit counts only along connected edges, never across branches.
    This is a fixed material tint, independent of the signal amplitudes.
    """
    v = np.rint(np.concatenate(coords) * 16).astype(np.int32)
    f = np.concatenate(triangles)
    cloud = np.vstack((v, v[f].sum(axis=1) // 3)).astype(np.int32)
    hits = np.zeros(len(v), dtype=np.int32)
    for direction in product((-1, 0, 1), repeat=3):
        d = np.array(direction, dtype=np.int32)
        if not d.any():
            continue
        up = [1, 0, 0] if direction[0] == 0 else [0, 1, 0]
        u = np.cross(d, up).astype(np.int32)
        w = np.cross(d, u)
        x, y, depth = (cloud @ e for e in (u, w, d))
        a, b, gap = [round(16 * 2.25 * np.linalg.norm(e)) for e in (u, w, d)]
        for shift in (0, 1):
            i = (x - x.min() + shift * (a // 2)) // a
            j = (y - y.min() + shift * (b // 2)) // b
            key = i + j * (i.max() + 1)
            highest = np.full(key.max() + 1, depth.min(), dtype=np.int32)
            np.maximum.at(highest, key, depth)
            hits += (highest[key[:len(v)]] - depth[:len(v)]) < gap
    start = f.ravel()
    end = np.roll(f, 1, axis=1).ravel()
    edges, neighbours = np.r_[start, end], np.r_[end, start]
    count = np.bincount(edges, minlength=len(v))
    light = hits * 255 // 52
    for _ in range(3):
        total = np.bincount(edges, weights=light[neighbours], minlength=len(v)).astype(np.int64)
        light = (total + 4 * light) // (4 + count)
    return light.astype("u1").tobytes()


def pack(z, lookup, paths, center, layers, magic, output):
    data = bytearray(struct.pack("<4sI", magic, len(layers)))
    vertices, triangles, base = [], [], 0
    for kind, resolution, names in layers:
        items = set().union(*(lookup[n] for n in names))
        coords, indices, offset = [], [], 0
        for item in sorted(items):
            v, f = load_obj(z, paths[item])
            if resolution:
                v, f = reduce_mesh(v, f, resolution)
            p = (v - center)[:, [0, 2, 1]] * [1, 1, -1]
            # Two artery elements in this release lie below the entire
            # bronchial tree. Exclude them instead of moving them into it.
            if kind == "arteries" and p[:, 1].max() < -435:
                continue
            a, b, c = p[f].transpose(1, 0, 2)
            if (np.cross(b - a, c - a) * (a - p.mean(axis=0))).sum() < 0:
                f = f[:, [0, 2, 1]]
            coords.append(p)
            indices.append(f + offset)
            offset += len(v)
        v, f = np.concatenate(coords), np.concatenate(indices)
        if len(v) >= 65536 or abs(v).max() >= 2048:
            raise ValueError(f"{kind} exceeds the atlas format with {len(v)} vertices.")
        data.extend(struct.pack("<12sII", kind.encode("ascii"), len(v), len(f)))
        data.extend(np.rint(v * 16).astype("<i2").tobytes())
        data.extend(f.astype("<u2").tobytes())
        if layers is PULMONARY:
            vertices.append(v)
            triangles.append(f + base)
            base += len(v)
        print(kind, len(coords), len(v), len(f), v.min(axis=0).round(), v.max(axis=0).round())
    if vertices:
        data.extend(ambient_light(vertices, triangles))
    (ROOT / "web" / output).write_bytes(data)
    print(output, len(data), hashlib.sha256(data).hexdigest())


@contextmanager
def reference_atlas():
    """Pin the inputs and coordinate origin shared by both 3D and projection views."""
    archive = ROOT / "build/isa_BP3D_4.0_obj_99.zip"
    table = ROOT / "build/isa_element_parts.txt"
    confirm(archive, ZIP_SHA)
    confirm(table, TABLE_SHA)
    lookup, brain = {}, set()
    for line in table.read_text(encoding="utf-8").splitlines()[1:]:
        fma, name, element = line.split("\t")
        lookup.setdefault(name, set()).add(element)
        if group(int(fma[3:]), name) in {"left", "right", "cerebellum", "stem"}:
            brain.add(element)
    with ZipFile(archive) as z:
        paths = {Path(n).stem: n for n in z.namelist() if n.endswith(".obj")}
        cortex = np.concatenate([load_obj(z, paths[e])[0] for e in sorted(brain)])
        center = (cortex.min(axis=0) + cortex.max(axis=0)) / 2
        yield z, lookup, paths, center


def main():
    with reference_atlas() as (z, lookup, paths, center):
        pack(z, lookup, paths, center, LAYERS, b"RIB1", "thorax.bin")
        pack(z, lookup, paths, center, PULMONARY, b"PUL2", "pulmonary.bin")


if __name__ == "__main__":
    main()
