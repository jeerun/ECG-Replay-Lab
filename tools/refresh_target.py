"""Audit closing-gap visibility on the QNX guest or recheck a saved capture offline."""
import argparse
from hashlib import sha256
import gzip
import json
from pathlib import Path
import re
import shlex
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from loadstep_target import ARCHIVE, SETTINGS, decode
from pump_target import require
from receipt_json import same_json
from tools.loadstep_audit import TRANSCRIPT, audit_export, reconstruct

AUDITOR = ROOT / "native/refresh_phase.awk"
PERIODS = (4, 8, 12, 16, 20, 24, 32, 40)
SCHEMA = "ecg-refresh-target/v1"
DEFAULT = ROOT / "evidence/refresh-target.json"


def digest(raw):
    return sha256(raw).hexdigest()


def awk_bytes():
    return AUDITOR.read_bytes().replace(b"\r\n", b"\n")


def known_inputs():
    packed = TRANSCRIPT.read_bytes()
    archive = reconstruct(packed)
    require(same_json(archive, json.loads(ARCHIVE.read_bytes())), "The published archive differs from native stdout.")
    return archive, json.loads(gzip.decompress(packed))["runs"]


def capture_on_guest(ssh, archive):
    elf = archive["guest_elf_sha256"]
    solver = "/tmp/ecg-loadstep-" + elf[:16]
    require(re.fullmatch(r"[0-9a-f]{64}", elf) and solver == archive["guest_executable"], "Invalid solver identity.")
    auditor = awk_bytes().decode("ascii")
    script = """set -eu
export LC_ALL=C
umask 077
tmp=$(mktemp -d /tmp/ecg-refresh.XXXXXXXX)
trap 'cd /; rm -f "$tmp/75" "$tmp/145" "$tmp/phase.awk"; rmdir "$tmp"' EXIT
cd "$tmp"
cat > phase.awk <<'REFRESH_AWK'
""" + auditor + """REFRESH_AWK
file_digest() { openssl dgst -sha256 "$1" | awk '{print $NF}'; }
solver=""" + shlex.quote(solver) + """
elf=$(file_digest "$solver")
[ "$elf" = """ + shlex.quote(elf) + """ ]
printf 'REFRESH1\nSYSTEM %s\nAUDITOR %s\nSOLVER %s\n' "$(uname -srm)" "$(file_digest phase.awk)" "$elf"
for load in 75 145; do
    "$solver" "$load" > "$load"
    wave=$(tail -n +2 "$load" | openssl dgst -sha256 | awk '{print $NF}')
    printf 'SOURCE %s %s %s %s\n' "$load" "$(file_digest "$load")" "$wave" "$(head -n 1 "$load")"
done
awk -f phase.awk 75 145
"""
    proc = subprocess.run([*ssh, "sh", "-s"], input=script.encode("ascii"), capture_output=True, timeout=30)
    if proc.returncode:
        detail = proc.stderr.decode("ascii", "replace").strip()
        raise RuntimeError("Guest acquisition or phase audit failed" + (": " + detail[:400] if detail else "."))
    return proc.stdout.decode("ascii")


