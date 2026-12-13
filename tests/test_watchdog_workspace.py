"""Checks offline packaging and the safe QNX capture boundary."""
import base64
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from tools import build_watchdog_workspace as builder
from tools import capture_watchdog as probe
from tools import capture_pulse_race as race
from tools.build_pulse_debugger import FILES, pulse_vsix, launch_json
from tools.watchdog_resources import watchdog_resources

ROOT = Path(__file__).resolve().parents[1]


class WatchdogKit(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node.js required")
    def test_workspace_and_reference_receipts(self):
        with ZipFile(BytesIO(builder.workspace())) as archive:
            kit = {str(Path(n).relative_to(builder.FOLDER).as_posix()): archive.read(n)
                   for n in archive.namelist()}
            self.assertEqual(set(kit), {*builder.FILES, "README.md", "SHA256SUMS",
                                        "package.json", ".vscode/tasks.json", ".vscode/launch.json",
                                        "ECG-Pulse.vsix"})
            self.assertEqual(len(kit), len(archive.namelist()))
        manifest = kit.pop("SHA256SUMS").decode("ascii").splitlines()
        self.assertEqual(manifest, [f"{hashlib.sha256(b).hexdigest()}  {p}" for p, b in sorted(kit.items())])
        tasks = json.loads(kit[".vscode/tasks.json"])["tasks"]
        self.assertEqual(len(tasks), 10)
        self.assertTrue(all(task["command"] == "node" and task["type"] == "process" for task in tasks))
        diagnostic = r"C:\path with spaces\run.txt:313:1: error: short [ECG213]"
        self.assertTrue(re.match(tasks[0]["problemMatcher"]["pattern"]["regexp"], diagnostic))
        self.assertEqual(json.loads(kit["package.json"])["type"], "module")
        parts = json.loads(watchdog_resources(ROOT))
        for key in "abc":
            self.assertEqual(parts[key].encode(), kit[f"evidence/watchdog-{key}.txt"])
        self.assertEqual(parts["probe"].encode(), kit["native/watchdog.c"])
        for key, name in (("raceSource", "native/pulse_race.c"),
                          ("raceBuilds", "evidence/pulse-race-builds.json"),
                          ("raceHost", "evidence/pulse-race-host.txt"),
                          ("raceOne", "evidence/pulse-race-1.txt"),
                          ("raceTwo", "evidence/pulse-race-2.txt")):
            self.assertEqual(parts[key].encode(), kit[name])
        self.assertEqual(sum("tools/check_race.mjs" in " ".join(t["args"]) for t in tasks), 3)

    @unittest.skipUnless(shutil.which("node"), "Node.js required")
    @patch.object(probe, "ssh_command", return_value=["verified-alias"])
    def test_capture_preserves_rejected_control_and_checks_digest(self, _):
        binary = b"fixture"
        text = (ROOT / "evidence/watchdog-c.txt").read_bytes().replace(b"\r\n", b"\n")
        body = re.sub(rb"ELF [a-f0-9]{64}", b"ELF " + hashlib.sha256(binary).hexdigest().encode(), text)

        def guest(cmd, _folder, src, _executable, guest_script):
            self.assertEqual(cmd, ["verified-alias"])
            self.assertEqual(guest_script, probe.COMMAND)
            self.assertEqual((ROOT / src).read_text(), (ROOT / "native/watchdog.c").read_text())
            return binary, body

        with patch.object(probe, "on_guest", side_effect=guest):
            self.assertEqual(probe.capture("alias", None), body)
        for invalid in (text, body.split(b"\nPULSE 96", 1)[0] + b"\n"):
            with patch.object(probe, "on_guest", return_value=(binary, invalid)):
                with self.assertRaises(ValueError):
                    probe.capture("alias", None)


class PulseRace(unittest.TestCase):
    def test_editor_package_is_reproducible_and_pinned_in_the_browser(self):
        package = pulse_vsix()
        web = json.loads(watchdog_resources(ROOT))
        self.assertEqual(package, base64.b64decode(web["pulseExtension"], validate=True))
        browser = (ROOT / "web/organ-race-dev.js").read_text(encoding="utf-8")
        self.assertIn(f'const adapterHash="{hashlib.sha256(package).hexdigest()}"', browser)
        with ZipFile(BytesIO(package)) as addon:
            expected = {"extension/" + name for name in FILES}
            self.assertEqual(set(addon.namelist()), expected | {
                "extension/web/package.json", "extension.vsixmanifest", "[Content_Types].xml"})
            for name, source in FILES.items():
                self.assertEqual(addon.read("extension/" + name),
                                 (ROOT / source).read_bytes().replace(b"\r\n", b"\n"))
            metadata = json.loads(addon.read("extension/package.json"))
            self.assertEqual(metadata["contributes"]["debuggers"][0]["type"], "ecg-pulse")
            self.assertNotIn("scripts", metadata)
        configs = json.loads(launch_json())["configurations"]
        self.assertEqual([c["guard"] for c in configs], ["pending", "both"])
        self.assertTrue(all(c["order"] == 16 and c["step"] == 4 for c in configs))

    def test_positions_predict_all_recorded_programs_and_exit_codes(self):
        orders = list(race.orders())
        self.assertEqual(len(set(orders)), 22)
        self.assertEqual(orders[15], "DCOKNTF")
        parts = json.loads(watchdog_resources(ROOT))
        records = json.loads(parts["raceBuilds"])["programs"]
        template = parts["raceSource"].encode()
        self.assertEqual(len(records), 89)
        self.assertEqual(len({entry["source"] for entry in records}), len(records))
        for entry in records:
            n, guard = entry["order"], entry["guard"]
            body, code = race.oracle(n, guard)
            self.assertEqual(entry["source"], race.digest(race.program(template, n, guard)))
            self.assertEqual(entry["exit"], code)
            for name, key in (("raceHost", "host"), ("raceOne", "single"), ("raceTwo", "dual")):
                start = 1 if key == "host" else 3
                lines = parts[name].splitlines(keepends=True)[:start]
                if start == 3:
                    lines[1] = f'ELF {entry["elf"]}\n'
                raw = "".join(lines).encode() + body
                if not n:
                    self.assertEqual(raw, parts[name].encode())
                self.assertEqual(race.digest(raw), entry[key])

    def test_guest_identity_channels_and_failed_tests_have_to_match(self):
        elf = b"dummy"
        body, code = race.oracle(16, "pending")
        self.assertEqual(code, 1)
        raw = (f"SYSTEM QNX 8.0.0 x86pc\nELF {race.digest(elf)}\nRACE1 QNX 1 1 2 3\n".encode()
               + body + b"EXIT 1\n")
        self.assertEqual(race.guest_run(raw, elf, 1, body, code), raw[:-7])
        for bad in [raw.replace(b"1 2 3\n", b"1 2 1\n"), raw.replace(b"EXIT 1", b"EXIT 0"),
                    raw.replace(b" 1 2 3\n", b" 1 2 2147483648\n"), raw.replace(b"STEP", b"OTHER"),
                    raw.replace(b"QNX 1 ", b"QNX 2 "), raw.replace(b"ELF ", b"ELF a")]:
            with self.assertRaises(ValueError):
                race.guest_run(bad, elf, 1, body, code)

    def test_compile_focus_and_all_on_this_host(self):
        try:
            cc = race.host_compiler()
        except SystemExit as exc:
            self.skipTest(str(exc))
        template = (ROOT / "native/pulse_race.c").read_bytes().replace(b"\r\n", b"\n")
        (ROOT / "build").mkdir(exist_ok=True)
        with TemporaryDirectory(dir=ROOT / "build", prefix="race host ") as folder:
            work = Path(folder).relative_to(ROOT)
            source = work / "check.c"
            target = ROOT / work / ("race-host.exe" if os.name == "nt" else "race-host")
            for guard in race.GUARDS:
                (ROOT / source).write_bytes(race.program(template, 16, guard))
                race.host_run(cc, work, source, *race.oracle(16, guard))
                body, code = race.oracle(0, guard)
                proc = subprocess.run([target, "--all"], cwd=ROOT, timeout=10, capture_output=True)
                self.assertEqual(proc.returncode, code)
                self.assertEqual(proc.stderr, b"")
                self.assertEqual(proc.stdout.replace(b"\r\n", b"\n"), b"RACE1 HOST 0 0 0 0\n" + body)
