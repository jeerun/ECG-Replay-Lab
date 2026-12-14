"""Prepare an integer CRD1 mesh from registered anatomy. Requires NumPy.

Run from the repository root with the same two pinned BodyParts3D inputs as
prepare_thorax.py. The lung fit also uses the three bundled geometry files.
The mesh is a local intermediate, never a patient scan.
"""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import struct
import subprocess

import numpy as np

if __package__:
    from .prepare_thorax import ROOT, LAYERS, reference_atlas, load_obj
else:
    from prepare_thorax import ROOT, LAYERS, reference_atlas, load_obj

MESH = ROOT / "build/projection-mesh.bin"
PATH, ENVELOPE, CORTEX = range(3)
PITCH = .72


def smooth(x, lo, hi):
    a = np.clip((x-lo)/(hi-lo), 0, 1)
    return a*a*(3-2*a)


def pulmonary():
    raw = subprocess.run(["node", "tools/projection_geometry.mjs"], cwd=ROOT, check=True,
                         stdout=subprocess.PIPE, timeout=60).stdout
    stream = BytesIO(raw)
    for _ in range(8):
        n, t = struct.unpack("<II", stream.read(8))
        a = np.frombuffer(stream.read(48*n), "<f8").reshape(n, 6)
        f = np.frombuffer(stream.read(t*12), "<u4").reshape(t, 3)
        yield a[:, :3], f, a[:, 3:]
    if stream.read(1):
        raise ValueError("Trailing bytes in pulmonary geometry.")


def quantize(p, d, motion):
    """One vertex and a displacement. x,y in 1/32 pixels. z in 1/16 mm."""
    x, y, z = p.T
    if motion == "rib":
        wall = smooth(z, -60, 47)
        w = smooth(-y, 134, 325)*(1-smooth(-y, 455, 540))*(.23+.77*wall)
        d = np.column_stack([.03*x*w, 6.2*w*wall, 6.8*w*wall])
    elif motion == "beat":
        w = (1.-smooth(y, -347, -240))*.077
        d = np.column_stack([-(x-12)*w, (-248-y)*w, -(z-36)*w])
    elif motion == "breath":
        w = 1.-smooth(y, -361, -245)
        d = np.column_stack([x*.025*w, -11*w*(1-smooth(-y, 390, 472)), z*.02*w])
    conv = np.array([32/PITCH, -32/PITCH, 16.0])
    a = (p+[256*PITCH, 106, 256])*conv
    b = d*conv
    # Same (mL - 140) / 350 deformation driver as the perspective view.
    # The browser selects positions from 0 to 380 mL for each side.
    if motion in ("rib", "breath", "lobes"):
        a = a-b*.4
        b = b*(380/350)
    q = np.rint(np.hstack([a, b]))
    if not (np.max(np.abs(q)) <= 32767 and q[:, 2].min() > 1024
            and q[:, 2].max() < 9600 and np.max(np.abs(q[:, 5])) <= 1000):
        raise ValueError("Vertex outside projection bounds.")
    return q.astype("<i2")


def layer(mode, scale, sources, motion=None, steps=1):
    pos, indices, n = [], [], 0
    for p, f, m in sources:
        box = p[f]
        # Discard remote triangles with a margin for movement. Preserve winding.
        valid = ((box[:, :, 1].min(1) <= -92) & (box[:, :, 1].max(1) >= -484) &
                 (box[:, :, 0].max(1) >= -205) & (box[:, :, 0].min(1) <= 205))
        if not np.any(valid):
            continue
        a, b, c = box.transpose(1, 0, 2)
        if np.sum(np.cross(b-a, c-a)*(a-p.mean(0))) < 0:
            f = f[:, [0, 2, 1]]
        used, idx = np.unique(f[valid].ravel(), return_inverse=True)
        p = p[used]
        q = quantize(p, np.zeros_like(p) if m is None else m[used], motion)
        pos.append(q)
        indices.append(idx.reshape(-1, 3)+n)
        n += len(q)
    coords = np.concatenate(pos)
    faces = np.concatenate(indices).astype("<u4")
    header = struct.pack("<5I", len(coords), len(faces), steps, mode, scale)
    return header + coords.tobytes() + faces.tobytes()


def prepare():
    g = list(pulmonary())
    with reference_atlas() as (z, lookup, paths, center):
        def organs(*names):
            seen = set()
            for name in names:
                for el in sorted(lookup[name]):
                    if el in seen:
                        continue
                    seen.add(el)
                    v, f = load_obj(z, paths[el])
                    yield (v-center)[:, [0, 2, 1]]*[1, 1, -1], f, None

        groups = [
            layer(ENVELOPE, 285, organs("skin")),
            layer(CORTEX, 72, organs(*LAYERS[1][2])),
            layer(PATH, 80, organs(*LAYERS[3][2], *LAYERS[2][2])),
            layer(PATH, 65, organs("segment of thoracic aorta", "superior vena cava",
                                  "inferior vena cava", "esophagus", "subclavian artery")),
            layer(CORTEX, 46, organs("rib", "manubrium", "body of sternum", "xiphoid process"), "rib", 9),
            layer(PATH, 46, organs("diaphragm"), "breath", 9),
            layer(ENVELOPE, 132, organs("region of wall of heart", "wall of atrium"), "beat", 9),
            layer(PATH, 206, g[:5], "lobes", 13),
            layer(PATH, 34, g[5:6], "lobes", 13),
            layer(PATH, 48, g[6:], "lobes", 13),
        ]
    return struct.pack("<4sI", b"CRD1", len(groups)) + b"".join(groups)


if __name__ == "__main__":
    mesh = prepare()
    MESH.parent.mkdir(exist_ok=True)
    MESH.write_bytes(mesh)
    print(Path(MESH).name, len(mesh), sha256(mesh).hexdigest())
