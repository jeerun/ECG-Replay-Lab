"""Exercise every ordered pair of readings on the existing QNX cache probe.

Each file in --raw-dir retains one guest process's complete stdout. The
compact map keeps writer decisions and fingerprints without IPC timings.
"""
import argparse
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import zlib

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))
from tools import capture_qnx_cache as probe, guest_probe, host_cache_example as cache
from tools.capture_qnx_cache import require

SCHEMA = "ecg-qnx-cache-map/v1"
CHUNK = 5000
GRIDS = [(("heart",), 211, 4), (("lungs/symmetric", "lungs/obstructed"), 251, 20),
         (("brain/low", "brain/high"), 211, 4)]


def chunks():
    """Row major. First request varies fastest, so it is the map's x axis."""
    group = []
    for signals, rows, step in GRIDS:
        requests = [dict(signal=s, requested_ms=i*step) for s in signals for i in range(rows)]
        items = cache.resolve(dict(schema=cache.SCHEMA, requests=requests))
        for target in items:
            for first in items:
                group.append((first, target))
                if len(group) == CHUNK:
                    yield group
                    group = []
    if group:
        yield group


def fingerprint(body):
    return sha256(body).hexdigest()


def validate_batch(raw, binary, group, wire):
    """First call after reset must write. Keep the writer bit of the second."""
    stdout = raw.decode("ascii")
    count, _ = probe.check_output(stdout, binary, group, fingerprint(wire))
    require(count == 6*len(group), "Truncated QNX map batch.")
    lines = stdout.splitlines()
    n = 2*len(group)
    flags = bytearray(len(group))
    for key in range(3):
        for j, line in enumerate(lines[5+key*n:4+(key+1)*n:2]):
            if int(line.split(" ", 3)[2]) == j*2:
                flags[j] |= 1 << key
    return dict(header=lines[:4], stdout_sha256=fingerprint(raw),
                writers="".join(str(flag) for flag in flags))


def expected(first, target):
    text = first["text"] == target["text"]
    time = text and first["requested_ms"] == target["requested_ms"]
    same = first["shown"] == target["shown"]
    return int(text) | int(time) << 1 | int(same) << 2


def check(study, directory=None):
    fields = {"schema", "source_sha256", "cross_built_elf_sha256", "guest_elf_sha256", "batches"}
    require(type(study) is dict and fields == set(study) and study["schema"] == SCHEMA,
            "Choose a QNX cache map.")
    require(study["source_sha256"] == guest_probe.fingerprints(probe.SOURCE), "Different probe source.")
    binary = study["guest_elf_sha256"]
    require(isinstance(binary, str) and re.fullmatch("[0-9a-f]{64}", binary)
            and binary == study["cross_built_elf_sha256"], "Different executable.")
    records = study["batches"]
    total = sum((len(signals)*rows)**2 for signals, rows, _ in GRIDS)
    require(type(records) is list and len(records) == (total+CHUNK-1)//CHUNK, "Incomplete pair map.")
    failures = [0, 0, 0]
    for i, (batch, group) in enumerate(zip(records, chunks()), 1):
        require(type(batch) is dict and set(batch) == {"header", "stdout_sha256", "writers"},
                f"Invalid batch {i}.")
        wire = probe.encode(group)
        header = batch["header"]
        require(type(header) is list and len(header) == 4 and header[:3] ==
                ["SYSTEM QNX 8.0.0 x86pc", "ELF "+binary, "ROWS "+fingerprint(wire)]
                and isinstance(header[3], str) and isinstance(batch["stdout_sha256"], str)
                and re.fullmatch("[0-9a-f]{64}", batch["stdout_sha256"]), f"Different QNX input {i}.")
        info = re.fullmatch(r"CACHE1 ([1-9][0-9]{0,9}) ([1-9][0-9]{0,9}) ([1-9][0-9]{0,9}) (0|[1-9][0-9]{0,9}) ([1-9][0-9]{0,4})", header[3])
        require(info and info[2] != info[3] and int(info[5]) == len(group)*2
                and all(int(info[k]) < 2**31 for k in (1, 2, 3)), f"Invalid QNX process {i}.")
        flags = batch["writers"]
        require(isinstance(flags, str) and len(flags) == len(group), f"Wrong pair count {i}.")
        for j, ((first, target), observed) in enumerate(zip(group, flags)):
            bits = expected(first, target)
            require(observed == str(bits), f"Unexpected reuse in batch {i} pair {j+1}.")
            if first != target:
                for k in range(3):
                    failures[k] += (bits >> k) & 1
        if directory is not None:
            with gzip.open(directory / f"{i:03}.txt.gz", "rb") as stream:
                raw = stream.read(5*1024*1024)
            require(batch == validate_batch(raw, binary, group, wire), f"Different raw output {i}.")
    return total, failures


def capture(ssh, directory):
    source = guest_probe.fingerprints(probe.SOURCE)
    program = guest_probe.build("cache")
    require(source == guest_probe.fingerprints(probe.SOURCE), "Probe changed while building.")
    binary = fingerprint(program)
    directory.mkdir(exist_ok=False)
    records = []
    for i, group in enumerate(chunks(), 1):
        wire = probe.encode(group)
        raw = probe.run_guest(ssh, program, wire)
        batch = validate_batch(raw, binary, group, wire)
        with (directory / f"{i:03}.txt.gz").open("xb") as stream:
            stream.write(gzip.compress(raw, compresslevel=4, mtime=0))
        records.append(batch)
        print(f"Batch {i} matched {len(group)*6} QNX calls", flush=True)
    return dict(schema=SCHEMA, source_sha256=source, cross_built_elf_sha256=binary,
                guest_elf_sha256=binary, batches=records)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    action = p.add_mutually_exclusive_group(required=True)
    action.add_argument("--qnx-ssh", metavar="ALIAS")
    action.add_argument("--verify", type=Path)
    p.add_argument("--raw-dir", type=Path, help="Directory of gzipped guest transcripts.")
    p.add_argument("--ssh-config", type=Path)
    p.add_argument("--out", type=Path, help="New compact map JSON.")
    args = p.parse_args(argv)
    try:
        if args.verify:
            if args.out or args.ssh_config:
                p.error("Only --raw-dir can accompany --verify.")
            require(args.verify.stat().st_size <= 1024*1024, "File too large.")
            study = json.loads(args.verify.read_bytes())
            total, counts = check(study, args.raw_dir)
        else:
            if not args.out or args.out.exists() or not args.out.parent.is_dir():
                p.error("Choose a new --out file in an existing directory.")
            if not args.raw_dir or args.raw_dir.exists() or not args.raw_dir.parent.is_dir():
                p.error("Choose a new --raw-dir in an existing directory.")
            study = capture(guest_probe.ssh_command(args.qnx_ssh, args.ssh_config), args.raw_dir)
            total, counts = check(study)
            with args.out.open("x", encoding="utf8", newline="\n") as stream:
                json.dump(study, stream, indent=2)
                stream.write("\n")
        print(f"Matched {total} ordered pairs. Wrong bindings for text, time, identity: {counts}")
        if args.raw_dir:
            print(f"Checked {total*6} original IPC records including timestamps.")
    except (OSError, EOFError, ValueError, zlib.error, subprocess.SubprocessError) as exc:
        p.exit(2, f"Cache map failed: {exc}\n")


if __name__ == "__main__":
    main()
