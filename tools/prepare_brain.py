"""Build the offline, registered brain and artery meshes from BodyParts3D 4.0.

Requires Python 3 and NumPy. Run from the checkout with:
    python tools/prepare_brain.py build/isa_BP3D_4.0_obj_99.zip build/isa_element_parts.txt
Original downloads, rights and modifications are listed in web/BRAIN-CREDITS.txt.
"""
import argparse
from base64 import b64encode
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import zipfile

import numpy as np


ROOT = Path(__file__).resolve().parents[1]
ZIP_SHA = "ac7d9ab0b3d75b4c75445f0f39e3782f309bbb321d2191f449773107ae504793"
TABLE_SHA = "a3de74423f943b0d724ae8f59b3a817f87c423a544f8db98113b1980817cbeaf"
STEM = {"medulla oblongata", "pons", "midbrain"}
TRUNKS = {"basilar artery", "anterior communicating artery", "right internal carotid artery",
          "left internal carotid artery", "left vertebral artery", "right vertebral artery"}


def group(fma, name):
    side = "left" if "left" in name.split() else "right" if "right" in name.split() else None
    if name in STEM:
        return "stem"
    if name == "cerebellum":
        return "cerebellum"
    if side and "arter" not in name and any(word in name for word in
            ("gyrus", "superior parietal lobule", "occipital lobe", "insula")):
        return side
    if name in TRUNKS or (side and 50028 <= fma <= 50697 and
                          any(word in name for word in ("artery", "arteries")) and "spinal" not in name):
        return "artery"
    return None


def confirm(path, wanted):
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    if digest != wanted:
        raise ValueError(f"Unexpected SHA-256 for {path}: {digest}")


def load_obj(archive, path):
    positions, faces = [], []
    for line in archive.read(path).splitlines():
        words = line.split()
        if not words:
            continue
        if words[0] == b"v":
            positions.append(tuple(map(float, words[1:4])))
        elif words[0] == b"f":
            ids = [int(v.split(b"/")[0]) - 1 for v in words[1:]]
            faces.extend((ids[0], a, b) for a, b in zip(ids[1:-1], ids[2:]))
    return np.asarray(positions), np.asarray(faces)


def crop_inferior(vertices, faces, limit):
    above = vertices[:, 2] >= limit
    crosses = above[faces].any(axis=1) & ~above[faces].all(axis=1)
    if not crosses.any():
        return vertices, faces[above[faces].all(axis=1)]
    points, extra, splits = list(vertices), [], {}
    def intersection(a, b):
        edge = tuple(sorted((a, b)))
        if edge not in splits:
            low, high = vertices[a], vertices[b]
            t = (limit - low[2]) / (high[2] - low[2])
            splits[edge] = len(points)
            points.append(low + t * (high - low))
        return splits[edge]
    for triangle in faces[crosses]:
        ring = []
        for a, b in zip(triangle, np.roll(triangle, -1)):
            if above[a]:
                ring.append(a)
            if above[a] != above[b]:
                ring.append(intersection(a, b))
        extra.extend((ring[0], a, b) for a, b in zip(ring[1:-1], ring[2:]))
    return np.array(points), np.vstack((faces[above[faces].all(axis=1)], extra))


def reduce_mesh(vertices, faces, width):
    # Average points in each occupied cell, re-index the source triangles and
    # discard triangles that collapse or duplicate after merging. Native axes
    # and the shared coordinate transform are identical across all structures.
    keys = np.floor(vertices / width).astype(np.int32)
    _, remap, counts = np.unique(keys, axis=0, return_inverse=True, return_counts=True)
    positions = np.stack([np.bincount(remap, vertices[:, i]) / counts for i in range(3)], axis=1)
    tris = remap[faces]
    tris = tris[(tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 2] != tris[:, 0])]
    _, unique = np.unique(np.sort(tris, axis=1), axis=0, return_index=True)
    tris = tris[np.sort(unique)]
    used, indices = np.unique(tris, return_inverse=True)
    return positions[used], indices.reshape(-1, 3)


def pack(array, dtype):
    return b64encode(array.astype(dtype).tobytes()).decode("ascii")


def main(archive_path, table, output):
    confirm(archive_path, ZIP_SHA)
    confirm(table, TABLE_SHA)
    sources = {}
    for line in table.read_text(encoding="utf-8").splitlines()[1:]:
        fma, name, element = line.split("\t")
        kind = group(int(fma[3:]), name)
        if kind:
            sources.setdefault(element, (kind, fma, name))
    entries = defaultdict(list)
    with zipfile.ZipFile(archive_path) as archive:
        paths = {Path(n).stem: n for n in archive.namelist() if n.endswith(".obj")}
        for element, (kind, fma, name) in sorted(sources.items()):
            points, tris = load_obj(archive, paths[element])
            entries[kind].append((points, tris, {"element": element, "fma": fma, "name": name}))
    tissue = np.concatenate([pts for k in ("left", "right", "cerebellum", "stem") for pts, _, _ in entries[k]])
    bottom, top = tissue.min(axis=0), tissue.max(axis=0)
    center = (bottom + top) / 2
    limit = bottom[2] - 9
    parts = []
    for kind in ("left", "right", "cerebellum", "stem", "artery"):
        verts, faces, labels, offset = [], [], [], 0
        for pts, tris, record in entries[kind]:
            if kind == "artery":
                pts, tris = crop_inferior(pts, tris, limit)
            if not len(tris):
                continue
            pts, tris = reduce_mesh(pts, tris, 0.46 if kind == "artery" else 1.65)
            verts.append(pts)
            faces.append(tris + offset)
            labels.append(record)
            offset += len(pts)
        points = np.concatenate(verts) - center
        # OBJ has superior Z. Export a right-handed, Y-up scene in 0.01 mm.
        points = points[:, [0, 2, 1]] * [1, 1, -1]
        triangles = np.concatenate(faces)
        quantized = np.rint(points * 100)
        assert np.max(np.abs(quantized)) < 32767 and len(points) < 65536
        normals = np.cross(points[triangles[:, 1]] - points[triangles[:, 0]],
                           points[triangles[:, 2]] - points[triangles[:, 0]])
        vertex_normals, neighbor_delta = np.zeros_like(points), np.zeros_like(points)
        degree = np.bincount(triangles.ravel(), minlength=len(points)).clip(1)
        for i in range(3):
            idx, a, b = triangles[:, i], triangles[:, (i + 1) % 3], triangles[:, (i + 2) % 3]
            np.add.at(vertex_normals, idx, normals)
            np.add.at(neighbor_delta, idx, (points[a] + points[b]) / 2 - points[idx])
        vertex_normals /= np.linalg.norm(vertex_normals, axis=1).clip(1e-12)[:, None]
        concavity = (neighbor_delta * vertex_normals).sum(axis=1) / degree
        shade = np.rint(245 - 68 * np.clip(concavity / 0.65 + 0.22, 0, 1))
        parts.append(dict(kind=kind, sources=labels, vertices=len(points), triangles=len(triangles),
                          positions=pack(quantized, "<i2"), faces=pack(triangles, "<u2"), shade=pack(shade, "u1")))
        print(kind, len(labels), len(points), len(triangles))
    data = {"schema": "bodyparts3d-brain/v1", "units": "0.01 mm", "parts": parts}
    output.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("table", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "web/brain-anatomy.json")
    args = parser.parse_args()
    main(args.archive, args.table, args.output)

