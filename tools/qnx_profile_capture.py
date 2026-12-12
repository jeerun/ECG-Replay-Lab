"""Capture twelve native QNX triples or replay their losslessly packed standard output."""
import argparse
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import cerebral_target
import loadstep_target
from pump_target import require
from receipt_json import same_json
from tools.circulation_audit import ARMS

TRANSCRIPT_SCHEMA = "ecg-qnx-profile-stdout/v1"
PROFILE_SCHEMA = "ecg-qnx-timing-profile/v1"
TRANSCRIPT = "qnx-profile-stdout.json.gz"
PROFILE = "qnx-timing-profile.json"


def workers():
    sources = {}
    for kind, archive in (("loadstep", loadstep_target.ARCHIVE), ("cerebral", cerebral_target.ARCHIVE)):
        elf = json.loads(archive.read_bytes())["guest_elf_sha256"]
        require(re.fullmatch(r"[0-9a-f]{64}", elf), "Invalid reference ELF fingerprint.")
        sources[kind] = (f"/tmp/ecg-{kind}-{elf[:16]}", elf)
    return sources


def capture(ssh, step):
    def call(*args):
        return subprocess.run([*ssh, *args], stdin=subprocess.DEVNULL, capture_output=True,
                              check=True, timeout=15).stdout.decode("ascii")

    sources = workers()
    archive = {"schema": TRANSCRIPT_SCHEMA, "step_pct": step, "guest_system": call("uname", "-s", "-r", "-m").strip(),
               "checksums": {}, "bodies": {}, "headers": []}
    require(archive["guest_system"].startswith("QNX "), "Expected the QNX guest.")
    for kind, (remote, elf) in sources.items():
        checksum = call("openssl", "dgst", "-sha256", remote).strip()
        require(checksum.split() == [f"SHA2-256({remote})=", elf], f"{kind} ELF differs from the reference.")
        archive["checksums"][kind] = checksum
    for i in range(12):
        row = {}
        for arm in ARMS:
            kind = "loadstep" if arm == "heart" else "cerebral"
            option = str(step) if arm == "heart" else f"{step}:{80 if arm == 'low' else 320}"
            raw = call(sources[kind][0], option)
            header, sep, body = raw.partition("\n")
            require(sep and body, "Missing native stdout body.")
            digest = sha256(body.encode("ascii")).hexdigest()
            archive["bodies"].setdefault(digest, body)
            row[arm] = {"header": header, "body_sha256": digest}
        archive["headers"].append(row)
        print(f"Captured complete QNX run {i+1}/12.", flush=True)
    return archive


