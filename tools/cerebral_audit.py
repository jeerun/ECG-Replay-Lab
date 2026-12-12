"""Audit a native cerebral protocol archive or a saved recorded/live QNX case."""
import argparse
import gzip
from hashlib import sha256
import itertools
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from cerebral_target import ARCHIVE, COMPLIANCES, SETTINGS, decode, settings
from pump_target import require
from receipt_json import same_json
from tools import loadstep_audit

TRANSCRIPT = ROOT / "evidence/qnx-cerebral-transcripts.json.gz"
SOURCES = ("native/cerebral_model.h", "native/cerebral_model.c", "native/cerebral_target.c",
           "native/loadstep.h", "native/loadstep_model.c", "native/pump_model.c", "native/pump_model.h")


def source_hashes():
    return {name: sha256((ROOT/name).read_bytes().replace(b"\r\n", b"\n")).hexdigest() for name in SOURCES}


def reconstruct(packed):
    raw = json.loads(gzip.decompress(packed))
    elf = raw["guest_elf_sha256"]
    require(raw["schema"] == "ecg-cerebral-transcripts/v1" and raw["guest_system"].startswith("QNX ") and
            re.fullmatch(r"[a-f0-9]{64}", elf) and raw["sources_sha256"] == source_hashes(),
            "Unexpected native sources, guest platform or ELF fingerprint.")
    remote = "/tmp/ecg-cerebral-"+elf[:16]
    checksum = raw["guest_elf_checksum"].split()
    require(raw["cross_built_elf_sha256"] == elf and
            checksum == [f"SHA2-256({remote})=", elf], "Guest and cross-built ELF checksums do not match.")
    combos = list(itertools.product(SETTINGS, COMPLIANCES))
    require([(r["step_pct"], r["compliance_milli"]) for r in raw["runs"]] == combos,
            "Four load/compliance combinations are required.")
    driver = loadstep_audit.reconstruct(loadstep_audit.TRANSCRIPT.read_bytes())
    require(same_json(driver, json.loads(loadstep_audit.ARCHIVE.read_bytes())),
            "The source load-step archive differs from its transcripts.")
    cases = []
    for (step, c), pair in zip(combos, raw["runs"]):
        qnx = decode(pair["qnx"].encode("ascii"), step, c, "qnx", "recorded", elf)
        host = decode(pair["host"].encode("ascii"), step, c, "host", "comparator", None)
        require(qnx["receipt"]["waveform_sha256"] == host["receipt"]["waveform_sha256"] and
                same_json(qnx["beats"], host["beats"]), "QNX and host native waveforms differ.")
        cases.append(qnx)
    require(len({(r["receipt"]["caller_pid"], r["receipt"]["send_ns"]) for r in cases}) == 4,
            "Duplicate guest transaction across settings.")
    return {"schema": "ecg-cerebral-archive/v1", "guest_system": raw["guest_system"],
            "guest_elf_sha256": elf, "guest_executable": remote, "cross_built_elf_sha256": elf,
            "sources_sha256": raw["sources_sha256"], "transcript_sha256": sha256(packed).hexdigest(),
            "cases": cases}


def audit_export(run, archive):
    require(isinstance(run, dict), "Expected a cerebral case.")
    step, c = settings({k: run.get(k) for k in ("step_pct", "compliance_milli")})
    reference = next(r for r in archive["cases"] if (r["step_pct"], r["compliance_milli"]) == (step, c))
    # Compare the whole run and check native transaction invariants using the same
    # receipt rules as the source archive, scoped to this exact parameter pair.
    loadstep_audit.audit_export(run, {"cases": [reference]})
    if run["mode"] == "live":
        identity = (run["receipt"]["send_ns"], run["receipt"]["caller_pid"])
        require(all(identity != (r["receipt"]["send_ns"], r["receipt"]["caller_pid"])
                    for r in archive["cases"]), "A recorded transaction was relabeled as live.")
    return run


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path, nargs="?")
    args = parser.parse_args()
    try:
        archive = reconstruct(TRANSCRIPT.read_bytes())
        require(same_json(archive, json.loads(ARCHIVE.read_bytes())),
                "Cerebral archive differs from the original guest/host captures.")
        runs = [audit_export(json.loads(args.export.read_bytes()), archive)] if args.export else archive["cases"]
        for r in runs:
            receipt = r["receipt"]
            print(f"PASS {r['step_pct']}% load / C={r['compliance_milli']/1000:.2f}: "
                  f"{receipt['sample_count']} native samples, QNX PID {receipt['caller_pid']} -> "
                  f"{receipt['worker_pid']}, {receipt['roundtrip_ns']/1e6:.3f} ms IPC")
    except (OSError, KeyError, TypeError, ValueError, StopIteration) as exc:
        parser.exit(1, f"Cerebral audit failed: {exc}\n")


if __name__ == "__main__":
    main()
