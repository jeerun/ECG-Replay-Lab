"""Record a QNX widget-cache replay or check one offline. Python 3 standard library.

Default recording: 48 requests, four reduced pairs and their eight singletons,
each with three cache policies. A custom sequence runs as one cold batch.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))
from tools import guest_probe, host_cache_example as cache

SCHEMA = "ecg-qnx-cache/v1"
SOURCE = ("cache_target.c",)
# Split a regular file. Neither paths nor shell code come from the request list.
COMMAND = """set -eu
export LC_ALL=C
umask 077
dir=$(mktemp -d /tmp/ecg-cache.XXXXXXXX)
trap 'rm -f "$dir/all" "$dir/test" "$dir/rows"; rmdir "$dir"' EXIT
cat > "$dir/all"
dd if="$dir/all" of="$dir/test" bs=BINARY_BYTES count=1 2>/dev/null
dd if="$dir/all" of="$dir/rows" bs=BINARY_BYTES skip=1 2>/dev/null
exe=$(openssl dgst -sha256 "$dir/test" | awk '{print $NF}')
rows=$(openssl dgst -sha256 "$dir/rows" | awk '{print $NF}')
[ "$exe" = "BINARY_HASH" ] && [ "$rows" = "ROWS_HASH" ] || exit 1
chmod 700 "$dir/test"
echo SYSTEM $(uname -srm)
echo ELF "$exe"
echo ROWS "$rows"
"$dir/test" < "$dir/rows"
"""


def require(ok, message):
    if not ok:
        raise ValueError(message)


def batches(sequence):
    resolved = cache.resolve(cache.example() if sequence is None else sequence)
    groups = [resolved]
    if sequence is None:
        # Last pair crosses the boundary from the last beat row to the first.
        for first, second in ((8, 9), (21, 22), (42, 43), (15, 0)):
            a, b = resolved[first], resolved[second]
            groups.extend(([a], [b], [a, b]))
    return groups


def encode(groups):
    rows = [str(sum(len(g) for g in groups))]
    for batch in groups:
        for i, item in enumerate(batch):
            widget = ("heart", "lungs", "brain").index(item["signal"].split("/")[0])
            row = item["shown"]
            value = round(row["value"] * 100000000)
            require(value / 100000000 == row["value"] and value % 10000000 != 5000000,
                    "Expected exact non-tie QNX values with up to eight decimals.")
            rows.append(f'{int(i==0)} {widget} {row["pid"]} {row["waveform"]} {row["index"]} {row["time_ms"]} {value}')
    return ("\n".join(rows) + "\n").encode("ascii")


def check(study):
    names = {"schema", "sequence", "source_sha256", "cross_built_elf_sha256",
             "guest_elf_sha256", "stdout", "stdout_sha256"}
    require(type(study) is dict and set(study) == names and study["schema"] == SCHEMA, "Wrong cache receipt.")
    require(study["source_sha256"] == guest_probe.fingerprints(SOURCE), "The probe source differs.")
    exe = study["guest_elf_sha256"]
    require(isinstance(exe, str) and re.fullmatch("[a-f0-9]{64}", exe) and
            exe == study["cross_built_elf_sha256"], "Different guest ELF.")
    groups = batches(study["sequence"])
    stdout = study["stdout"]
    require(isinstance(stdout, str) and stdout.isascii() and
            sha256(stdout.encode("ascii")).hexdigest() == study["stdout_sha256"], "Invalid guest output.")
    return check_output(stdout, exe, groups, sha256(encode(groups)).hexdigest())


def check_output(stdout, exe, groups, rows_sha):
    n = sum(len(group) for group in groups)
    require(len(stdout) < 300 + 3*n*150 and stdout.endswith("\n"), "Invalid guest output.")
    lines = stdout[:-1].split("\n")
    require(len(lines) == 4 + n*3 and lines[:3] ==
            ["SYSTEM QNX 8.0.0 x86pc", "ELF " + exe, "ROWS " + rows_sha], "Different system, binary or input.")
    header = re.fullmatch(r"CACHE1 ([1-9][0-9]*) ([1-9][0-9]*) ([1-9][0-9]*) ([0-9]+) ([1-9][0-9]*)", lines[3])
    require(header and header[2] != header[3] and int(header[5]) == n
            and all(int(header[i]) < 2**31 for i in (1, 2, 3))
            and re.fullmatch("0|[1-9][0-9]{0,9}", header[4]), "Invalid client or worker.")
    last, start = 0, None
    totals = []
    for k, mode in enumerate(cache.KEYS):
        offset, failures = 0, 0
        for group in groups:
            for i, (source, result) in enumerate(cache.replay(group, mode)):
                j = offset + i
                line = lines[4 + k*n + j]
                require(re.fullmatch(r"(?:0|[1-9][0-9]{0,9})(?: (?:0|[1-9][0-9]{0,9})){4}(?: [1-9][0-9]{0,18}){4}", line),
                        "Invalid IPC fields.")
                fields = list(map(int, line.split(" ")))
                shown = result["shown"]
                require(fields[:5] == [k, j, offset + source, shown["pid"], shown["index"]],
                        f"QNX differs from Python at {mode} request {j+1}.")
                sent, received, reply, returned = fields[5:]
                if start is None:
                    start = sent
                require(last <= sent <= received <= reply <= returned < 2**63 and sent < returned
                        and returned - start < 2**53,
                        f"Invalid IPC timing at {mode} request {j+1}.")
                last = returned
                failures += shown != group[i]["shown"]
            offset += len(group)
        totals.append(failures)
    return n * 3, totals


def run_guest(ssh, program, wire):
    digest = sha256(program).hexdigest()
    command = (COMMAND.replace("BINARY_BYTES", str(len(program))).replace("BINARY_HASH", digest)
               .replace("ROWS_HASH", sha256(wire).hexdigest()))
    run = subprocess.run([*ssh, command], input=program+wire, capture_output=True, timeout=65)
    require(run.returncode == 0, "Guest replay failed. Check the QNX guest, SSH alias and pinned host key.")
    return run.stdout


def capture(ssh, sequence):
    source = guest_probe.fingerprints(SOURCE)
    wire = encode(batches(sequence))
    program = guest_probe.build("cache")
    require(source == guest_probe.fingerprints(SOURCE), "Probe changed while building.")
    raw = run_guest(ssh, program, wire)
    digest = sha256(program).hexdigest()
    study = dict(schema=SCHEMA, sequence=sequence, source_sha256=source, cross_built_elf_sha256=digest,
                 guest_elf_sha256=digest, stdout_sha256=sha256(raw).hexdigest(),
                 stdout=raw.decode("ascii"))
    check(study)
    return study


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    source = p.add_mutually_exclusive_group(required=True)
    source.add_argument("--qnx-ssh", metavar="ALIAS")
    source.add_argument("--verify", type=Path, help="Verify a recorded QNX run offline.")
    p.add_argument("--ssh-config", type=Path)
    p.add_argument("--requests", type=Path, help="A sequence from Reduce failure. Defaults to the full suite.")
    p.add_argument("--out", type=Path, help="New QNX capture file.")
    args = p.parse_args(argv)
    try:
        if args.verify:
            if args.out or args.requests or args.ssh_config:
                p.error("Use --verify alone for an offline check.")
            require(args.verify.stat().st_size <= 8 * 1024 * 1024, "Capture too large.")
            study = json.loads(args.verify.read_bytes())
        else:
            if not args.out or args.out.exists() or not args.out.parent.is_dir():
                p.error("Choose a new --out file in an existing directory.")
            sequence = cache.read_sequence(args.requests) if args.requests else None
            require(sequence is not None or not args.requests, "Invalid sequence.")
            study = capture(guest_probe.ssh_command(args.qnx_ssh, args.ssh_config), sequence)
            with args.out.open("x", encoding="utf-8", newline="\n") as stream:
                json.dump(study, stream, indent=2)
                stream.write("\n")
        count, totals = check(study)
        print(f"Matched {count} QNX calls to Python. Wrong bindings for text, time, identity: {totals}")
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        p.exit(2, f"Cache check failed: {exc}\n")


if __name__ == "__main__":
    main()
