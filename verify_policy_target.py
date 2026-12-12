"""Cross-check the native policy sweep on QNX, or verify its archived transcript offline."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import uuid

ROOT = Path(__file__).resolve().parent
EVIDENCE = ROOT / "evidence"
STATES = ("WAITING", "LIVE", "STALE DATA", "SIGNAL LOST")
ARCHIVE = "qnx-policy-target-output.gz"
REPORT = "qnx-policy-target-proof.json"
POLICY_SOURCES = ("monitor.c", "monitor.h", "landmarks.c", "landmarks.h", "policy_replay.c")


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def canonical(output):
    return b"\n".join(output.splitlines()) + b"\n"


def corpus(evidence):
    atlas = json.loads((evidence / "qnx-policy-atlas.json").read_bytes())
    trace = evidence / "qnx-policy-trace.json"
    receipt = evidence / "qnx-policy-receipt.json"
    actual = {"trace_sha256": digest(trace.read_bytes()), "receipt_sha256": digest(receipt.read_bytes())}
    if not atlas["baseline_verified"] or any(atlas["sources"][k] != v for k, v in actual.items()):
        raise ValueError("Atlas does not match the two raw capture files.")
    return atlas, trace, receipt


def verify_transcript(output, atlas):
    """Independently match every native event and counter line against the selected atlas vector."""
    lo, hi = atlas["min_timeout_ms"], atlas["max_timeout_ms"]
    want, seen, counts = {}, {}, set()
    for group in atlas["ranges"]:
        vector = [atlas["transitions"][index] for index in group["vector"]]
        for setting in range(group["min_ms"], group["max_ms"] + 1):
            if setting in want or not lo <= setting <= hi:
                raise ValueError("Overlapping or out-of-range policy interval.")
            want[setting], seen[setting] = vector, 0
    if set(want) != set(range(lo, hi + 1)):
        raise ValueError("Missing timeout in the atlas.")
    for line in output.decode("ascii").splitlines():
        fields = line.split()
        if not fields:
            raise ValueError("Empty native transcript row.")
        if fields[0] == "C" and len(fields) == 4:
            setting, packets, ticks = map(int, fields[1:])
            if (setting not in want or setting in counts or packets != atlas["packet_count"]
                    or ticks != atlas["timer_count"] or seen[setting] != len(want[setting])):
                raise ValueError("Incomplete or inconsistent native receiver counters.")
            counts.add(setting)
        elif fields[0] == "E" and len(fields) == 5:
            setting, event, state = map(int, fields[1:4])
            if setting not in want or setting in counts or seen[setting] >= len(want[setting]):
                raise ValueError("Unexpected native transition.")
            t = want[setting][seen[setting]]
            if not 0 <= state < len(STATES) or (STATES[state], event, fields[4]) != (t["state"], t["event_index"], t["at_ns"]):
                raise ValueError(f"Native transition differs at timeout {setting} ms.")
            seen[setting] += 1
        else:
            raise ValueError("Unrecognized native transcript row.")
    if counts != set(want):
        raise ValueError("Missing final native receiver counters.")
    return len(counts), sum(seen.values())


def source_hashes():
    return {name: digest((ROOT / "native" / name).read_bytes()) for name in POLICY_SOURCES}


def verify_archive(evidence=EVIDENCE):
    atlas, _, _ = corpus(evidence)
    proof = json.loads((evidence / REPORT).read_bytes())
    output = gzip.decompress((evidence / ARCHIVE).read_bytes())
    n, events = verify_transcript(output, atlas)
    expected = {
        "schema": "ecg-replay-lab/policy-target-proof/v1", "run_id": atlas["run_id"],
        "trace_sha256": atlas["sources"]["trace_sha256"], "receipt_sha256": atlas["sources"]["receipt_sha256"],
        "host_output_sha256": digest(output), "guest_output_sha256": digest(output),
        "timeout_settings": n, "transition_rows": events, "native_sources_sha256": source_hashes(),
    }
    if any(proof.get(k) != v for k, v in expected.items()):
        raise ValueError("Target proof metadata, source, or archived transcript differs.")
    if not proof["guest_system"].startswith("QNX ") or proof["guest_elf_sha256"] != proof["cross_built_elf_sha256"]:
        raise ValueError("The recorded QNX binary identities differ.")
    return n, events


def target_run(args):
    from policy_lab import load_inputs
    atlas, trace, receipt = corpus(args.evidence_dir)
    loaded = load_inputs(receipt, trace)
    if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*", args.qnx_ssh):
        raise ValueError("Invalid SSH destination.")
    transport = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8"]
    if args.ssh_config:
        transport += ["-F", str(args.ssh_config.resolve())]
    ssh = ["ssh", "-T", *transport, args.qnx_ssh]
    def out(command, input_bytes=None):
        return subprocess.run(command, input=input_bytes, stdout=subprocess.PIPE, check=True, timeout=120).stdout
    (ROOT / "build").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT / "build", prefix="policy-cross-check-") as temp:
        work = Path(temp)
        for mode in ("policy-replay", "qnx-policy-replay"):
            subprocess.run([sys.executable, str(ROOT / "native/build.py"), mode, "--output-dir", str(work)], check=True)
        host = work / ("ecg-policy-replay.exe" if os.name == "nt" else "ecg-policy-replay")
        elf = work / "ecg-policy-replay-qnx"
        host_result = canonical(out([str(host), *loaded.native_args], loaded.native_input))
        local_elf_hash = digest(elf.read_bytes())
        remote_path = "/tmp/ecg-policy-verify-" + uuid.uuid4().hex
        guest_system = out([*ssh, "uname -srm"]).decode("ascii").strip()
        if not guest_system.startswith("QNX "):
            raise ValueError("Target did not identify itself as QNX.")
        out(["scp", "-O", *transport, str(elf), args.qnx_ssh + ":" + remote_path])
        try:
            out([*ssh, "chmod", "700", remote_path])
            guest_elf_hash = digest(out([*ssh, "cat", remote_path]))
            if guest_elf_hash != local_elf_hash:
                raise ValueError("Uploaded replay executable did not match the cross-built ELF.")
            target_result = canonical(out([*ssh, remote_path, *loaded.native_args], loaded.native_input))
        finally:
            out([*ssh, "rm", "-f", remote_path])
        if host_result != target_result:
            raise ValueError("Host and QNX replay transcripts differ.")
        settings, transitions = verify_transcript(target_result, atlas)
        proof = {
            "schema": "ecg-replay-lab/policy-target-proof/v1", "run_id": atlas["run_id"],
            "guest_system": guest_system, "timeout_settings": settings, "transition_rows": transitions,
            "min_timeout_ms": atlas["min_timeout_ms"], "max_timeout_ms": atlas["max_timeout_ms"],
            "packet_count_per_setting": atlas["packet_count"], "timer_count_per_setting": atlas["timer_count"],
            "trace_sha256": atlas["sources"]["trace_sha256"], "receipt_sha256": atlas["sources"]["receipt_sha256"],
            "cross_built_elf_sha256": local_elf_hash, "guest_elf_sha256": guest_elf_hash,
            "host_executable_sha256": digest(host.read_bytes()), "native_input_sha256": digest(loaded.native_input),
            "host_output_sha256": digest(host_result), "guest_output_sha256": digest(target_result),
            "native_sources_sha256": source_hashes(), "transcript": ARCHIVE,
            "comparison": "Exact match of event, state, guest clock and counters after normalizing line endings to LF",
        }
        args.output_dir.mkdir(exist_ok=True, parents=True)
        (args.output_dir / ARCHIVE).write_bytes(gzip.compress(target_result, mtime=0))
        (args.output_dir / REPORT).write_text(json.dumps(proof, indent=2)+"\n", encoding="utf-8", newline="\n")
        return settings, transitions


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", help="Run the sweep again on this SSH target; default verifies the archive.")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--evidence-dir", type=Path, default=EVIDENCE)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "build/target-policy-proof")
    args = parser.parse_args()
    try:
        settings, transitions = target_run(args) if args.qnx_ssh else verify_archive(args.evidence_dir)
    except (OSError, ValueError, KeyError, IndexError, subprocess.SubprocessError) as exc:
        parser.exit(1, f"Policy verification failed: {exc}\n")
    print(f"PASS {settings} timeout settings, {transitions} native transitions and all receiver counters.")
