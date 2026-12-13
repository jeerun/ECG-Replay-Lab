"""Make a deterministic, dependency-free VS Code project from verified host tools."""
import hashlib
from io import BytesIO
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

if __package__:
    from .build_pulse_debugger import pulse_vsix, launch_json
else:
    from build_pulse_debugger import pulse_vsix, launch_json

ROOT = Path(__file__).resolve().parents[1]
FOLDER = "ECG-Watchdog"
FILES = (
    "native/pulse_race.c", "web/pulse-race.js", "tools/check_race.mjs",
    "evidence/pulse-race-1.txt", "evidence/pulse-race-2.txt",
    "evidence/pulse-race-host.txt", "evidence/pulse-race-builds.json",
    "LICENSE", "native/watchdog.c", "native/timer_layout.c",
    "evidence/watchdog-a.txt", "evidence/watchdog-b.txt", "evidence/watchdog-c.txt",
    "evidence/qnx-timer-linux.json", "evidence/qnx-timer-layout.json",
    "web/watchdog-data.js", "web/watchdog-report.js", "web/timer-check.js",
    "tools/check_watchdog.mjs", "tools/check_timer.mjs", "tools/watchdog_io.mjs",
)
TASKS = (
    ("Check both guests", "watchdog", ["--auto"], 0),
    ("Reproduce the missed alerts", "watchdog", ["--lane", "shared", "--capture", "A"], 16),
    ("Inspect unwanted alerts", "watchdog", ["--lane", "separate", "--capture", "A"], 29),
    ("Challenge on repeat C", "watchdog", ["--auto", "--capture", "C", "--sweep"], 4),
    ("Reproduce stale pulse alerts", "race", ["--guard", "pending", "--order", "16"], 9),
    ("Verify both pulse checks", "race", ["--guard", "both", "--order", "16"], 0),
    ("Check active pulse race run", "race", ["--input", "${file}"], 0),
    ("Check active WATCH1 file", "watchdog", ["--input", "${file}", "--auto"], 4),
    ("Find the timer bug", "timer", ["--file", "native/timer_layout.c"], 1),
    ("Check active C file", "timer", ["--file", "${file}"], 0),
)


def tasks():
    matcher = {
        "owner": "ecg-watchdog", "source": "ECG Replay Lab", "fileLocation": "absolute",
        "pattern": {"regexp": r"^(.+):(\d+):(\d+): (error): (.+) \[(ECG\d{3})\]$",
                    "file": 1, "line": 2, "column": 3, "severity": 4, "message": 5, "code": 6},
    }
    entries = []
    for label, tool, args, _ in TASKS:
        task = {"label": "ECG: " + label, "type": "process", "command": "node",
                "args": [f"tools/check_{tool}.mjs", *args, "--diagnostics"],
                "options": {"cwd": "${workspaceFolder}"}, "problemMatcher": matcher,
                "presentation": {"reveal": "always", "revealProblems": "onProblem", "clear": True}}
        if not entries:
            task["group"] = {"kind": "build", "isDefault": True}
        entries.append(task)
    return {"version": "2.0.0", "tasks": entries}


def verify(files):
    build = ROOT / "build"
    build.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=build, prefix="watchdog kit ") as directory:
        folder = Path(directory)
        for path, content in files.items():
            out = folder / path
            out.parent.mkdir(exist_ok=True, parents=True)
            out.write_bytes(content)
        actual = json.loads(files[".vscode/tasks.json"])["tasks"]
        for task, (label, tool, _, expected) in zip(actual, TASKS, strict=True):
            fixture = folder / ("native/watchdog.c" if tool == "timer" else "evidence/watchdog-c.txt")
            if tool == "race":
                fixture = folder / "evidence/pulse-race-host.txt"
            args = [v.replace("${file}", str(fixture)) for v in task["args"]]
            result = subprocess.run(["node", *args], cwd=folder, timeout=30, capture_output=True)
            if result.returncode != int(expected > 0) or result.stderr.count(b": error: ") != expected:
                raise ValueError(f"Unexpected diagnostics for {label}. {result.stderr[:200]!r}")


def workspace():
    files = {path: (ROOT / path).read_bytes().replace(b"\r\n", b"\n") for path in FILES}
    guide = (ROOT / "docs/WATCHDOG.md").read_bytes().replace(b"\r\n", b"\n")
    files["README.md"] = guide.replace(b"](../web/", b"](https://github.com/jeerun/ECG-Replay-Lab/blob/main/web/")
    files["ECG-Pulse.vsix"] = pulse_vsix()
    files[".vscode/launch.json"] = launch_json()
    files[".vscode/tasks.json"] = (json.dumps(tasks(), indent=2) + "\n").encode()
    files["package.json"] = b'{"private":true,"type":"module","engines":{"node":">=22"}}\n'
    files["SHA256SUMS"] = "".join(f"{hashlib.sha256(content).hexdigest()}  {path}\n"
                                  for path, content in sorted(files.items())).encode()
    verify(files)
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for path, content in sorted(files.items()):
            item = ZipInfo(FOLDER + "/" + path, (2026, 12, 12, 0, 0, 0))
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            archive.writestr(item, content, compress_type=ZIP_DEFLATED, compresslevel=6)
    return output.getvalue()


if __name__ == "__main__":
    data = workspace()
    (ROOT / "build" / (FOLDER + ".zip")).write_bytes(data)
    print(f"{FOLDER}.zip | {len(data):,} bytes | SHA256 {hashlib.sha256(data).hexdigest()}")
