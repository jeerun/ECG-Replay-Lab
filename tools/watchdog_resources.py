"""Assemble the browser's read-only watchdog resources from the same files as CI."""
import json
from pathlib import Path


def watchdog_resources(root: Path) -> bytes:
    paths = {
        "a": "evidence/watchdog-a.txt",
        "b": "evidence/watchdog-b.txt",
        "c": "evidence/watchdog-c.txt",
        "probe": "native/watchdog.c",
        "timer": "native/timer_layout.c",
        "qnx": "evidence/qnx-timer-layout.json",
        "linux": "evidence/qnx-timer-linux.json",
    }
    parts = {k: (root / path).read_bytes().replace(b"\r\n", b"\n").decode("utf-8")
             for k, path in paths.items()}
    return json.dumps(parts, separators=(",", ":")).encode("utf-8")