def reconstruct(raw):
    require(isinstance(raw, dict) and set(raw) == {"schema","step_pct","guest_system","checksums","bodies","headers"} and
            raw["schema"] == TRANSCRIPT_SCHEMA and isinstance(raw["guest_system"], str) and raw["guest_system"].startswith("QNX ") and
            isinstance(raw["headers"], list) and len(raw["headers"]) == 12 and isinstance(raw["checksums"], dict) and
            isinstance(raw["bodies"], dict) and type(raw["step_pct"]) is int and raw["step_pct"] in (75,145),
            "Invalid native batch capture.")
    sources = workers()
    step = raw["step_pct"]
    expected = {}
    for name, path in (("heart", loadstep_target.ARCHIVE), ("low", cerebral_target.ARCHIVE), ("high", cerebral_target.ARCHIVE)):
        matches = [case for case in json.loads(path.read_bytes())["cases"] if case["step_pct"] == step and
                   (name == "heart" or case["compliance_milli"] == (80 if name == "low" else 320))]
        expected[name] = matches[0]["receipt"]["waveform_sha256"]
    require(set(raw["bodies"]) == set(expected.values()), "Unexpected waveform bodies for the selected workload.")
    for kind, (remote, elf) in sources.items():
        require(isinstance(raw["checksums"].get(kind), str) and raw["checksums"][kind].split() == [f"SHA2-256({remote})=", elf], f"Invalid {kind} hash.")
    for digest, body in raw["bodies"].items():
        require(isinstance(body, str) and sha256(body.encode("ascii")).hexdigest() == digest, "A sampled waveform body changed.")
    result = {"schema": PROFILE_SCHEMA, "step_pct": step, "target_runs": 12, "runs": []}
    last_reply = 0
    for trio in raw["headers"]:
        require(isinstance(trio, dict) and set(trio) == set(ARMS), "Incomplete captured triple.")
        receipts = {}
        for arm in ARMS:
            entry = trio[arm]
            require(isinstance(entry, dict) and set(entry) == {"header", "body_sha256"} and
                    isinstance(entry["header"], str) and entry["body_sha256"] == expected[arm], "Unexpected waveform for this arm.")
            require("\n" not in entry["header"] and "\r" not in entry["header"], "Invalid native header.")
            output = (entry["header"] + "\n" + raw["bodies"][entry["body_sha256"]]).encode("ascii")
            if arm == "heart":
                decoded = loadstep_target.decode(output, step, "qnx", "live", sources["loadstep"][1])
            else:
                decoded = cerebral_target.decode(output, step, 80 if arm == "low" else 320, "qnx", "live", sources["cerebral"][1])
            receipt = decoded["receipt"]
            require(int(receipt["send_ns"]) >= last_reply and receipt["waveform_sha256"] == entry["body_sha256"],
                    "Native sequence overlaps or the waveform fingerprint is incorrect.")
            last_reply = int(receipt["reply_ns"])
            receipts[arm] = receipt
        result["runs"].append(receipts)
    return result


def verify_stdout(transcript_path, profile_dict):
    """Check the supplied full batch against every raw native response."""
    try:
        with gzip.open(transcript_path, "rb") as stream:
            payload = stream.read(8 * 1024**2 + 1)
        require(len(payload) <= 8 * 1024**2, "Unexpected transcript size.")
        reconstructed = reconstruct(json.loads(payload))
        require(same_json(reconstructed, profile_dict), "The saved profile differs from the native output.")
    except (EOFError, OSError, ValueError, KeyError, TypeError, IndexError) as error:
        raise ValueError(f"Could not verify native stdout: {error}") from error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    new = sub.add_parser("capture")
    new.add_argument("--qnx-ssh", required=True)
    new.add_argument("--ssh-config", type=Path)
    new.add_argument("--step-pct", type=int, choices=(75,145), default=145)
    new.add_argument("--directory", type=Path, required=True)
    verify = sub.add_parser("verify")
    verify.add_argument("--directory", type=Path, default=ROOT / "evidence")
    args = parser.parse_args()
    try:
        transcript = args.directory / TRANSCRIPT
        profile = args.directory / PROFILE
        if args.action == "capture":
            args.directory.parent.mkdir(exist_ok=True, parents=True)
            require(not args.directory.exists(), "Choose a new capture directory.")
            ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"]
            if args.ssh_config:
                ssh.extend(["-F", str(args.ssh_config)])
            raw = capture([*ssh, "--", args.qnx_ssh], args.step_pct)
            value = reconstruct(raw)
            with TemporaryDirectory(dir=args.directory.parent) as staging:
                out = Path(staging) / "capture"
                out.mkdir()
                (out / TRANSCRIPT).write_bytes(gzip.compress(json.dumps(raw, separators=(",", ":")).encode(), mtime=0))
                (out / PROFILE).write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
                out.rename(args.directory)
        else:
            verify_stdout(transcript, json.loads(profile.read_bytes()))
        print("PASS 36 native stdout responses reproduced all four guest clock readings and waveform fingerprints per call.")
    except (OSError, EOFError, KeyError, TypeError, ValueError, subprocess.SubprocessError) as exc:
        parser.exit(2, f"Native profile capture failed: {exc}\n")


if __name__ == "__main__":
    main()
