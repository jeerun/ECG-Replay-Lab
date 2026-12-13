"""Package an isolated editor workspace for the recorded packet experiment."""
import hashlib
from io import BytesIO
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
ARTIFACT = "ECG-Packet-Debugger.zip"
FOLDER = "ECG-Packet-Debugger"
# Only publish the host checker's source dependencies and the verified synthetic fixtures.
MODULES = (
    "brain-pair", "circulation-data", "native-pair", "organ-body-data", "organ-cache-guest",
    "organ-data", "organ-guest", "organ-order-c", "organ-order-case", "organ-order-kit",
    "organ-order-patch", "organ-order-tools", "organ-order", "organ-sensor-data",
    "organ-sensor-diagnostics", "organ-sensor-policy", "organ-sensor-tools", "organ-trace",
)
INCLUDE = (
    "LICENSE", "native/sensor_guard.c", "tools/check_sensors.mjs", "tools/probe_files.mjs",
    "evidence/qnx-circulation-live.json", "evidence/qnx-ventilation.json", "evidence/qnx-sensors.json",
    "evidence/qnx-sensor-tests.json", *(f"web/{name}.js" for name in MODULES),
)
TASKS = (
    ("Inspect injected trace", ["--observed", "${workspaceFolder}/packets.txt"]),
    ("Check C guard", ["--faults", "--check-c", "${workspaceFolder}/packet.c"]),
    ("Check control", ["--observed", "${workspaceFolder}/control.txt"]),
    ("Inspect active trace", ["--observed", "${file}"]),
)


def tasks():
    matcher = {
        "owner": "ecg-packets", "source": "ECG Replay Lab", "fileLocation": "absolute",
        "pattern": {"regexp": r"^(.+):(\d+):(\d+): (error): (.+) \[(ECG\d{3})\]$",
                    "file": 1, "line": 2, "column": 3, "severity": 4, "message": 5, "code": 6},
    }
    entries = []
    for label, args in TASKS:
        item = {"label": "ECG: " + label, "type": "process", "command": "node",
                "args": ["tools/check_sensors.mjs", *args, "--diagnostics"],
                "options": {"cwd": "${workspaceFolder}"}, "problemMatcher": matcher,
                "presentation": {"reveal": "silent", "revealProblems": "onProblem", "clear": True}}
        if label == "Check C guard":
            item["group"] = {"kind": "build", "isDefault": True}
        entries.append(item)
    return {"version": "2.0.0", "tasks": entries}


def run(folder, args, code):
    proc = subprocess.run(["node", "tools/check_sensors.mjs", *args], cwd=folder,
                          capture_output=True, timeout=60, encoding="utf-8")
    if proc.returncode != code:
        raise ValueError(f"Unexpected packet check result {proc.returncode}. {proc.stderr[:400]}")
    return proc


def workspace():
    files = {name: (ROOT / name).read_bytes().replace(b"\r\n", b"\n") for name in INCLUDE}
    files[".vscode/tasks.json"] = (json.dumps(tasks(), indent=2) + "\n").encode()
    files["package.json"] = b'{"private":true,"type":"module","engines":{"node":">=22"}}\n'
    files["README.md"] = (ROOT / "docs/PACKET-DEBUGGER.md").read_bytes().replace(b"\r\n", b"\n")
    build = ROOT / "build"
    build.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=build, prefix="packet debug ") as scratch:
        # Run with only the public files present. This also checks paths with spaces.
        folder = Path(scratch)
        for name, body in files.items():
            path = folder / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(body)
        run(folder, ["--faults", "--guard", "replay", "--packets", "packets.txt", "--sarif", "packets.sarif",
                     "--c-test", "sensor_guard.c", "--unit", "packet.c"], 1)
        run(folder, ["--packets", "control.txt"], 0)
        run(folder, ["--faults", "--guard", "strict", "--unit", "reference.c"], 0)
        run(folder, ["--faults", "--check-c", "packet.c", "--sarif", "guard.sarif"], 1)
        for name in ("packets.txt", "control.txt", "packets.sarif", "guard.sarif",
                     "sensor_guard.c", "packet.c", "reference.c"):
            files[name] = (folder / name).read_bytes()
        for i, (label, args) in enumerate(TASKS[:3]):
            args = [s.replace("${workspaceFolder}", str(folder)) for s in args]
            record = run(folder, [*args, "--diagnostics"], (1, 1, 0)[i])
            if record.stderr.count(": error: ") != (9, 3, 0)[i]:
                raise ValueError(f"Unexpected diagnostics for {label}.")
        run(folder, ["--faults", "--check-c", "reference.c"], 0)
    files["SHA256SUMS"] = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n"
                                  for name, data in sorted(files.items())).encode("ascii")
    out = BytesIO()
    with ZipFile(out, "w", compression=ZIP_DEFLATED) as archive:
        for name, body in sorted(files.items()):
            item = ZipInfo(f"{FOLDER}/{name}", (2026, 11, 2, 0, 0, 0))
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            archive.writestr(item, body, compress_type=ZIP_DEFLATED, compresslevel=6)
    return out.getvalue()


def main():
    content = workspace()
    path = ROOT / "build" / ARTIFACT
    path.write_bytes(content)
    print(f"{ARTIFACT} | {len(content):,} bytes | SHA256 {hashlib.sha256(content).hexdigest()}")


if __name__ == "__main__":
    main()
