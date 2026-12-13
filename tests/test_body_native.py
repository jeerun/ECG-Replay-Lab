"""Exercise exported C against the complete multirate replay and malformed packets."""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from native.build import host_compiler
from tools import capture_clocks as clocks, capture_sensors as sensors
from tools.capture_renderers import SYSTEM, digest

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")


class Receipts(unittest.TestCase):
    def test_clock_envelope_rejects_unrelated_binary_reused_pids_and_timestamp_errors(self):
        binary = b"test"
        head = f"SYSTEM {SYSTEM}\nELF {digest(binary)}\n".encode("ascii")
        rows = clocks.reference()
        first = b"CLOCK1 1 2 3 1 26250 5250 100 200\n"
        second = b"CLOCK1 4 5 6 1 26250 5250 300 400\n"
        source = head + first + rows + second + rows
        with contextlib.redirect_stdout(io.StringIO()):
            valid = clocks.receipt(source, binary)
            self.assertEqual(valid["runs"][0]["rows_sha256"], digest(rows))
            for bad in (source + b"\n", source[:-1], source.replace(b" 300 400", b" 400 300"),
                        source.replace(b" 300 400", b" 150 400"), source.replace(second, first),
                        source.replace(b"26250", b"26251", 1), source.replace(b" 4 5 6 ", b" 4 5 3 ", 1)):
                with self.assertRaises(ValueError):
                    clocks.receipt(bad, binary)
            with self.assertRaises(ValueError):
                clocks.receipt(source, binary + b"!")

    def test_sensor_envelope_requires_independent_processes_and_every_row(self):
        binary, source = b"example", b"sample"
        header = f"SYSTEM {SYSTEM}\nELF {digest(binary)}\n".encode("ascii")
        ref = {k: (k + "\n").encode("ascii") * 26250 for k in sensors.MODES}
        full = header
        for i, mode in enumerate(sensors.MODES):
            full += f"GUARD1 {mode} {i+1} {i+101} 0 26250 {3*i+1} {3*i+2}\n".encode("ascii") + ref[mode]
        with contextlib.redirect_stdout(io.StringIO()):
            doc = sensors.receipt(full, binary, source, ref)
            self.assertEqual(len(doc["runs"]), 8)
            self.assertEqual(doc["stdout_sha256"], digest(full))
            for bad in (full + b"\n", full[:-1], full.replace(b"QNX", b"other", 1),
                        full.replace(b"faults\n", b"broken\n", 1), full.replace(b"clean 2", b"clean 1"),
                        full.replace(b" 26250 4 5", b" 26250 1 2"), full.replace(b"GUARD1 loss", b"GUARD1 row")):
                with self.assertRaises(ValueError):
                    sensors.receipt(bad, binary, source, ref)


@unittest.skipUnless(NODE, "Node is required for sensor table generation")
class NativeReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            cls.cc = Path(host_compiler())
        except SystemExit as exc:
            raise unittest.SkipTest(str(exc)) from None
        cls.cxx = os.getenv("CXX") or shutil.which("c++") or shutil.which("g++")
        if not cls.cxx and cls.cc.with_name("g++.exe").is_file():
            cls.cxx = cls.cc.with_name("g++.exe")
        cls.source = sensors.fixture("code")
        cls.rows = {mode: sensors.fixture(mode) for mode in sensors.MODES}

    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="body replay ")
        self.addCleanup(temp.cleanup)
        self.cwd = Path(temp.name)
        self.env = os.environ.copy()
        self.env["PATH"] = str(self.cc.parent) + os.pathsep + self.env["PATH"]

    def command(self, status, *args):
        process = subprocess.run(args, cwd=self.cwd, env=self.env, capture_output=True, timeout=45)
        self.assertEqual(process.returncode, status, (args, process.stderr[:400], process.stdout[:200]))
        return process.stdout.replace(b"\r\n", b"\n")

    def compile(self, code, cpp):
        if cpp and not self.cxx:
            self.skipTest("C++17 compiler unavailable")
        src = self.cwd / ("test.cpp" if cpp else "test.c")
        exe = self.cwd / ("test.exe" if os.name == "nt" else "test")
        src.write_bytes(code)
        self.command(0, self.cxx if cpp else self.cc, "-std=c++17" if cpp else "-std=c11",
                     "-Wall", "-Wextra", "-Werror", "-O2", src, "-o", exe)
        return exe

    def exercise(self, cpp):
        exe = self.compile((ROOT / "native/clock_replay.c").read_bytes(), cpp)
        self.assertEqual(self.command(0, exe, "--dump"), clocks.reference())
        self.assertIn(b"0/26250 wrong", self.command(0, exe))
        self.assertIn(b"25000/26250 wrong frames | first at 5000", self.command(1, exe, "--locked"))
        self.command(2, exe, "--record")
        self.command(2, exe, "--locked", "--dump")
        exe = self.compile(self.source, cpp)
        self.assertEqual(self.command(0, exe, "--packets"), sensors.fixture("packets"))
        self.assertEqual(self.command(0, exe, "--clean", "--packets"), sensors.fixture("clean-packets"))
        self.assertIn(b"535/157500", self.command(1, exe))
        self.assertIn(b"0/157500", self.command(0, exe, "--clean"))
        for name in sensors.MODES:
            args = [] if name == "faults" else ["--clean"] if name == "clean" else ["--mutate", name]
            self.assertEqual(self.command(0, exe, "--dump", *args), self.rows[name])
        for invalid in (["--clean", "--clean"], ["--packets", "--dump"], ["--record"],
                        ["--mutate"], ["--mutate", "wrong"], ["--mutate", "pid", "--clean"]):
            self.command(2, exe, *invalid)
        reference = json.loads((ROOT / "evidence/qnx-sensors.json").read_text())
        self.assertEqual(reference["source_sha256"], digest(self.source))
        self.assertEqual([r["rows_sha256"] for r in reference["runs"]], [digest(v) for v in self.rows.values()])

    def test_monitor_regression_changes_replies_but_never_the_producer(self):
        alternate = sensors.fixture("omit-sequence")
        different = [(a, b) for a, b in zip(self.source.splitlines(), alternate.splitlines()) if a != b]
        self.assertEqual(len(different), 1)
        self.assertIn(b"mask |= SEQUENCE", different[0][0])
        exe = self.compile(alternate, False)
        self.assertEqual(self.command(0, exe, "--packets"), sensors.fixture("packets"))
        self.assertEqual(self.command(0, exe, "--clean", "--packets"), sensors.fixture("clean-packets"))
        self.assertIn(b"325/157500", self.command(1, exe))
        self.assertIn(b"0/157500", self.command(0, exe, "--clean"))
        record = json.loads((ROOT / "evidence/qnx-sensors-no-sequence.json").read_text())
        self.assertEqual(record["source_sha256"], digest(alternate))
        for i, name in enumerate(sensors.MODES):
            args = [] if name == "faults" else ["--clean"] if name == "clean" else ["--mutate", name]
            observed = self.command(0, exe, "--dump", *args)
            self.assertEqual(observed, sensors.without_sequence(self.rows[name]), name)
            self.assertEqual(digest(observed), record["runs"][i]["rows_sha256"], name)

    def test_c11(self):
        self.exercise(False)

    def test_cpp17(self):
        self.exercise(True)
