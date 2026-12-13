"""Record all 720 reply orders on QNX or check a recording without a guest."""
import argparse
from collections import Counter
from hashlib import sha256
from itertools import permutations
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))
from tools import capture_qnx_cache as probe, guest_probe, host_cache_example as cache
from tools.capture_qnx_cache import require

SCHEMA = "ecg-qnx-reply-order/v1"
SOURCE = ("order_target.c",)
LIMIT = 1024 * 1024
SLOTS = "012345"
POLICIES = ("arrival", "panel", "batch", "versioned")


def readings():
    """Two UI revisions. Model clocks can differ between panels."""
    rows = (("heart", 400), ("lungs/symmetric", 540), ("brain/high", 344),
            ("heart", 404), ("lungs/obstructed", 540), ("brain/low", 344))
    result = cache.resolve(dict(schema=cache.SCHEMA, requests=[
        dict(signal=name, requested_ms=t) for name, t in rows]))
    require([r["text"] for r in result] == ["130.5", "299.1", "84.4"] * 2, "Different witness labels.")
    return result


def histories(order):
    """Independent oracle from positions in a permutation, without a client state machine."""
    times = [order.index(i) + 1 for i in SLOTS]
    a, b = max(times[:3]), max(times[3:])
    result = [""] * 4
    for step in range(1, 7):
        newest = [i for i in range(3) if times[i+3] <= step]
        at = [i for i in newest if not times[i+3] < times[i] <= step]
        result[0] += str(sum(1 << i for i in at))
        result[1] += str(sum(1 << i for i in newest))
        result[2] += "7" if b <= step and not b < a <= step else "0"
        result[3] += "7" if b <= step else "0"
    return result


def classify(word):
    mixed = any(d not in "07" for d in word)
    backward = any(int(x) & ~int(y) for x, y in zip(word, word[1:]))
    return mixed, backward, word[-1] != "7"


def positive(s, bits=63):
    return bool(re.fullmatch("[1-9][0-9]{0,18}", s)) and int(s) < 1 << bits


def check(study):
    fields = {"schema", "source_sha256", "cross_built_elf_sha256", "guest_elf_sha256", "stdout", "stdout_sha256"}
    require(type(study) is dict and set(study) == fields and study["schema"] == SCHEMA, "Invalid order receipt.")
    require(study["source_sha256"] == guest_probe.fingerprints(SOURCE), "Different native source.")
    elf = study["guest_elf_sha256"]
    require(type(elf) is str and re.fullmatch("[0-9a-f]{64}", elf) and
            study["cross_built_elf_sha256"] == elf, "Different QNX executable.")
    text = study["stdout"]
    require(type(text) is str and text.isascii() and len(text) < LIMIT and text.endswith("\n") and
            sha256(text.encode()).hexdigest() == study["stdout_sha256"], "Different QNX output.")
    inputs = probe.encode([readings()])
    lines = text[:-1].split("\n")
    require(len(lines) == 5050 and lines[:3] == ["SYSTEM QNX 8.0.0 x86pc", "ELF " + elf,
            "ROWS " + sha256(inputs).hexdigest()], "Unexpected QNX platform, length or input digest.")
    header = lines[3].split(" ")
    require(len(header) == 9 and header[0] == "ORDER1" and
            (header[2] == "0" or positive(header[2], 31)), "Invalid QNX server.")
    clients = header[3:]
    pids = [header[1], *clients]
    require(len(set(pids)) == 7 and all(positive(p, 31) for p in pids), "Expected six clients and a server.")
    for i, row in enumerate(inputs.decode().splitlines()[1:]):
        require(lines[4+i] == f"S {i} " + row[2:], "Different source row or waveform.")
    previous = 0
    first = None
    totals = {p: Counter() for p in POLICIES}
    for trial, perm in enumerate(permutations(SLOTS), 1):
        order = "".join(perm)
        start = 10 + 7 * (trial - 1)
        record = lines[start].split(" ")
        require(len(record) == 8 and record[:2] == ["O", str(trial)] and
                "".join(sorted(record[2])) == SLOTS and record[3] == order,
                f"Missing or unexpected order at trial {trial}.")
        require(record[4:] == histories(order), f"Different display history for order {trial}.")
        for key, word in zip(POLICIES, record[4:]):
            mixed, backward, stale = classify(word)
            totals[key].update(mixed=int(mixed), backward=int(backward), stale=int(stale))
        active = set()
        requests, accepted, replies = [], {}, []
        for j, slot in enumerate(perm):
            values = lines[start + j + 1].split(" ")
            require(len(values) == 10 and values[:3] == ["R", slot, clients[int(slot)]] and
                    all(map(positive, values[3:])), f"Wrong client, ID or timestamp at trial {trial}.")
            request, echo, sent, seen, release, returned, observed = map(int, values[3:])
            require(previous <= sent <= seen <= release <= returned <= observed and sent < returned and
                    request not in active, f"Invalid request at trial {trial}.")
            active.add(request)
            requests.append(sent)
            accepted[slot] = seen
            replies.append((request, echo, release, observed))
        require([accepted[v] for v in record[2]] == sorted(accepted.values()), "Unexpected receive order.")
        last = max(accepted.values())
        for request, echo, release, observed in replies:
            active.remove(request)
            require(last <= release and echo not in active, f"Overlapping releases or IDs at trial {trial}.")
            active.add(echo)
            last = observed
        if first is None:
            first = min(requests)
        require(last - first < 2**53, "Clock span out of bounds.")
        previous = last
    return totals


def capture(ssh):
    sources = guest_probe.fingerprints(SOURCE)
    program = guest_probe.build("order")
    require(guest_probe.fingerprints(SOURCE) == sources, "Source changed during the build.")
    elf = sha256(program).hexdigest()
    out = probe.run_guest(ssh, program, probe.encode([readings()]))
    return dict(schema=SCHEMA, source_sha256=sources, cross_built_elf_sha256=elf,
                guest_elf_sha256=elf, stdout_sha256=sha256(out).hexdigest(), stdout=out.decode("ascii"))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--qnx-ssh", metavar="ALIAS")
    mode.add_argument("--verify", type=Path, metavar="RECEIPT.json")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path, metavar="NEW.json")
    args = parser.parse_args(argv)
    try:
        if args.verify:
            require(not (args.out or args.ssh_config) and args.verify.is_file() and
                    args.verify.stat().st_size <= LIMIT, "Use --verify alone with a receipt up to 1 MiB.")
            study = json.loads(args.verify.read_text(encoding="utf-8-sig"))
        else:
            require(args.out and args.out.parent.is_dir() and not args.out.exists(), "Choose a new output path.")
            study = capture(guest_probe.ssh_command(args.qnx_ssh, args.ssh_config))
        totals = check(study)
        if args.out:
            with args.out.open("x", encoding="utf-8", newline="\n") as stream:
                json.dump(study, stream, indent=2)
                stream.write("\n")
        print("Verified 720 controlled orders, 4,320 sample replies and 4,320 confirmation exchanges.")
        for name, counts in totals.items():
            print(f"{name:<10} {counts['mixed']} mixed | {counts['backward']} reversed | {counts['stale']} stale at end")
    except (OSError, ValueError, RecursionError, subprocess.SubprocessError) as exc:
        parser.exit(2, f"Order verification failed. {exc}\n")


if __name__ == "__main__":
    main()
