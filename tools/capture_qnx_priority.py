"""Capture balanced priority-inheritance and fixed-priority trials on a QNX 8 guest.

Each process compares four calls on CPU 0. The two loaded cases each run
a medium-priority thread for 8 ms of thread CPU time. Use a development VM.
"""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools import guest_probe

SOURCES = ("priority_target.c", *guest_probe.MODEL)
ORDER = (b"0132", b"1203", b"2310", b"3021")


def fingerprints():
    return guest_probe.fingerprints(SOURCES)


def build():
    return guest_probe.build("priority")


def validate(raw, index):
    lines = raw.splitlines()
    row = index % 4
    if len(lines) != 5 or not re.fullmatch(
            rb"PRIORITY1 [1-9]\d* " + str(row).encode() + rb" FIFO 12 16 20 8000000 145 8", lines[0]):
        return False
    for line, cell in zip(lines[1:], ORDER[row]):
        parts = line.split(b" ")
        if (len(parts) != 21 or parts[0] != b"CALL" or parts[1] != bytes([cell])
                or not all(p.isdigit() for p in parts[1:-1]) or parts[-2:] != [b"404", b"130.511639"]):
            return False
    return True


def collect(ssh, count):
    return guest_probe.collect(ssh, count, kind="priority", sources=fingerprints,
                               compile_probe=build, validate=validate)


def main(argv=None):
    guest_probe.main(argv, __doc__, collect, kind="priority", default_runs=32, group=4)


if __name__ == "__main__":
    main()
