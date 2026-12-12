"""Cross-build and capture the isolated QNX heart worker recovery test.

Only a locally compiled probe is sent to the named development guest.
Requires QNX SDP 8, OpenSSH and a known x86_64 QNX 8 guest with openssl.
"""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools import guest_probe

SOURCES = ("recovery_target.c", *guest_probe.MODEL)
COMMAND = guest_probe.COMMAND


def fingerprints():
    return guest_probe.fingerprints(SOURCES)


def build():
    return guest_probe.build("recovery")


def validate(raw, _):
    return (raw.startswith(b"RECOVERY1 qnx ") and raw.count(b"\nIPC ") == 8
            and raw.count(b"\nREAP ") == 4)


def collect(ssh, count):
    return guest_probe.collect(ssh, count, kind="recovery", sources=fingerprints,
                               compile_probe=build, validate=validate)


def main(argv=None):
    guest_probe.main(argv, __doc__, collect, kind="recovery", default_runs=10)


if __name__ == "__main__":
    main()
