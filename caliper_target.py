"""Independent QNX line audit against original 3D triangle coordinates at both poses."""
from functools import lru_cache
import gzip
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import struct
import subprocess
from threading import Lock

ROOT = Path(__file__).resolve().parent
EVIDENCE = ROOT / "evidence"
TRIANGLES = "caliper-planes.bin.gz"
RECEIPT = "qnx-caliper-checks.json"


def digest(data):
    return sha256(data).hexdigest()


@lru_cache(maxsize=1)
def geometry():
    stack = json.loads((EVIDENCE / "qnx-slice-stack.json").read_bytes())
    atlas = {(c["time_ms"], c["depth"]): c for c in stack["cases"]}
    parts = {p["name"]: p["id"] for p in stack["parts"]}
    data = gzip.decompress((EVIDENCE / TRIANGLES).read_bytes())
    if data[:8] != b"CALTRI1\0":
        raise RuntimeError("Unknown native triangle format.")
    blocks, pos = {}, 8
    for case in stack["cases"]:
        for part in stack["parts"]:
            cid, pid, count = struct.unpack_from("<III", data, pos)
            end = pos + 12 + 36 * count
            if (cid, pid) != (case["id"], part["id"]) or count > 20000 or end > len(data):
                raise RuntimeError("Invalid native triangle index.")
            blocks[cid, pid] = data[pos+12:end]
            pos = end
    if pos != len(data):
        raise RuntimeError("Incomplete native triangle collection.")
    return atlas, parts, blocks, digest(data)


def request_input(request):
    depth, name, points = (request.get(k) for k in ("depth", "surface", "points"))
    atlas, parts, blocks, _ = geometry()
    if type(depth) is not int or (0, depth) not in atlas or not isinstance(name, str) or name not in parts:
        raise ValueError("Select an anatomical surface and plane from the current scan.")
    if not isinstance(points, list) or len(points) != 2 or any(
            not isinstance(p, list) or len(p) != 2 or any(
                type(n) not in (int, float) or not -16 <= n <= 16 or not math.isfinite(n)
                for n in p) for p in points):
        raise ValueError("Choose two finite coordinates in the calibrated plane.")
    if math.dist(*points) < 1e-9:
        raise ValueError("Choose two distinct caliper points.")
    body = bytearray(struct.pack("<8s4d", b"CALINE1", *points[0], *points[1]))
    metadata = []
    for beat in (0, 365):
        c = atlas[beat, depth]
        block = blocks[c["id"], parts[name]]
        count = len(block) // 36
        body.extend(struct.pack("<II", c["id"], count))
        body.extend(block)
        metadata.append((c, count))
    return bytes(body), metadata


def decode(raw, cases, backend):
    rows = raw.decode("ascii").splitlines()
    try:
        label, system, pid = rows[0].split()
        if (label, system) != ("CAL1", backend) or int(pid) <= 0 or len(rows) != 3:
            raise ValueError
        result = []
        for row, (c, count) in zip(rows[1:], cases):
            cid, nt, status, crossings, length, t0, t1 = row.split()
            length = float(length)
            if (int(cid), int(nt)) != (c["id"], count) or not (0 <= int(t0) <= int(t1)) or not (
                    0 <= int(crossings) <= count) or not math.isfinite(length) or length < 0 or status not in (
                    "ok", "missing", "coplanar", "edge", "boundary", "unpaired"):
                raise ValueError
            result.append({"time_ms":c["time_ms"], "pose_sha256":c["input_sha256"], "candidate_triangles":count,
                           "status":status, "crossings":int(crossings),
                           "covered_mm":length*c["mm_per_world_unit"] if status=="ok" else None,
                           "begin_ns":t0,"end_ns":t1})
        return {"backend":backend, "pid":int(pid), "phases":result}
    except (IndexError, ValueError, OverflowError) as exc:
        raise RuntimeError("Unexpected native caliper receipt.") from exc


class CaliperTarget:
    def __init__(self, ssh):
        self.ssh = tuple(ssh or ())
        self.busy = Lock()

    def execute(self, request):
        if not self.ssh:
            raise RuntimeError("Connect a QNX target to run a new triangle audit.")
        body, cases = request_input(request)
        proof = json.loads((EVIDENCE / RECEIPT).read_bytes())
        expected = proof["guest_elf_sha256"]
        if not re.fullmatch(r"[a-f0-9]{64}", expected) or proof["triangles_sha256"] != geometry()[3]:
            raise RuntimeError("The triangle inputs or QNX binary fingerprint differ from the saved audit.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("The caliper target is busy. Retry this line.")
        try:
            remote = "/tmp/ecg-caliper-" + expected[:16]
            def call(args, payload=b""):
                out = subprocess.run([*self.ssh, *args], input=payload, capture_output=True, timeout=15)
                if out.returncode:
                    raise RuntimeError("QNX caliper worker unavailable. Install it from the QNX target kit.")
                return out.stdout
            hashed = call(["openssl", "dgst", "-sha256", remote]).decode("ascii").split()
            if not hashed or hashed[-1].lower() != expected:
                raise RuntimeError("The QNX caliper binary differs from the saved fingerprint.")
            result = decode(call([remote], body), cases, "qnx")
            return {**result, "mode":"live", "input_sha256":digest(body), "guest_elf_sha256":expected}
        except subprocess.TimeoutExpired:
            raise RuntimeError("QNX caliper audit timed out.") from None
        finally:
            self.busy.release()
