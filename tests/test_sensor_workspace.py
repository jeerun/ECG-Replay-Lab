"""Replay the VS Code process tasks from the extracted, relocatable host kit."""
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

from tools.build_sensor_workspace import FOLDER, INCLUDE, ROOT, workspace


@unittest.skipUnless(shutil.which("node"), "Node.js is required to generate the host kit")
class PacketWorkspace(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = workspace()

    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=ROOT / "build", prefix="with spaces ")
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name) / FOLDER
        with ZipFile(io.BytesIO(self.archive)) as bundle:
            for name in bundle.namelist():
                self.assertTrue(name.startswith(FOLDER + "/"))
                self.assertNotIn("..", Path(name).parts)
            bundle.extractall(temp.name)
        self.tasks = json.loads((self.folder / ".vscode/tasks.json").read_bytes())["tasks"]

    def perform(self, index, status, active="control.txt"):
        task = self.tasks[index]
        self.assertEqual((task["type"], task["command"]), ("process", "node"))
        self.assertNotIn("runOptions", task)
        args = [s.replace("${workspaceFolder}", str(self.folder)).replace("${file}", str(self.folder / active))
                for s in task["args"]]
        out = subprocess.run(["node", *args], cwd=self.folder, capture_output=True,
                             encoding="utf-8", timeout=45)
        self.assertEqual(out.returncode, status, out.stderr)
        pattern = task["problemMatcher"]["pattern"]
        errors = []
        for row in out.stderr.splitlines():
            where = re.fullmatch(pattern["regexp"], row)
            self.assertIsNotNone(where, row)
            path = Path(where[pattern["file"]])
            self.assertEqual(path.parent, self.folder)
            errors.append((path.name, int(where[pattern["line"]]), int(where[pattern["column"]]),
                           where[pattern["code"]]))
        return errors

    def test_manifest_and_task_locations(self):
        sums = {}
        for record in (self.folder / "SHA256SUMS").read_text().splitlines():
            sha, name = record.split("  ", 1)
            self.assertEqual(hashlib.sha256((self.folder / name).read_bytes()).hexdigest(), sha)
            sums[name] = sha
        self.assertEqual(set(sums), {*INCLUDE, "README.md", ".vscode/tasks.json", "package.json",
                                     "control.txt", "packets.txt", "packets.sarif", "guard.sarif",
                                     "packet.c", "reference.c", "sensor_guard.c", "without-sequence.c",
                                     "candidate.txt", "reference.txt", "clean-replies.txt", "monitor.xml",
                                     "monitor.sarif"})
        errors = self.perform(0, 1)
        self.assertEqual(len(errors), 9)
        self.assertIn(("packets.txt", 841, 133, "ECG004"), errors)
        self.assertEqual(self.perform(2, 0), [])
        self.assertEqual(self.perform(3, 1, "packets.txt"), errors)

    def test_reply_tasks_locate_the_actual_monitor_result(self):
        expected = [("candidate.txt", 313, 8, "ECG101"), ("candidate.txt", 842, 14, "ECG101")]
        self.assertEqual(self.perform(4, 1), expected)
        self.assertEqual(self.perform(5, 0), [])
        self.assertEqual(self.perform(6, 1, "candidate.txt"), expected)
        self.assertEqual(self.perform(6, 0, "reference.txt"), [])
        rows = (self.folder / "candidate.txt").read_bytes().splitlines()
        self.assertTrue(rows[0].startswith(b"GUARD1 faults "))
        report = json.loads((self.folder / "monitor.sarif").read_bytes())["runs"][0]["results"]
        self.assertEqual([r["properties"]["changed_replies"] for r in report], [20, 210])
        for row, (name, line, column, code), value in zip(report, expected, [b"48", b"0"], strict=True):
            place = row["locations"][0]["physicalLocation"]
            loc = place["region"]
            self.assertEqual((place["artifactLocation"]["uri"], loc["startLine"], loc["startColumn"],
                              row["ruleId"]), (name, line, column, code))
            self.assertEqual(rows[line-1][column-1:loc["endColumn"]-1], value)
        (self.folder / "my dump.txt").write_bytes(b"\r\n".join(rows[1:]))
        self.assertEqual(self.perform(6, 1, "my dump.txt"),
                         [("my dump.txt", line-1, col, code) for _, line, col, code in expected])

    def test_edit_three_flags_and_recheck(self):
        errors = self.perform(1, 1)
        self.assertEqual(len(errors), 3)
        target = self.folder / "packet.c"
        lines = target.read_bytes().splitlines(keepends=True)
        for filename, line, column, _ in errors:
            self.assertEqual(filename, "packet.c")
            data = bytearray(lines[line-1])
            self.assertEqual(data[column-1], ord("0"))
            data[column-1] = ord("1")
            lines[line-1] = bytes(data)
        target.write_bytes(b"".join(lines))
        self.assertEqual(target.read_bytes(), (self.folder / "reference.c").read_bytes())
        self.assertEqual(self.perform(1, 0), [])
        self.assertEqual(len(self.perform(0, 1)), 9)


if __name__ == "__main__":
    unittest.main()
