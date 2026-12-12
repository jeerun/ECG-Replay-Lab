"""Pack the pinned HRA lung surfaces for the interactive QNX replay.

Use the v1.2 GLB named in web/LUNG-CREDITS.txt. Coordinates are in millimetres.
Reuses the projection exporter's source digest, segment IDs and glTF reader.
"""
from argparse import ArgumentParser
from pathlib import Path
from struct import pack
import numpy as np

from prepare_lung_atlas import LOBES, LEFT_AIRWAY, RIGHT_AIRWAY, read_glb

TARGET = Path(__file__).resolve().parents[1] / "web" / "lung-surfaces.bin"
CENTER_MM = (-5, 500, -80)
# Each group retains its own smooth normals. Do not weld touching lobes.
GROUPS = (*LOBES.values(), LEFT_AIRWAY, RIGHT_AIRWAY, (44, 84), (46, 47))


def encode(source):
    meshes = read_glb(source)
    out = bytearray(b"ELM1")
    for group in GROUPS:
        vertices, faces, count = [], [], 0
        for index in group:
            points, normals, triangles = meshes[index]
            xyz = np.rint((points.astype("float64") * 1000 - CENTER_MM) * 100)
            if np.abs(xyz).max() > 32767 or np.abs(normals).max() > 1.001:
                raise ValueError("Geometry exceeds the atlas bounds")
            vertices.append(np.column_stack((xyz, np.rint(normals * 32767))).astype("<i2"))
            faces.append(triangles.astype("int64") + count)
            count += len(points)
        if count > 65535:
            raise ValueError("A segment exceeds the 16-bit index range")
        indices = np.concatenate(faces).astype("<u2")
        out += pack("<II", count, indices.size)
        out += np.concatenate(vertices).tobytes()
        out += indices.tobytes()
    return out


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("glb", type=Path)
    parser.add_argument("--out", type=Path, default=TARGET)
    args = parser.parse_args()
    args.out.write_bytes(encode(args.glb))
    print(args.out.name, args.out.stat().st_size)
