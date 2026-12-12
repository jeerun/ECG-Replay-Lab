"""Extract original plane-straddling triangles from the 18 fingerprinted native section inputs."""
import argparse
import gzip
from hashlib import sha256
import json
from pathlib import Path
import struct

ROOT = Path(__file__).resolve().parents[1]
GEOMETRY = ROOT / "evidence/caliper-planes.bin.gz"
U32X3 = struct.Struct("<III")
VERTEX = struct.Struct("<iii")


def build(inputs):
    stack = json.loads((ROOT / "evidence/qnx-slice-stack.json").read_bytes())
    out = bytearray(b"CALTRI1\0")
    for case in stack["cases"]:
        frame = (inputs / f"{case['id']:03}.bin").read_bytes()
        if sha256(frame).hexdigest() != case["input_sha256"]:
            raise ValueError(f"Source pose {case['id']} differs from the QNX capture.")
        offset = 12
        for part in stack["parts"]:
            cid, pid, nv, nt = struct.unpack_from("<IIII", frame, offset)
            if (cid, pid) != (case["id"], part["id"]):
                raise ValueError("Source pose has an unexpected surface order.")
            offset += 16
            vertices = list(VERTEX.iter_unpack(memoryview(frame)[offset:offset + 12*nv]))
            offset += 12*nv
            candidates = bytearray()
            for a, b, c in U32X3.iter_unpack(memoryview(frame)[offset:offset + 12*nt]):
                va, vb, vc = vertices[a], vertices[b], vertices[c]
                if min(va[2], vb[2], vc[2]) <= 0 <= max(va[2], vb[2], vc[2]):
                    candidates.extend(struct.pack("<9i", *va, *vb, *vc))
            offset += 12*nt
            out.extend(U32X3.pack(cid, pid, len(candidates)//36))
            out.extend(candidates)
        if offset != len(frame):
            raise ValueError("Trailing source geometry.")
    return bytes(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs", type=Path, default=ROOT / "build/stack-input")
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    body = build(args.inputs)
    if args.verify:
        if gzip.decompress(GEOMETRY.read_bytes()) != body:
            raise SystemExit("Archived caliper triangles do not match the canonical posed inputs.")
    else:
        GEOMETRY.write_bytes(gzip.compress(body, compresslevel=9, mtime=0))
    print(f"{len(body):,} bytes of native input, SHA-256 {sha256(body).hexdigest()}")
