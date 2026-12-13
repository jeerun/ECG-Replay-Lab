"""Prepare a small, registered point rendering from the lab's five surface files.

All coordinates are illustrative millimetres in the same atlas frame as Signal
flight. See web/HEART-CREDITS.txt, LUNG-CREDITS.txt and BRAIN-CREDITS.txt.
No recorded timing data or test verdict is encoded in this preview.
"""
import base64
import gzip
import hashlib
import json
import math
from pathlib import Path
import struct

WEB = Path(__file__).resolve().parents[1] / "web"
LAYERS = ("bone", "muscle", "vessels", "brain", "lung", "airway", "heart", "abdomen")


def triples(seq):
    return list(zip(*[iter(seq)] * 3))


def values(data, code):
    raw = base64.b64decode(data, validate=True)
    return struct.unpack(f"<{len(raw) // 2}{code}", raw)


def surfaces():
    body = (WEB / "body-atlas.bin").read_bytes()
    offset = 8
    for layer in ("bone", "bone", "bone", "vessels", "abdomen", "abdomen", "abdomen", "muscle"):
        count, faces = struct.unpack_from("<II", body, offset + 12)
        offset += 20
        v = struct.unpack_from(f"<{3 * count}h", body, offset)
        offset += 6 * count
        indices = struct.unpack_from(f"<{3 * faces}H", body, offset)
        offset += 6 * faces
        yield layer, triples(s / 16 for s in v), indices
    if offset != len(body):
        raise ValueError("Unexpected body atlas length")
    lungs = (WEB / "lung-surfaces.bin").read_bytes()
    offset = 4
    for i in range(9):
        count, entries = struct.unpack_from("<II", lungs, offset)
        offset += 8
        points = [(x * .0086, y * .0086 - 280, z * .0086 + 10)
                  for x, y, z, *_ in struct.iter_unpack("<6h", lungs[offset:offset + count * 12])]
        offset += 12 * count
        indices = struct.unpack_from(f"<{entries}H", lungs, offset)
        offset += entries * 2
        yield "lung" if i < 5 else "airway", points, indices
    if offset != len(lungs):
        raise ValueError("Unexpected lung atlas length")
    def read(name):
        return json.loads((WEB / name).read_bytes())
    context = read("circulation-context.json")
    for atlas, factor in [(context, context["mm_per_unit"]), (read("brain-anatomy.json"), .01)]:
        for part in atlas["parts"]:
            kind = part["kind"]
            layer = "bone" if kind in ("skull", "thorax") else (
                "vessels" if kind in ("arteries", "aorta", "artery") else "brain")
            yield layer, triples(x * factor for x in values(part["positions"], "h")), values(part["faces"], "H")
    cardiac = read("heart-anatomy.json")
    # Register the aortic valve by its bounding box centre, as in circulation-scene.js.
    valve = next(p for p in cardiac["parts"] if p["name"] == "aortic valve")
    center = [(min(a) + max(a)) / 2 for a in zip(*triples(valve["positions"]))]
    for part in cardiac["parts"]:
        points = [tuple((x - c) * cardiac["millimetersPerUnit"] + offset
                        for x, c, offset in zip(v, center, context["valve_center_mm"]))
                  for v in triples(part["positions"])]
        yield "heart", points, part["indices"]


def scan():
    # Voxelise actual intersections with horizontal planes. A fixed grid gives
    # sparse tissues and dense surfaces the same spatial reference.
    layers = {kind: set() for kind in LAYERS}
    for kind, vertices, indices in surfaces():
        output = layers[kind]
        for a, b, c in triples(indices):
            p, q, r = sorted((vertices[a], vertices[b], vertices[c]), key=lambda v: v[1])
            low, high = max(math.ceil(p[1] / 3), -276), min(math.ceil(r[1] / 3), 33)
            for y in range(low, high):
                t = y * 3
                u, v = (p, q) if t < q[1] else (q, r)
                f = (t - u[1]) / (v[1] - u[1])
                g = (t - p[1]) / (r[1] - p[1])
                x, z = u[0] + (v[0] - u[0]) * f, u[2] + (v[2] - u[2]) * f
                dx, dz = p[0] + (r[0] - p[0]) * g - x, p[2] + (r[2] - p[2]) * g - z
                count = max(1, math.ceil(math.hypot(dx, dz) / 2.3))
                for j in range(count + 1):
                    xi = round((x + dx * j / count) / 2.5) + 160
                    zi = round((z + dz * j / count) / 2.5) + 60
                    if not (0 <= xi < 320 and 0 <= zi < 128):
                        raise ValueError("Surface outside scan bounds")
                    output.add(((y + 276) * 320 + xi) * 128 + zi)
    buf = bytearray(b"SCAN1")
    for layer in layers.values():
        buf.extend(struct.pack("<I", len(layer)))
        previous = 0
        for point in sorted(layer):
            delta = point - previous
            while delta >= 128:
                buf.append(128 | (delta & 127))
                delta >>= 7
            buf.append(delta)
            previous = point
    return bytes(buf)


if __name__ == "__main__":
    raw = scan()
    packed = gzip.compress(raw, compresslevel=9, mtime=0)
    (WEB / "signal-scan.bin").write_bytes(packed)
    print(hashlib.sha256(raw).hexdigest(), len(raw), len(packed))
