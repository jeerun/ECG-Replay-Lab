"""Assemble the browser's read-only watchdog resources from the same files as CI."""
from base64 import b64encode
import json
from pathlib import Path


if __package__:
    from .build_pulse_debugger import pulse_vsix
else:
    from build_pulse_debugger import pulse_vsix


def watchdog_resources(root: Path) -> bytes:
    paths = {
        "a": "evidence/watchdog-a.txt",
        "b": "evidence/watchdog-b.txt",
        "c": "evidence/watchdog-c.txt",
        "probe": "native/watchdog.c",
        "timer": "native/timer_layout.c",
        "qnx": "evidence/qnx-timer-layout.json",
        "raceOne": "evidence/pulse-race-1.txt",
        "raceTwo": "evidence/pulse-race-2.txt",
        "raceHost": "evidence/pulse-race-host.txt",
        "raceBuilds": "evidence/pulse-race-builds.json",
        "raceSource": "native/pulse_race.c",
        "linux": "evidence/qnx-timer-linux.json",
    }
    parts = {k: (root / path).read_bytes().replace(b"\r\n", b"\n").decode("utf-8")
             for k, path in paths.items()}
    parts["pulseExtension"] = b64encode(pulse_vsix(root)).decode("ascii")
    return json.dumps(parts, separators=(",", ":")).encode("utf-8")
