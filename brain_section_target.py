"""Prepare a calibrated deep-brain atlas plane and verify the QNX mesh-intersection reply."""
from base64 import b64decode
from dataclasses import dataclass
from fractions import Fraction
from functools import lru_cache
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import struct
import subprocess
from threading import Lock

from section_live import MAX_SECTION_BYTES
from section_proof import CLOCKS, need, parse_transcript

ROOT = Path(__file__).resolve().parent
ATLAS = ROOT / "web/circulation-deep.json"
REPORT = ROOT / "evidence/qnx-brain-sections.json"
PIN = ROOT / "evidence/qnx-heart-sections.json"
AXES = {"coronal": (0, 1, 2), "sagittal": (2, 1, 0), "axial": (0, 2, 1)}
SCALE_MM = 0.01


def digest(data):
    return sha256(data).hexdigest()


def setting(request):
    need(isinstance(request, dict) and request.keys() == {"axis", "offset_mm"},
         "Choose an orientation and a whole-millimetre offset.")
    axis, offset = request["axis"], request["offset_mm"]
    need(type(axis) is str and axis in AXES and type(offset) is int and -30 <= offset <= 30,
         "Use a sagittal, axial or coronal plane between -30 and +30 mm.")
    return axis, offset


@dataclass
class Surface:
    metadata: dict
    vertices: list
    triangles: list
    indices: bytes


@lru_cache(maxsize=1)
def atlas():
    raw = ATLAS.read_bytes()
    doc = json.loads(raw)
    need(doc["schema"] == "circulation-deep/v1" and doc["mm_per_unit"] == SCALE_MM and
         0 < len(doc["parts"]) <= 128, "Unknown deep-brain atlas.")
    surfaces = []
    seen = set()
    for i, part in enumerate(doc["parts"]):
        xyz = list(struct.iter_unpack("<hhh", b64decode(part["positions"], validate=True)))
        triangles = list(struct.iter_unpack("<HHH", b64decode(part["faces"], validate=True)))
        need(0 < len(xyz) <= 65536 and 0 < len(triangles) <= 131072 and
             all(max(t) < len(xyz) for t in triangles), "The brain atlas contains invalid triangle indices.")
        meta = {k: part[k] for k in ("element", "fma", "name", "kind")}
        need(meta["element"] not in seen, "The brain atlas repeats a surface identifier.")
        seen.add(meta["element"])
        indices = b"".join(struct.pack("<III", *triangle) for triangle in triangles)
        surfaces.append(Surface({"id":i, **meta}, xyz, triangles, indices))
    return digest(raw.replace(b"\r\n", b"\n")), surfaces


def reference_contour(vertices, triangles):
    """Exact rational crossings, with shared edges merged and coplanar patch interiors removed."""
    edges, patch = set(), set()
    def add(a, b, coplanar=False):
        if a == b:
            return
        edge = (a, b) if a < b else (b, a)
        if not coplanar:
            edges.add(edge)
        elif edge in patch:
            patch.remove(edge)
        else:
            patch.add(edge)

    for ia, ib, ic in triangles:
        a, b, c = vertices[ia], vertices[ib], vertices[ic]
        if min(a[2], b[2], c[2]) > 0 or max(a[2], b[2], c[2]) < 0:
            continue
        sides = ((a, b), (b, c), (c, a))
        if a[2] == b[2] == c[2] == 0:
            for p, q in sides:
                add(p[:2], q[:2], True)
            continue
        points = set()
        for p, q in sides:
            if p[2] == 0:
                points.add(p[:2])
            elif p[2] * q[2] < 0:
                t = Fraction(-p[2], q[2] - p[2])
                points.add((p[0] + t * (q[0]-p[0]), p[1] + t * (q[1]-p[1])))
        if len(points) == 2:
            add(*points)
    contour = edges | patch
    if not contour:
        return 0, 0.0, None
    points = [p for edge in contour for p in edge]
    us, vs = zip(*points)
    return len(contour), math.fsum(math.dist(a, b) for a, b in contour), (min(us), min(vs), max(us), max(vs))


