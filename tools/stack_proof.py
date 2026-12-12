"""Capture the two-phase QNX slice stack or verify the saved measurements offline."""
import argparse
import gzip
import json
import math
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import section_proof as proof

REPORT = "qnx-slice-stack.json"
TRANSCRIPT = "qnx-slice-stack-transcript.json.gz"
SCHEMA = "ecg-replay-lab/slice-stack/v1"
DEPTHS = (-48, -36, -24, -12, 0, 12, 24, 36, 48)
TIMES = (0, 365)
SOURCES = ("native/section_target.c", "native/section_core.c", "native/section_core.h",
           "web/cardiac-section.js", "web/cardiac-model.js", "web/cardiac-scene.js",
           "web/section-input.js", "tools/stack_input.mjs")


def packed(value):
    return (json.dumps(value, separators=(",", ":"), allow_nan=False) + "\n").encode("ascii")


def batch_input(inputs, cases, part_count):
    batch = bytearray(b"ECGSLC1\0" + struct.pack("<I", len(cases) * part_count))
    for case in cases:
        payload = proof.check_input(inputs, case)
        proof.need(payload[:12] == b"ECGSLC1\0" + struct.pack("<I", part_count),
                   "Section header differs from the current atlas")
        batch.extend(memoryview(payload)[12:])
    return batch


def source_hashes():
    return {path: proof.sha((ROOT / path).read_bytes().replace(b"\r\n", b"\n")) for path in SOURCES}


