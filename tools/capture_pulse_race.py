"""Run the fixed pulse race and every exported C test on two QNX 8 guests and a C11 host."""
import argparse
from hashlib import sha256
from itertools import combinations
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
if __package__ in ("", None):
    sys.path.insert(0, str(ROOT))

from native.build import host_compiler
from tools.capture_renderers import on_guest
from tools.guest_probe import COMMAND, ssh_command

# Only the built-in source and these four expressions reach a compiler.
GUARDS = {"pending": "pending", "ticket": "pulse == active",
          "both": "pending && pulse == active", "always": "1"}
GUEST = COMMAND[:COMMAND.rindex('"$dir/test"')] + """status=0
"$dir/test" || status=$?
echo EXIT "$status"
"""


def digest(data):
    return sha256(data).hexdigest()


def program(template, order, guard):
    if not order:
        return template
    body = template.decode("ascii")
    for before, after in (("focus_order = 0;", f"focus_order = {order};"),
                          ("return pending && pulse == active;", "return " + GUARDS[guard] + ";")):
        if body.count(before) != 1:
            raise ValueError("The C export template changed.")
        body = body.replace(before, after)
    return body.encode("ascii")


def orders():
    for handler in combinations(range(7), 3):
        h, w = iter("COF"), iter("DKNT")
        word = "".join(next(h) if i in handler else next(w) for i in range(7))
        if word.index("O") < word.index("N"):
            yield word


def oracle(selected, policy):
    """Derive each column from positions in the ordering, without reading a transcript."""
    counted = failed = 0
    out = []
    for index, word in enumerate(orders(), 1):
        if selected and index != selected:
            continue
        counted += 1
        out.append(f"ORDER {index} {word}")
        reject = False
        for i, event in enumerate(word):
            active = 41 if i < word.index("O") else 42
            pending = i < word.index("C") or word.index("O") <= i < word.index("F")
            seen = 41 if event in "DK" else 42 if event in "NT" else 0
            test = event in "KT"
            expected = (event == "K" and i < word.index("C")) or (event == "T" and i < word.index("F"))
            a, b = test and pending, test and active == seen
            actual = {"pending": a, "ticket": b, "both": a and b, "always": test}[policy]
            reject |= expected != actual
            out.append(f"STEP {event} {active} {int(pending)} {seen} {int(a)} {int(b)} "
                       f"{int(a and b)} {int(expected)} {int(actual)}")
        failed += int(reject)
    if counted != (1 if selected else 22):
        raise ValueError("Wrong number of schedules.")
    out.append(f"RESULT {counted} {failed}")
    return ("\n".join(out) + "\n").encode("ascii"), int(failed > 0)


def host_run(cc, work, file, expected, status):
    target = work / ("race-host.exe" if os.name == "nt" else "race-host")
    subprocess.run([cc, "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", file, "-o", target],
                   check=True, cwd=ROOT, timeout=60)
    result = subprocess.run([ROOT / target], cwd=ROOT, timeout=10, capture_output=True)
    raw = result.stdout.replace(b"\r\n", b"\n")
    if result.returncode != status or raw != b"RACE1 HOST 0 0 0 0\n" + expected or result.stderr:
        raise ValueError("Host disagrees with the schedule oracle.")
    return raw


def guest_run(raw, elf, cpus, expected, status):
    head = f"SYSTEM QNX 8.0.0 x86pc\nELF {digest(elf)}\nRACE1 QNX {cpus} ".encode("ascii")
    footer = f"EXIT {status}\n".encode("ascii")
    if not raw.startswith(head) or not raw.endswith(footer):
        raise ValueError(f"Wrong guest identity, binary hash or exit status on {cpus} vCPU.")
    channels, _, body = raw[len(head):-len(footer)].partition(b"\n")
    ids = channels.split(b" ")
    if (len(set(ids)) != 3 or len(ids) != 3 or
            any(not n.isdigit() or not 0 < int(n) < 2**31 for n in ids) or body != expected):
        raise ValueError(f"QNX {cpus} vCPU disagrees with the schedule oracle.")
    return raw[:-len(footer)]


def capture(one, two, emit, cc):
    template = (ROOT / "native/pulse_race.c").read_bytes().replace(b"\r\n", b"\n")
    runs = []
    batch = [(0, "both")] + [(i, guard) for i in range(1, 23) for guard in GUARDS]
    (ROOT / "build").mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="pulse-race-", dir=ROOT / "build") as directory:
        work = Path(directory).relative_to(ROOT)
        file = work / "pulse_race.c"
        for order, guard in batch:
            source = program(template, order, guard)
            (ROOT / file).write_bytes(source)
            expected, status = oracle(order, guard)
            host = host_run(cc, work, file, expected, status)
            elf, raw = on_guest(one, work, file, work / "race", GUEST)
            first = guest_run(raw, elf, 1, expected, status)
            second = subprocess.run([*two, GUEST.replace("EXPECTED_DIGEST", digest(elf))],
                                    input=elf, capture_output=True, timeout=30, check=True)
            other = guest_run(second.stdout, elf, 2, expected, status)
            if (ROOT / file).read_bytes() != source:
                raise ValueError("The source changed during the build.")
            runs.append({"order": order, "guard": guard, "source": digest(source),
                         "elf": digest(elf), "host": digest(host), "single": digest(first),
                         "dual": digest(other), "exit": status})
            if not order:
                for key, data in (("host", host), ("1", first), ("2", other)):
                    (emit / f"pulse-race-{key}.txt").write_bytes(data)
            if not order or guard == "always":
                print(f"{len(runs)}/{len(batch)} programs verified on host and both guests", flush=True)
    result = {"schema": "ecg-pulse-race-builds/v1", "programs": runs}
    (emit / "pulse-race-builds.json").write_bytes((json.dumps(result, indent=2) + "\n").encode("ascii"))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    for name in ("one", "two"):
        ap.add_argument("--" + name, required=True, metavar="SSH_ALIAS")
        ap.add_argument("--config-" + name, type=Path)
    ap.add_argument("--out", required=True, type=Path, help="New output directory")
    args = ap.parse_args()
    one, two = ssh_command(args.one, args.config_one), ssh_command(args.two, args.config_two)
    try:
        args.out.mkdir()
        capture(one, two, args.out, host_compiler())
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        ap.error(str(exc))


if __name__ == "__main__":
    main()