def rebuild(stdout, archive, originals):
    """Bind the fresh process headers to both original full waveform byte streams."""
    require(isinstance(stdout, str) and stdout.isascii() and len(stdout) <= 64*1024, "Invalid guest audit stdout.")
    lines = stdout.splitlines()
    system = archive["guest_system"]
    elf = archive["guest_elf_sha256"]
    auditor = digest(awk_bytes())
    expected = ["REFRESH1", "SYSTEM " + system, "AUDITOR " + auditor, "SOLVER " + elf]
    require(lines[:4] == expected, "Guest platform, solver or auditor fingerprint differs.")
    runs = []
    previous_reply = 0
    for i, load in enumerate(SETTINGS):
        source = lines[4+i].split(" ", 4)
        require(len(source) == 5 and source[:2] == ["SOURCE", str(load)], "Missing source run.")
        _, _, stdout_hash, wave_hash, header = source
        require(re.fullmatch(r"LOADSTEP1 qnx (?:[1-9][0-9]{0,19} ){6}" + str(load), header),
                "Malformed fresh load-step process header.")
        fields = header.split()
        require(all(int(pid) <= 0x7fffffff for pid in fields[2:4]) and all(int(t) < 2**64 for t in fields[4:8]),
                "Invalid native process identity or monotonic timestamp.")
        original = originals[i]
        require(original["step_pct"] == load, "The archived source load differs.")
        body = original["qnx"].partition("\n")[2].encode("ascii")
        fresh = (header + "\n").encode("ascii") + body
        require(digest(fresh) == stdout_hash and digest(body) == wave_hash, "A native console or waveform digest differs.")
        run = audit_export(decode(fresh, load, "qnx", "live", elf), archive)
        receipt = run["receipt"]
        require(previous_reply <= int(receipt["send_ns"]), "Guest runs overlap or are out of order.")
        previous_reply = int(receipt["reply_ns"])
        runs.append({"step_pct":load, "header":header, "waveform_sha256":wave_hash, "stdout_sha256":stdout_hash})
        expected.append(f"SOURCE {load} {stdout_hash} {wave_hash} {header}")
    summary = []
    for i in range(13):
        beat = i + 1
        arms = [r["beats"][i] for r in archive["cases"]]
        close = [next(e["time_ms"] for e in arm["events"] if e["kind"] == "aortic_close") for arm in arms]
        times = [a["time_ms"] for a,b in zip(arms[0]["samples"], arms[1]["samples"])
                 if min(close) <= a["time_ms"] <= max(close) and a["aortic_open"] != b["aortic_open"]]
        expected.append(" ".join(map(str, ["BEAT", beat, int(4*close[0]), int(4*close[1]), len(times), *times])))
        phases = []
        for period in PERIODS:
            mask = sum(1 << (p//4) for p in {t % period for t in times})
            phases.append({"periodMs":period, "mask":mask})
            expected.append(f"PHASE {beat} {period} {mask}")
        summary.append({"beat":beat, "close75Ms":close[0], "close145Ms":close[1], "closingSamplesMs":times, "phases":phases})
    require(stdout == "\n".join(expected) + "\n", "Guest phase records differ from the native source replay.")
    return {"schema":SCHEMA, "guest_system":system, "auditor_sha256":auditor, "guest_elf_sha256":elf, "runs":runs,
            "periods_ms":list(PERIODS), "beats":summary, "stdout":stdout, "stdout_sha256":digest(stdout.encode("ascii"))}


def capture(ssh):
    """Run the attested solver twice and calculate visibility on the configured QNX guest."""
    if not ssh:
        raise RuntimeError("Connect a QNX guest to acquire a fresh refresh audit.")
    archive, transcripts = known_inputs()
    try:
        return rebuild(capture_on_guest(ssh, archive), archive, transcripts)
    except subprocess.TimeoutExpired:
        raise RuntimeError("The QNX refresh audit timed out.") from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path, nargs="?", default=None, help="Saved audit to recheck offline.")
    parser.add_argument("--qnx-ssh", metavar="HOST", help="Run two fresh solvers and the audit on this target.")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path, help="Create a new capture file (exclusive).")
    args = parser.parse_args()
    if args.qnx_ssh:
        if args.recording or not args.out:
            parser.error("Guest acquisition requires --out and accepts no saved recording.")
        if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9._@:-]*", args.qnx_ssh):
            parser.error("Choose an SSH host or configured alias.")
    elif args.out or args.ssh_config:
        parser.error("--out and --ssh-config apply to guest acquisition.")
    try:
        if args.qnx_ssh:
            ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"]
            if args.ssh_config:
                ssh.extend(["-F", str(args.ssh_config)])
            checked = capture([*ssh, args.qnx_ssh])
            with args.out.open("x", encoding="ascii", newline="\n") as out:
                json.dump(checked, out, separators=(",", ":"))
                out.write("\n")
        else:
            archive, transcripts = known_inputs()
            path = args.recording or DEFAULT
            require(path.stat().st_size <= 256 * 1024, "Choose a refresh audit of at most 256 KiB.")
            saved = json.loads(path.read_bytes())
            checked = rebuild(saved["stdout"], archive, transcripts)
            require(same_json(saved, checked), "The saved phase table or metadata differs from the validated guest record.")
        print(f"Verified two native QNX acquisitions and {len(checked['beats'])*len(PERIODS)} beat/cadence phase masks.")
        print("Guest stdout SHA-256", checked["stdout_sha256"])
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired, KeyError, IndexError, TypeError) as error:
        parser.exit(2, f"Refresh audit failed: {error}\n")


if __name__ == "__main__":
    main()
