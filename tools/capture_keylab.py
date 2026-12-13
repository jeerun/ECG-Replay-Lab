"""Record or independently verify the two-worker QNX cache key experiment."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))
from tools import capture_qnx_cache as probe, guest_probe, host_cache_example as cache
from tools.capture_cache_map import GRIDS
from tools.capture_qnx_cache import require

SCHEMA = "ecg-qnx-keylab/v1"
SOURCE = ("keylab_target.c",)
LIMIT = 1024 * 1024
FIELDS = ("text", "time_ms", "pid", "waveform", "index")


def readings():
    return cache.resolve(dict(schema=cache.SCHEMA, requests=[
        dict(signal=signal, requested_ms=i * step)
        for signals, count, step in GRIDS for signal in signals for i in range(count)
    ]))


def scores(items, workers=None):
    """Count matching ordered pairs by grouping tuples, independently of the C pair loop."""
    rows = []
    for item in items:
        r = item["shown"]
        for pid in workers or (r["pid"],):
            rows.append((item["text"], r["time_ms"], pid, r["waveform"], r["index"]))
    n = len(rows)
    require(len({r[2:] for r in rows}) == n, "Ambiguous identity in the sample table.")
    wrong = []
    for mask in range(1 << len(FIELDS)):
        fields = tuple(i for i in range(len(FIELDS)) if mask & (1 << i))
        groups = Counter(tuple(r[i] for i in fields) for r in rows)
        # Only the diagonal is an exact repeat. Every other hit is a wrong read.
        wrong.append(sum(k * (k - 1) for k in groups.values()))
    return [n * n, n, *wrong]


def check(study):
    required = {"schema", "source_sha256", "cross_built_elf_sha256", "guest_elf_sha256", "stdout_sha256", "stdout"}
    require(type(study) is dict and set(study) == required and study["schema"] == SCHEMA, "Invalid Key lab receipt.")
    require(study["source_sha256"] == guest_probe.fingerprints(SOURCE), "Different native probe source.")
    elf = study["guest_elf_sha256"]
    require(isinstance(elf, str) and re.fullmatch("[0-9a-f]{64}", elf)
            and study["cross_built_elf_sha256"] == elf, "Different QNX executable.")
    output = study["stdout"]
    require(isinstance(output, str) and output.isascii() and len(output) < LIMIT and output.endswith("\n")
            and sha256(output.encode()).hexdigest() == study["stdout_sha256"], "Different QNX output.")
    items = readings()
    digest = sha256(probe.encode([items])).hexdigest()
    lines = output[:-1].split("\n")
    require(len(lines) == 4 + 2 * len(items) + 6 and lines[:3] == [
        "SYSTEM QNX 8.0.0 x86pc", "ELF " + elf, "ROWS " + digest], "Different platform or samples.")
    header = lines[3].split(" ")
    require(len(header) == 7 and header[0] == "KEYLAB1" and header[-1] == str(len(items)) and
            all(re.fullmatch("[1-9][0-9]{0,9}", s) and int(s) < 2**31 for s in (header[1], header[2], header[4])) and
            all(re.fullmatch("0|[1-9][0-9]{0,9}", s) and int(s) < 2**31 for s in (header[3], header[5])),
            "Invalid controller or worker header.")
    workers = (int(header[2]), int(header[4]))
    require(len({int(header[1]), *workers}) == 3, "Replay needs two distinct worker PIDs.")
    last = 0
    for i, item in enumerate(items):
        r = item["shown"]
        for lane, pid in enumerate(workers):
            fields = lines[4 + 2 * i + lane].split(" ")
            wanted = ["R", lane, i, pid, r["waveform"], r["index"], r["time_ms"], round(1e8 * r["value"])]
            require(len(fields) == 12 and fields[:8] == list(map(str, wanted)),
                    f"Wrong worker or sample at reply {2*i+lane+1}.")
            require(all(re.fullmatch("[1-9][0-9]{0,18}", s) for s in fields[-4:]), "Invalid guest timestamp.")
            sent, received, reply, returned = map(int, fields[-4:])
            require(last <= sent <= received <= reply <= returned < 2**63 and 0 < returned - sent < 2**53,
                    "Invalid QNX clock order.")
            last = returned
    result = []
    for scene, lanes in enumerate((None, workers)):
        plots = []
        start = 0
        for w, (signals, count, step) in enumerate(GRIDS):
            stop = start + len(signals) * count
            values = scores(items[start:stop], lanes)
            actual = lines[-6 + scene * 3 + w]
            require(actual == " ".join(map(str, ["K", scene, w, *values])),
                    f"Cache key counts differ in scenario {scene}, widget {w}.")
            plots.append(values)
            start = stop
        result.append(list(map(sum, zip(*plots))))
    return result


def capture(ssh):
    sources = guest_probe.fingerprints(SOURCE)
    wire = probe.encode([readings()])
    program = guest_probe.build("keylab")
    require(guest_probe.fingerprints(SOURCE) == sources, "Probe source changed during the build.")
    exe = sha256(program).hexdigest()
    raw = probe.run_guest(ssh, program, wire)
    return dict(schema=SCHEMA, source_sha256=sources, cross_built_elf_sha256=exe,
                guest_elf_sha256=exe, stdout=raw.decode("ascii"), stdout_sha256=sha256(raw).hexdigest())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--verify", type=Path, metavar="RECEIPT.json")
    mode.add_argument("--qnx-ssh", metavar="ALIAS")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path, metavar="NEW.json")
    options = parser.parse_args(argv)
    try:
        if options.verify:
            require(not (options.ssh_config or options.out) and options.verify.is_file() and
                    options.verify.stat().st_size <= LIMIT, "Choose a Key lab receipt up to 1 MiB.")
            study = json.loads(options.verify.read_text(encoding="utf-8-sig"))
        else:
            require(options.out and not options.out.exists() and options.out.parent.is_dir(),
                    "Provide --out with an unused file name in an existing folder.")
            study = capture(guest_probe.ssh_command(options.qnx_ssh, options.ssh_config))
        totals = check(study)
        if options.out:
            with options.out.open("x", encoding="utf-8", newline="\n") as f:
                json.dump(study, f, indent=2)
                f.write("\n")
        print("Verified 2,270 QNX replies from two processes and 32 keys per scenario.")
        for label, values in zip(("Original workers", "Two replay workers"), totals):
            print(f"{label} · {values[0]:,} ordered pairs · {values[2:].count(0)} passing keys · "
                  f"{values[2+6]:,} incorrect with PID + time")
    except (OSError, ValueError, RecursionError, subprocess.SubprocessError) as exc:
        parser.exit(2, f"Key lab verification failed. {exc}\n")


if __name__ == "__main__":
    main()
