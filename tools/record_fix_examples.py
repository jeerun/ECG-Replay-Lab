"""Record the two synthetic fix checks and six independent prefix runs.

Uses the C compiler on this host and a configured QNX 8.0 x86-64 guest.
Writes a new folder for local review. It never replaces published evidence.
"""
import argparse
from base64 import b64encode
import json
from pathlib import Path
import platform
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from tools.check_receiver import check, digest
from tools.guest_probe import ssh_command
from tools.isolate_receiver import isolate
from tools.trace_receiver import capture


def compact_ipc(record, reference):
    """Keep the message log header and encode each timestamp delta in unsigned LEB128.

    The other columns must match the entire direct receiver CSV. The viewer
    checks the original log digest again after rebuilding the original bytes.
    """
    packed = record.copy()
    log = packed.pop("log").splitlines()
    lines = reference.splitlines()[1:]
    clocks = bytearray()
    last = 0
    for i, (row, display) in enumerate(zip(log[3:], lines, strict=True), 1):
        values = row.split(" ")
        if values[0] != str(i) or ",".join(values[1:5]) != display or len(values) != 9:
            raise ValueError("The IPC run changed the direct display or arrival.")
        for stamp in map(int, values[5:]):
            delta = stamp - last
            if delta < 0 or stamp > 26000000000:
                raise ValueError("Invalid message time.")
            last = stamp
            while delta >= 128:
                clocks.append((delta & 127) | 128)
                delta >>= 7
            clocks.append(delta)
    packed["header"] = "\n".join(log[:3]) + "\n"
    packed["intervals"] = b64encode(clocks).decode("ascii")
    return packed


def record_messages(out, ssh, header):
    bundle = {"schema": "ecg-fix-ipc/v1", "probe": (ROOT / "native/receiver_ipc.c").read_text("ascii"),
              "runs": [{}, {}], "full": [{}, {}]}
    for variant in ("trial", "guard"):
        folder = out / variant
        for scope, path in (("runs", folder / "257.csv"), ("full", folder / "full-control/packets.csv")):
            reference = (folder / ("257" if scope == "runs" else "full-control") / "qnx.csv").read_text("ascii")
            for pair in bundle[scope]:
                with tempfile.TemporaryDirectory(dir=ROOT / "build") as tmp:
                    record = capture(Path(tmp), path, header if variant == "trial" else None, 100000, ssh)
                packed = compact_ipc(record, reference)
                pair[variant] = packed if scope == "full" else record
    return bundle


def collect(out, ssh):
    out.mkdir()
    header = ROOT / "examples/packet-timing/slot-zero.h"
    examples = {"schema": "ecg-fix-examples/v1", "host": platform.system(),
                "header": header.read_text("ascii"), "versions": {}}
    for key in ("trial", "guard"):
        trial = key == "trial"
        folder = out / key
        summary = isolate(None, None, folder, example=True, trial_fix=trial, ssh=ssh)
        if (summary["original_lines"] != [19999, 20000, 20001] or not summary["control_pass"]
                or summary["full_pass"] == trial):
            raise ValueError("Unexpected verdict for the replacement.")
        data = json.loads((folder / "validation.json").read_bytes())
        full = data["full"]
        candidate = full["candidate"]
        host, qnx = [candidate[k].splitlines()[1:] for k in ("host", "qnx")]
        # Preserve every differing QNX display with its CSV line. The viewer
        # reconstructs the full CSV and checks its original SHA-256.
        changes = [[i, int(b.split(",")[-1])] for i, (a, b)
                   in enumerate(zip(host, qnx, strict=True), 2) if a != b]
        if changes != ([[i + 1, i - 1] for i in range(256, 20001, 256)] if trial else []):
            raise ValueError("Unexpected display changes in the target run.")
        prefixes = []
        for size in (255, 256, 257):
            source, dest = folder / f"{size}.csv", folder / str(size)
            lines = [",".join(r.split(",")[:3]) for r in full["input"].splitlines()[:size+1]]
            source.write_bytes(("\n".join(lines) + "\n").encode("ascii"))
            status = check(source, dest, header if trial else None, ssh)
            if status != int(trial and size >= 256):
                raise ValueError("Unexpected prefix verdict.")
            for name in ("host", "qnx"):
                expected = "\n".join(candidate[name].splitlines()[:size+1]) + "\n"
                if (dest / (name + ".csv")).read_text("ascii") != expected:
                    raise ValueError("The fresh prefix replay differs from the full capture.")
            prefixes.append(json.loads((dest / "receiver.json").read_bytes()))
        examples["versions"][key] = {
            "original_lines": data["original_lines"], "reduced": data["reduced"],
            "full": {"original": full["original"]["receipt"], "candidate": candidate["receipt"],
                     "changes": changes}, "prefixes": prefixes}
    encoded = (json.dumps(examples, indent=2) + "\n").encode("ascii")
    path = out / "qnx-fix-validation.json"
    path.write_bytes(encoded)
    print("Saved", path, "SHA-256", digest(encoded))
    messages = record_messages(out, ssh, header)
    encoded = (json.dumps(messages, indent=2) + "\n").encode("ascii")
    path = out / "qnx-receiver-ipc.json"
    path.write_bytes(encoded)
    print("Saved", path, "SHA-256", digest(encoded))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    p.add_argument("--ssh-config", type=Path)
    p.add_argument("--out", type=Path, required=True, help="new folder with an existing parent")
    args = p.parse_args()
    try:
        collect(args.out, ssh_command(args.qnx_ssh, args.ssh_config))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        p.exit(2, f"Cannot record the examples. {error}\n")
