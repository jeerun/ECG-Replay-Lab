"""Bounded, on-demand calls to the dedicated native QNX section receiver."""
from array import array
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import sys
from threading import Lock

ROOT = Path(__file__).resolve().parent
MAX_SECTION_BYTES = 4 * 1024 * 1024


@lru_cache(maxsize=1)
def topology():
    parts = json.loads((ROOT / "web/heart-anatomy.json").read_bytes())["parts"]
    result = []
    for p in parts:
        indices = array("I", p["indices"])
        if sys.byteorder != "little":
            indices.byteswap()
        result.append((p["name"], len(p["positions"]) // 3, len(indices) // 3, indices.tobytes()))
    return result


def validate_frame(body):
    parts = topology()
    if len(body) < 12 or body[:8] != b"ECGSLC1\0" or struct.unpack_from("<I", body, 8)[0] != len(parts):
        raise ValueError("Expected one complete anatomical section input.")
    offset, case = 12, None
    for ident, (_, nv, nt, indices) in enumerate(parts):
        if offset + 16 > len(body):
            raise ValueError("The section input is truncated.")
        current, part, verts, tris = struct.unpack_from("<IIII", body, offset)
        if case is None:
            case = current
        if (current, part, verts, tris) != (case, ident, nv, nt):
            raise ValueError("The submitted anatomical topology differs from the loaded atlas.")
        start = offset + 16
        end = start + nv * 12
        offset = end + len(indices)
        if offset > len(body) or memoryview(body)[end:offset] != indices:
            raise ValueError("Triangle indices differ from the loaded atlas.")
        # The atlas fits in a few world units, including every preset offset and pose.
        coords = array("i")
        coords.frombytes(memoryview(body)[start:end])
        if sys.byteorder != "little":
            coords.byteswap()
        if min(coords) < -16_000_000 or max(coords) > 16_000_000:
            raise ValueError("Vertex coordinates exceed the bounds of the section model.")
    if offset != len(body):
        raise ValueError("Unexpected bytes after the last anatomical surface.")
    return case


class SectionWorker:
    def __init__(self, ssh):
        self.ssh = tuple(ssh or ())
        self.busy = Lock()

    def status(self):
        return {"live_configured": bool(self.ssh)}

    def execute(self, body):
        if not self.ssh:
            raise RuntimeError("Start the app with a QNX target to compute a new section. Recorded checks are available offline.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("The QNX section worker is busy. Try this frame again.")
        try:
            case = validate_frame(body)
            proof = json.loads((ROOT / "evidence/qnx-heart-sections.json").read_bytes())
            digest = proof["guest_elf_sha256"]
            if not re.fullmatch("[0-9a-f]{64}", digest):
                raise RuntimeError("The bundled section worker fingerprint is invalid.")
            remote = "/tmp/ecg-section-" + digest[:16]
            if remote != proof["guest_executable"]:
                raise RuntimeError("The section worker path does not match its fingerprint.")
            def guest(command, data=None):
                proc = subprocess.run([*self.ssh, *command], input=data or b"", capture_output=True, timeout=35)
                if proc.returncode != 0:
                    raise RuntimeError("The dedicated QNX worker is unavailable. Deploy it with section_proof.py capture.")
                return proc.stdout
            fingerprint = guest(["openssl", "dgst", "-sha256", remote]).decode("ascii").strip().split()
            if not fingerprint or fingerprint[-1].lower() != digest:
                raise RuntimeError("The target executable differs from the archived QNX build.")
            out = guest([remote], body)
            from section_proof import parse_transcript
            try:
                header, rows = parse_transcript(out)
            except ValueError as exc:
                raise RuntimeError("The QNX worker returned an invalid receipt.") from exc
            shapes = topology()
            if header["backend"].lower() != "qnx" or header["caller_pid"] == header["worker_pid"] or len(rows) != len(shapes):
                raise RuntimeError("The target returned an incomplete QNX IPC receipt.")
            parts = []
            for idx, (r, (name, nv, nt, _)) in enumerate(zip(rows, shapes)):
                if (r["case_id"], r["id"], r["nv"], r["nt"]) != (case, idx, nv, nt):
                    raise RuntimeError("The native response does not identify the requested atlas surface.")
                parts.append({"id":idx, "name":name, "segments":r["segments"], "perimeter":r["length_u"]/1e6,
                              "bounds":[r[k]/1e6 for k in ("min_u","min_v","max_u","max_v")] if r["segments"] else None,
                              **{k:str(r[k]) for k in ("send_ns","recv_ns","done_ns","return_ns")}})
            return {**header, "mode":"live", "input_sha256":hashlib.sha256(body).hexdigest(),
                    "guest_elf_sha256":digest, "vertices":sum(r["nv"] for r in rows),
                    "triangles":sum(r["nt"] for r in rows), "segments":sum(r["segments"] for r in rows),
                    "worker_compute_ns":str(sum(r["done_ns"]-r["recv_ns"] for r in rows)),
                    "roundtrip_ns":str(sum(r["return_ns"]-r["send_ns"] for r in rows)),
                    "parts":parts}
        except subprocess.TimeoutExpired:
            raise RuntimeError("The QNX section request timed out.") from None
        finally:
            self.busy.release()
