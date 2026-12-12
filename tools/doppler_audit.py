"""Reconstruct pulsed Doppler evidence from native QNX and host transcripts."""
import argparse
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from doppler_target import ARCHIVE, decode, require, verify_case
from receipt_json import same_json
from tools.pump_audit import verify as verify_pump

TRANSCRIPT = ROOT / "evidence/qnx-doppler-transcripts.json.gz"
PRESETS = ((0, 8000), (60, 8000), (0, 2000), (45, 4000))
SOURCES = ("native/pump_model.h", "native/pump_model.c", "native/doppler_target.c")


def serialized(value):
    return (json.dumps(value, separators=(",", ":"), allow_nan=False) + "\n").encode("ascii")


def source_fingerprints():
    return {path: sha256((ROOT / path).read_bytes().replace(b"\r\n", b"\n")).hexdigest()
            for path in SOURCES}


def render(transcript):
    guest = transcript["guest_elf_sha256"]
    require(re.fullmatch("[0-9a-f]{64}", guest) and transcript["guest_system"].startswith("QNX "),
            "Invalid QNX target identification.")
    require(re.fullmatch("[0-9a-f]{64}", transcript["host_sha256"]), "Invalid host executable fingerprint.")
    require(transcript["sources_sha256"] == source_fingerprints(), "Solver source changed since capture.")
    require([(r["angle_deg"], r["prf_hz"]) for r in transcript["runs"]] == list(PRESETS),
            "Missing or reordered Doppler setting.")
    cases, comparisons = [], []
    for run in transcript["runs"]:
        angle, prf = run["angle_deg"], run["prf_hz"]
        observed = decode(run["qnx"].encode("ascii"), angle, prf, "qnx", "recorded", guest)
        host = decode(run["host"].encode("ascii"), angle, prf, "host", "comparator", None)
        # These are comparisons of the archived builds. Both are separately
        # checked against independent reconstruction from the pump source beat.
        require(observed["receipt"]["waveform_sha256"] == host["receipt"]["waveform_sha256"],
                "Archived host and QNX Doppler payloads differ.")
        cases.append(observed)
        comparisons.append({"angle_deg": angle, "prf_hz": prf, "iq_count": host["iq_count"],
                            "iq_sha256": host["receipt"]["iq_sha256"],
                            "waveform_sha256": host["receipt"]["waveform_sha256"]})
    return {"schema": "ecg-doppler-archive/v1", "guest_elf_sha256": guest,
            "guest_system": transcript["guest_system"], "guest_executable": "/tmp/ecg-doppler-" + guest[:16],
            "host_elf_or_exe_sha256": transcript["host_sha256"], "sources_sha256": transcript["sources_sha256"],
            "host_comparisons": comparisons, "cases": cases}


def verify():
    # Check the companion flow samples and native valve events against their original wire data.
    verify_pump()
    packed = TRANSCRIPT.read_bytes()
    output = render(json.loads(gzip.decompress(packed)))
    output["transcript_sha256"] = sha256(packed).hexdigest()
    require(same_json(json.loads(ARCHIVE.read_bytes()), output),
            "Published archive disagrees with its native transcripts.")
    return output


def write_capture(transcript, destination):
    output = render(transcript)
    packed = gzip.compress(serialized(transcript), mtime=0)
    output["transcript_sha256"] = sha256(packed).hexdigest()
    destination.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=destination, prefix=".doppler-") as scratch:
        raw = Path(scratch) / TRANSCRIPT.name
        archive = Path(scratch) / ARCHIVE.name
        raw.write_bytes(packed)
        archive.write_bytes(serialized(output))
        raw.replace(destination / raw.name)
        archive.replace(destination / archive.name)
    return output


def capture(args):
    require(args.qnx_ssh and re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.@:-]*", args.qnx_ssh),
            "Specify a QNX SSH alias or destination.")
    ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"]
    if args.ssh_config:
        ssh.extend(["-F", str(args.ssh_config.resolve())])
    ssh.append(args.qnx_ssh)
    host = ROOT / "build" / ("ecg-doppler-host.exe" if sys.platform == "win32" else "ecg-doppler-host")
    guest = sha256((ROOT / "build/ecg-doppler-qnx").read_bytes()).hexdigest()
    remote = "/tmp/ecg-doppler-" + guest[:16]

    def command(arguments):
        result = subprocess.run(arguments, cwd=ROOT, input=b"", capture_output=True, check=True, timeout=15)
        return result.stdout.decode("ascii").replace("\r\n", "\n")

    require(command([*ssh, "openssl", "dgst", "-sha256", remote]).split()[-1].lower() == guest,
            "Install the verified Doppler executable on the guest before acquiring.")
    transcript = {"guest_system": command([*ssh, "uname", "-srm"]).strip(), "guest_elf_sha256": guest,
                  "host_sha256": sha256(host.read_bytes()).hexdigest(), "sources_sha256": source_fingerprints(),
                  "runs": []}
    for angle, prf in PRESETS:
        arguments = [str(angle), str(prf)]
        transcript["runs"].append({"angle_deg": angle, "prf_hz": prf,
                                   "qnx": command([*ssh, remote, *arguments]),
                                   "host": command([str(host), *arguments])})
    return write_capture(transcript, args.output_dir)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["verify", "capture"])
    parser.add_argument("export", nargs="?", type=Path, help="Study JSON downloaded from the Doppler console")
    parser.add_argument("--qnx-ssh")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "build/doppler-capture")
    args = parser.parse_args()
    if args.mode == "capture" and args.export:
        parser.error("An export path applies only to verification.")
    try:
        data = verify() if args.mode == "verify" else capture(args)
        cases = data["cases"]
        if args.export:
            cases = [verify_case(json.loads(args.export.read_bytes()), data["guest_elf_sha256"])]
        for case in cases:
            receipt = case["receipt"]
            print(f"PASS {case['angle_deg']} deg at {case['prf_hz']} Hz, {case['iq_count']} complex samples, "
                  f"{case['summary']['aliased_pulses']} folded pulse intervals, "
                  f"QNX {receipt['caller_pid']} -> {receipt['worker_pid']}, "
                  f"send-to-reply {receipt['roundtrip_ns']/1e6:.3f} ms")
    except (ValueError, OSError, TypeError, KeyError, IndexError, OverflowError, subprocess.SubprocessError) as exc:
        parser.exit(1, f"Doppler verification failed: {exc}\n")