def frame(request):
    axis, offset = setting(request)
    au, av, ad = AXES[axis]
    u_sign = -1 if axis == "sagittal" else 1  # Anterior is left on the sagittal view.
    plane = offset * 100
    ident = 1 + tuple(AXES).index(axis)*61 + offset + 30
    atlas_hash, parts = atlas()
    buf = bytearray(struct.pack("<8sI", b"ECGSLC1\0", len(parts)))
    refs = []
    for part in parts:
        vertices = [(u_sign * xyz[au], xyz[av], xyz[ad] - plane) for xyz in part.vertices]
        nv, nt = len(vertices), len(part.triangles)
        buf.extend(struct.pack("<IIII", ident, part.metadata["id"], nv, nt))
        buf.extend(b"".join(struct.pack("<iii", *v) for v in vertices))
        buf.extend(part.indices)
        refs.append((part.metadata, nv, nt, reference_contour(vertices, part.triangles)))
    need(len(buf) <= MAX_SECTION_BYTES, "The brain section exceeds the QNX frame limit.")
    return bytes(buf), refs, ident, atlas_hash


def worker_pin():
    proof = json.loads(PIN.read_bytes())
    fingerprint, remote = proof["guest_elf_sha256"], proof["guest_executable"]
    need(re.fullmatch(r"[0-9a-f]{64}", fingerprint) and remote == "/tmp/ecg-section-"+fingerprint[:16],
         "The recorded QNX section executable identity is invalid.")
    return fingerprint, remote


def decode(raw, request, prepared, elf, mode, backend="qnx"):
    axis, offset = setting(request)
    buf, refs, ident, atlas_hash = prepared
    header, rows = parse_transcript(raw)
    need(header["backend"] == backend and len(rows) == len(refs),
         "The target returned a different backend or incomplete set of deep surfaces.")
    parts = []
    for row, (meta, nv, nt, (count, length, bounds)) in zip(rows, refs):
        need((row["case_id"], row["id"], row["nv"], row["nt"]) == (ident, meta["id"], nv, nt),
             "The native section identifies another surface or plane.")
        need(row["segments"] == count and abs(row["length_u"]-length) <= 0.500001,
             "The native contour differs from the independent atlas-plane intersection.")
        got_bounds = [row[k] for k in ("min_u", "min_v", "max_u", "max_v")]
        if count:
            need(all(abs(x-y) <= 0.500001 for x, y in zip(got_bounds, bounds)),
                 "The native contour extent differs from the atlas.")
        parts.append({**meta, "segments":count, "perimeter_mm":row["length_u"]/100,
                      "bounds_mm":[n/100 for n in got_bounds] if count else None,
                      **{k:str(row[k]) for k in CLOCKS}})
    return {"schema":"ecg-brain-section/v1", **header, "axis":axis, "offset_mm":offset, "mode":mode,
            "atlas_sha256":atlas_hash, "input_sha256":digest(buf), "guest_elf_sha256":elf,
            "ipc_messages":len(rows) if backend=="qnx" else 0, "surfaces":len(parts),
            "triangles":sum(r["nt"] for r in rows), "intersected_surfaces":sum(p["segments"] > 0 for p in parts),
            "segments":sum(p["segments"] for p in parts),
            "worker_compute_ns":str(sum(r["done_ns"]-r["recv_ns"] for r in rows)),
            "roundtrip_ns":str(sum(r["return_ns"]-r["send_ns"] for r in rows)), "parts":parts}


class BrainSectionTarget:
    def __init__(self, ssh):
        self.ssh = tuple(ssh or ())
        self.busy = Lock()

    def command(self, args, body=b""):
        try:
            result = subprocess.run([*self.ssh, *args], input=body, capture_output=True, timeout=35)
        except subprocess.TimeoutExpired:
            raise RuntimeError("The native brain-section request timed out.") from None
        if result.returncode:
            raise RuntimeError("The QNX section worker is unavailable. Install it from the target kit.")
        return result.stdout

    def capture(self, data, elf, remote):
        checksum = self.command(["openssl", "dgst", "-sha256", remote]).decode("ascii").split()
        if checksum != [f"SHA2-256({remote})=", elf]:
            raise RuntimeError("The installed section executable differs from the recorded fingerprint.")
        return self.command([remote], data)

    def execute(self, request):
        setting(request)
        if not self.ssh:
            raise RuntimeError("Connect a QNX target to check an additional brain section.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("A QNX brain section is in progress.")
        try:
            prepared = frame(request)
            elf, remote = worker_pin()
            archived = json.loads(REPORT.read_bytes())
            if (archived["atlas_sha256"], archived["guest_elf_sha256"]) != (prepared[3], elf):
                raise RuntimeError("The local geometry or native executable differs from the recorded study.")
            raw = self.capture(prepared[0], elf, remote)
            try:
                return decode(raw, request, prepared, elf, "live")
            except ValueError as error:
                raise RuntimeError("The QNX result failed the independent geometry and timing checks.") from error
        finally:
            self.busy.release()
