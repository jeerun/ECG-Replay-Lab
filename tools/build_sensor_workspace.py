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
    "organ-monitor", "organ-wrist-data",
)
INCLUDE = (
    "LICENSE", "native/sensor_guard.c", "tools/check_sensors.mjs", "tools/probe_files.mjs",
    "evidence/qnx-circulation-live.json", "evidence/qnx-ventilation.json", "evidence/qnx-sensors.json",
    "evidence/qnx-sensors-no-sequence.json", "evidence/qnx-wrist.json", "tools/check_wrist.mjs",
    "evidence/qnx-sensor-tests.json", *(f"web/{name}.js" for name in MODULES),
)
TASKS = (
    ("Inspect injected trace", ["--observed", "${workspaceFolder}/packets.txt"]),
    ("Check C guard", ["--faults", "--check-c", "${workspaceFolder}/packet.c"]),
    ("Check control", ["--observed", "${workspaceFolder}/control.txt"]),
    ("Inspect active trace", ["--observed", "${file}"]),
    ("Compare QNX monitors", ["--replies", "${workspaceFolder}/candidate.txt"]),
    ("Compare clean monitors", ["--mode", "clean", "--replies", "${workspaceFolder}/clean-replies.txt"]),
    ("Inspect active replies", ["--replies", "${file}"]),
)


def checker(args):
    return "tools/check_wrist.mjs" if "--replies" in args or "--ipc-kit" in args else "tools/check_sensors.mjs"


def tasks():
    matcher = {
        "owner": "ecg-packets", "source": "ECG Replay Lab", "fileLocation": "absolute",
        "pattern": {"regexp": r"^(.+):(\d+):(\d+): (error): (.+) \[(ECG\d{3})\]$",
                    "file": 1, "line": 2, "column": 3, "severity": 4, "message": 5, "code": 6},
    }
    entries = []
    for label, args in TASKS:
        item = {"label": "ECG: " + label, "type": "process", "command": "node",
                "args": [checker(args), *args, "--diagnostics"],
                "options": {"cwd": "${workspaceFolder}"}, "problemMatcher": matcher,
                "presentation": {"reveal": "silent", "revealProblems": "onProblem", "clear": True}}
        if label == "Check C guard":
            item["group"] = {"kind": "build", "isDefault": True}
        entries.append(item)
    return {"version": "2.0.0", "tasks": entries}


def run(folder, args, code):
    proc = subprocess.run(["node", checker(args), *args], cwd=folder,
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
        # Export the same, verified recordings as the browser. Compare masks in
        # the monitor's response, separately from packets sent by the producer.
        for mode in ("faults", "clean"):
            trial = mode + ".zip"
            run(folder, ["--mode", mode, "--ipc-kit", trial], int(mode == "faults"))
            with ZipFile(folder / trial) as kit:
                if kit.read("monitor.c") != files["sensor_guard.c"]:
                    raise ValueError("The packet and IPC source files disagree.")
                selected = {"clean-replies.txt": "without-sequence.txt"} if mode == "clean" else {
                    "candidate.txt": "without-sequence.txt", "reference.txt": "reference.txt",
                    "without-sequence.c": "without-sequence.c", "monitor.xml": "difference.xml",
                }
                for name, entry in selected.items():
                    files[name] = kit.read(entry)
                    (folder / name).write_bytes(files[name])
        run(folder, ["--replies", "candidate.txt", "--sarif", "monitor.sarif"], 1)
        files["monitor.sarif"] = (folder / "monitor.sarif").read_bytes()
        for i, (label, args) in enumerate(TASKS):
            active = "candidate.txt" if "--replies" in args else "packets.txt"
            args = [s.replace("${workspaceFolder}", str(folder)).replace("${file}", str(folder / active))
                    for s in args]
            expected = (9, 3, 0, 9, 2, 0, 2)[i]
            record = run(folder, [*args, "--diagnostics"], int(bool(expected)))
            if record.stderr.count(": error: ") != expected:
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