def measurements(raw):
    """Reconstruct every display value from native stdout and compare all quantized outputs."""
    atlas_bytes = (ROOT / "web/heart-anatomy.json").read_bytes()
    atlas = json.loads(atlas_bytes)
    metadata = [dict(id=i, name=p["name"], region=p["region"]) for i, p in enumerate(atlas["parts"])]
    count = len(metadata)
    current = json.loads((ROOT / "evidence/qnx-heart-sections.json").read_bytes())
    fp = current["guest_elf_sha256"]
    proof.need(raw["guest_system"].startswith("QNX 8.") and raw["guest_elf_sha256"] == fp and
               raw["guest_executable"] == current["guest_executable"] == "/tmp/ecg-section-" + fp[:16],
               "Expected the installed QNX 8 section worker")
    proof.need(raw["atlas_sha256"] == proof.sha(atlas_bytes.replace(b"\r\n", b"\n")) and
               raw["sources_sha256"] == source_hashes(), "Atlas or section sources differ from the recording")
    host, hrows = proof.parse_transcript(raw["host"].encode("ascii"))
    guest, grows = proof.parse_transcript(raw["qnx"].encode("ascii"))
    proof.need(host["backend"] == "host" and guest["backend"] == "qnx", "Missing independent native results")
    scheduled = [(t, d) for t in TIMES for d in DEPTHS]
    cases = raw["cases"]
    proof.need([(c["time_ms"], c["depth"]) for c in cases] == scheduled and
               len(grows) == len(hrows) == len(cases) * count, "Incomplete phase or depth coverage")
    report_cases = []
    max_perimeter_error = max_bound_error = 0.0
    max_segment_difference = 0
    for index, case in enumerate(cases):
        case_id = index + 1
        rows = grows[index * count:(index + 1) * count]
        comparison = hrows[index * count:(index + 1) * count]
        proof.need((case["id"], case["view"], case["av_delay_ms"]) == (case_id, "short-axis", 90) and
                   re.fullmatch("[0-9a-f]{64}", case["input_sha256"]), "Wrong pose identity")
        for i, (a, b, ref, part) in enumerate(zip(rows, comparison, case["parts"], atlas["parts"])):
            proof.need((a["case_id"], a["id"], a["nv"], a["nt"]) ==
                       (case_id, i, len(part["positions"]) // 3, len(part["indices"]) // 3) and
                       ref["name"] == part["name"], "Wrong anatomical surface or request identity")
            proof.need(all(a[k] == b[k] for k in proof.FIELDS[:-4]), "Native host and QNX geometry differ")
        summary = proof.summarize_case(case, guest, rows)
        scale = case["mm_per_world_unit"]
        proof.need(math.isfinite(scale) and scale > 0 and math.isfinite(case["offset_mm"]), "Invalid atlas scale")
        max_perimeter_error = max(max_perimeter_error, summary["max_perimeter_error_world"])
        max_bound_error = max(max_bound_error, summary["max_bounds_error_world"])
        max_segment_difference = max(max_segment_difference, summary["segment_count_delta_max"])
        shown = {k:summary[k] for k in ("id", "view", "depth", "time_ms", "av_delay_ms", "input_sha256",
                                         "segments", "vertices", "triangles", "intersected_surfaces",
                                         "worker_compute_ns", "roundtrip_ns", "caller_pid", "worker_pid")}
        shown.update(mm_per_world_unit=scale, offset_mm=case["offset_mm"],
                     perimeter_mm=sum(r["length_u"] for r in rows) / proof.MICRO * scale,
                     parts=[dict(id=r["id"], segments=r["segments"], perimeter_mm=r["length_u"] / proof.MICRO * scale,
                                 worker_compute_ns=str(r["done_ns"] - r["recv_ns"])) for r in rows])
        report_cases.append(shown)
    return dict(schema=SCHEMA, guest_system=raw["guest_system"], guest_executable=raw["guest_executable"],
                guest_elf_sha256=fp, host_executable_sha256=raw["host_executable_sha256"],
                atlas_sha256=raw["atlas_sha256"], batch_sha256=raw["batch_sha256"],
                sources_sha256=raw["sources_sha256"], ipc_messages=len(grows),
                triangles_processed=sum(r["nt"] for r in grows), total_segments=sum(r["segments"] for r in grows),
                max_perimeter_error_world=max_perimeter_error, max_bounds_error_world=max_bound_error,
                segment_count_delta_max=max_segment_difference, parts=metadata, cases=report_cases)


def verify(directory, inputs=None):
    compressed = (directory / TRANSCRIPT).read_bytes()
    raw = json.loads(gzip.decompress(compressed))
    derived = measurements(raw)
    derived.update(transcript=TRANSCRIPT, transcript_sha256=proof.sha(compressed))
    proof.need(derived == json.loads((directory / REPORT).read_bytes()),
               "Saved stack differs from its native transcripts")
    if inputs:
        cases = proof.corpus(inputs)
        proof.need(cases == raw["cases"], "Regenerated plane, pose, input or browser contours differ")
        proof.need(proof.sha(batch_input(inputs, cases, len(derived["parts"]))) == raw["batch_sha256"],
                   "Regenerated wire payload differs")
    return derived


def capture(args):
    cases = proof.corpus(args.inputs)
    data = batch_input(args.inputs, cases, len(cases[0]["parts"]))
    opts = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8"]
    if args.ssh_config:
        opts.extend(["-F", str(args.ssh_config.resolve())])
    proof.need(re.fullmatch("[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*", args.qnx_ssh), "Invalid guest alias")
    ssh = ["ssh", "-T", *opts, args.qnx_ssh]

    def run(command, payload=None):
        return subprocess.run(command, input=payload, stdout=subprocess.PIPE,
                              check=True, timeout=160, cwd=ROOT).stdout

    receipt = json.loads((ROOT / "evidence/qnx-heart-sections.json").read_bytes())
    digest = receipt["guest_elf_sha256"]
    proof.need(re.fullmatch("[0-9a-f]{64}", digest), "Invalid worker fingerprint")
    remote = "/tmp/ecg-section-" + digest[:16]
    proof.need(remote == receipt["guest_executable"], "Invalid guest path")
    kernel = run([*ssh, "uname", "-srm"]).decode("ascii").strip()
    proof.need(kernel.startswith("QNX 8."), "Expected QNX 8 target")
    sha_result = run([*ssh, "openssl", "dgst", "-sha256", remote]).decode("ascii").split()
    proof.need(sha_result and sha_result[-1].lower() == digest, "Installed worker differs from the recorded one")
    with tempfile.TemporaryDirectory(dir=ROOT/"build", prefix="stack-host-") as work:
        run([sys.executable, "native/build.py", "section-host", "--output-dir", work])
        host = Path(work) / ("ecg-section-host.exe" if os.name == "nt" else "ecg-section-host")
        raw = dict(guest_system=kernel, guest_executable=remote, guest_elf_sha256=digest,
                   host_executable_sha256=proof.sha(host.read_bytes()), batch_sha256=proof.sha(data),
                   atlas_sha256=proof.sha((ROOT/"web/heart-anatomy.json").read_bytes().replace(b"\r\n", b"\n")),
                   sources_sha256=source_hashes(), cases=cases,
                   host=run([str(host)], data).decode("ascii"), qnx=run([*ssh, remote], data).decode("ascii"))
    derived = measurements(raw)
    compressed = gzip.compress(packed(raw), mtime=0)
    derived.update(transcript=TRANSCRIPT, transcript_sha256=proof.sha(compressed))
    args.output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output_dir, prefix=".stack-") as work:
        stage = Path(work)
        (stage / TRANSCRIPT).write_bytes(compressed)
        (stage / REPORT).write_bytes(packed(derived))
        verify(stage, args.inputs)
        os.replace(stage / TRANSCRIPT, args.output_dir / TRANSCRIPT)
        os.replace(stage / REPORT, args.output_dir / REPORT)
    return derived


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    actions = cli.add_subparsers(dest="action", required=True)
    collect = actions.add_parser("capture", help="Rebuild the host comparator and run one batch on the pinned guest.")
    collect.add_argument("--qnx-ssh", required=True)
    collect.add_argument("--ssh-config", type=Path)
    collect.add_argument("--inputs", type=Path, default=ROOT/"build/stack-input")
    collect.add_argument("--output-dir", type=Path, default=ROOT/"build/stack-capture")
    audit = actions.add_parser("verify", help="Reconstruct the display file from both native transcripts.")
    audit.add_argument("--evidence-dir", type=Path, default=ROOT/"evidence")
    audit.add_argument("--inputs", type=Path, help="Also check regenerated 3D inputs and calibration.")
    args = cli.parse_args()
    try:
        report = capture(args) if args.action == "capture" else verify(args.evidence_dir, args.inputs)
    except (KeyError, ValueError, OSError, EOFError, subprocess.SubprocessError) as exc:
        cli.exit(1, f"Slice stack verification failed: {exc}\n")
    print(f"PASS {len(report['cases'])} slices, {report['ipc_messages']} QNX IPC messages, "
          f"{report['triangles_processed']:,} tested triangles, {report['total_segments']:,} intersections.")


if __name__ == "__main__":
    main()
