"""Convert the pinned Human Reference Atlas heart glTF to offline indexed surfaces.

Run from the checkout: python tools/prepare_heart.py build/hra-heart.glb build/hra-vessels.glb
Download URL, creator information and license are in web/HEART-CREDITS.txt.
"""
import argparse
import hashlib
import json
from pathlib import Path
import struct

ROOT = Path(__file__).resolve().parents[1]
VASCULAR_DIGEST = "6bf794b4255c254d03afe254f765c93e7394e4397068268d4eaa3cde50ffdf60"
# Indices in the pinned vascular digital object cover the coronary branches,
# pulmonary vessels, caval segments and the thoracic aorta adjacent to the heart.
VESSELS = {*range(111, 115), *range(116, 124), 125, 127, *range(130, 139),
           *range(140, 143), 144, 145, 147}
DIGEST = "98f66e46b149bfc3836592d9404c50290e21d302ec55c98813435e2d9847b1d9"
REGIONS = {"left_cardiac_atrium": "left-atrium", "right_cardiac_atrium": "right-atrium",
           "left_ventricle": "left-ventricle", "right_ventricle": "right-ventricle"}


def read_surfaces(src, expected_digest, vascular=False):
    blob = src.read_bytes()
    if hashlib.sha256(blob).hexdigest() != expected_digest:
        raise ValueError("Expected the pinned v1.3 reference GLB from the credits file")
    n = struct.unpack_from("<I", blob, 12)[0]
    gltf = json.loads(blob[20:20+n])
    data = memoryview(blob)[28+n:]

    def values(accessor_index, fmt):
        acc = gltf["accessors"][accessor_index]
        view = gltf["bufferViews"][acc["bufferView"]]
        offset = acc.get("byteOffset", 0) + view.get("byteOffset", 0)
        size = struct.calcsize(fmt)
        assert view.get("byteStride", size) == size
        return list(struct.iter_unpack(fmt, data[offset:offset + size * acc["count"]]))

    parts = []
    for index, node in enumerate(gltf["nodes"]):
        if "mesh" not in node or (vascular and index not in VESSELS):
            continue
        name = node["name"].removeprefix("VH_F_")
        prim, = gltf["meshes"][node["mesh"]]["primitives"]
        vertices = values(prim["attributes"]["POSITION"], "<fff")
        assert gltf["accessors"][prim["indices"]]["componentType"] == 5123
        indices = [i for (i,) in values(prim["indices"], "<H")]
        assert len(indices) % 3 == 0 and max(indices) < len(vertices)
        assert not {"translation", "rotation", "scale", "matrix"}.intersection(node)
        region = REGIONS.get(name, "valve" if name.endswith("_valve") else "other")
        label = name.replace("_", " ") if vascular else node["extras"]["label"]
        parts.append(dict(name=label, region="vessel" if vascular else region, positions=vertices, indices=indices))
    return parts


def convert(heart, vessels):
    parts = read_surfaces(heart, DIGEST) + read_surfaces(vessels, VASCULAR_DIGEST, vascular=True)
    lows = [min(v[i] for p in parts for v in p["positions"]) for i in range(3)]
    highs = [max(v[i] for p in parts for v in p["positions"]) for i in range(3)]
    midpoint = [(lo + hi) / 2 for lo, hi in zip(lows, highs)]
    scale = 2.2 / (highs[1] - lows[1])
    for part in parts:
        part["positions"] = [round((coord - midpoint[axis]) * scale, 5)
                             for vertex in part["positions"] for axis, coord in enumerate(vertex)]
    return dict(name="Heart and thoracic vessels · Female reference atlas v1.3", vesselSource="https://doi.org/10.48539/HBM322.KKFC.394", source="https://doi.org/10.48539/HBM449.SHRV.225",
                millimetersPerUnit=1000 / scale, license="CC BY 4.0", creators=["Kristen Browne", "Heidi Schlehlein"], parts=parts)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("glb", type=Path)
    parser.add_argument("vessels", type=Path)
    args = parser.parse_args()
    result = convert(args.glb, args.vessels)
    (ROOT / "web/heart-anatomy.json").write_text(json.dumps(result, separators=(",", ":"))+"\n",
                                                 encoding="utf-8", newline="\n")
    print(f"{len(result['parts'])} original indexed surfaces converted.")
