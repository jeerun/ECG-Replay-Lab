"""Exercise the CMake adapter, real linked library, and recorded QNX observations."""
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from tools import check_receiver

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "examples/packet-timing"
PROOF = ROOT / "evidence/qnx-ctest"
BRIDGE = ROOT / "tools/receiver_ctest.py"


def digest(data):
    return sha256(data).hexdigest()


@unittest.skipUnless(shutil.which("node"), "Node.js required")
class ReceiverCTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(prefix="Existing display ")
        self.addCleanup(scratch.cleanup)
        self.work = Path(scratch.name)
        self.build = self.work / "test results"

    def command(self, *args, code=0):
        child = subprocess.run(args, cwd=self.work, capture_output=True, timeout=90)
        self.assertEqual(child.returncode, code, (child.stdout[-1200:], child.stderr[-700:]))
        return child.stdout + child.stderr

    def bridge(self, file, *args, code=0):
        return self.command(sys.executable, "-B", BRIDGE, "--budget-us", "100000",
                            "--input", file, *args, code=code)

    def test_qnx_csv_matches_input_fixture_and_independent_scorer(self):
        for tag, count in (("rollover-bug", 4), ("rollover-fixed", 0), ("browser", 0)):
            with self.subTest(tag=tag):
                capture = EXAMPLES / (tag.split("-")[0] + ".csv")
                out = self.work / tag
                out.mkdir()
                fixture = check_receiver.freeze_receiver(out, capture, 100000)
                report = json.loads((PROOF / (tag + ".json")).read_bytes())
                self.assertEqual(report["qnx_system"], "QNX 8.0.0 x86pc")
                self.assertEqual(report["fixture_sha256"], digest(fixture.sources["test_receiver.c"]))
                self.assertEqual(report["input_sha256"], digest(fixture.canonical))
                self.assertRegex(report["program_sha256"], "^[0-9a-f]{64}$")
                data = check_receiver.validate_output((PROOF / (tag + ".csv")).read_bytes(), fixture.arrivals)
                self.assertEqual(digest(data), report["csv_sha256"])
                self.assertEqual(report["packets"], len(fixture.arrivals))
                self.assertEqual(report["budget_us"], 100000)
                path = self.work / (tag + ".json")
                job = check_receiver.score(out, "--input", PROOF / (tag + ".csv"),
                                           "--check", "display", "--json", path)
                self.assertEqual(job.returncode, int(bool(count)))
                actual = json.loads(path.read_bytes())
                self.assertEqual(report["display_mismatches"], count)
                self.assertEqual(actual["display_mismatches"], count)
                self.assertEqual(report["pass"], count == 0)
                if count:
                    first = actual["first"]
                    self.assertEqual((first["csv_line"], first["expected_sequence"],
                                      first["displayed_sequence"]), (5, 0, 4294967295))

    def test_emission_ignores_previous_screen_and_rejects_bad_inputs(self):
        source = self.bridge(EXAMPLES / "safe.csv", "--emit")
        self.assertEqual(source, self.bridge(EXAMPLES / "bug.csv", "--emit"))
        path = self.work / "shift 3.csv"
        path.write_bytes(check_receiver.HEADER + b"\n3,0,4\n0,#include,0\n")
        self.assertNotIn(b"#include", self.bridge(path, "--emit", code=2))
        self.bridge(EXAMPLES / "safe.csv", "--emit", "--qnx-ssh", "unused", code=2)
        self.bridge(EXAMPLES / "safe.csv", "--program", "unused", code=2)

    def test_stale_fixture_and_non_qnx_binary_cannot_run(self):
        args = ["--program", __file__, "--output", self.build]
        path = EXAMPLES / "rollover.csv"
        key = digest(self.bridge(path, "--emit"))
        self.assertIn(b"capture or reference changed",
                      self.bridge(EXAMPLES / "browser.csv", *args, "--fixture", key, code=2))
        self.assertIn(b"ELF", self.bridge(path, *args, "--fixture", key, "--qnx-ssh", "unused", code=2))
        self.assertFalse(self.build.exists())

    def configure(self, source, *args, code=0):
        options = ["-G", "Ninja"] if shutil.which("ninja") else []
        return self.command("cmake", "-S", source, "-B", self.build, *options,
                            "-DECG_REPLAY_PYTHON=" + sys.executable, "-DCMAKE_BUILD_TYPE=Release",
                            *args, code=code)

    def compile(self):
        self.command("cmake", "--build", self.build, "--config", "Release")

    def ctest(self, fail=False):
        return self.command("ctest", "--test-dir", self.build, "-C", "Release", "-j", "2",
                            "-L", "ecg-replay", "--no-tests=error", "--output-on-failure",
                            code=8 if fail else 0)

    @unittest.skipUnless(shutil.which("cmake") and shutil.which("ctest"), "CMake and CTest required")
    def test_linked_product_fails_then_passes_without_editing_generated_files(self):
        for broken in (True, False):
            self.configure(EXAMPLES / "cmake", "-DDEMO_WRAP_BUG=" + ("ON" if broken else "OFF"))
            self.compile()
            output = self.ctest(fail=broken)
            if broken:
                self.assertIn(b"CSV line 5, packet 0, expected 0, displayed 4294967295", output)
            for case in ("browser", "rollover"):
                folder = self.build / "ecg-replay/screen" / case / "results/Release"
                receipt = json.loads((folder / "host.json").read_bytes())
                expected = "browser" if case == "browser" else "rollover-" + ("bug" if broken else "fixed")
                data = (folder / "host.csv").read_bytes()
                self.assertEqual(data, (PROOF / (expected + ".csv")).read_bytes())
                self.assertIsNone(receipt["qnx_system"])
                self.assertEqual(receipt["csv_sha256"], digest(data))
                self.assertEqual(receipt["pass"], expected != "rollover-bug")

    @unittest.skipUnless(shutil.which("cmake") and shutil.which("ctest"), "CMake and CTest required")
    def test_external_project_tracks_edits_and_isolates_suites(self):
        src = self.work / "external app"
        src.mkdir()
        shutil.copytree(EXAMPLES / "cmake", src / "lib")
        # The product can itself ship the guard. The test's CSV writer must
        # neither redefine these symbols nor satisfy their references.
        with (src / "lib/screen.c").open("a", encoding="ascii") as screen:
            screen.write("\n#define ECG_DELIVERY_LIBRARY\n#include \"delivery.c\"\n")
        shutil.copyfile(ROOT / "native/delivery.c", src / "lib/delivery.c")
        text = """cmake_minimum_required(VERSION 3.20)
project(Existing LANGUAGES C)
include(CTest)
add_library(product STATIC lib/screen.c)
include("@ROOT@/cmake/ECGReceiver.cmake")
foreach(limit IN ITEMS 100000 25000)
  ecg_add_receiver_tests(SUITE watch_${limit} TARGET product ADAPTER lib/adapter.h
                         LIMIT_US ${limit} CAPTURES "after reset.csv")
endforeach()
"""
        project = src / "CMakeLists.txt"
        project.write_text(text.replace("@ROOT@", ROOT.as_posix()), encoding="utf-8")
        stream = src / "after reset.csv"
        stream.write_bytes(check_receiver.HEADER + b"\n7,0,25001\n")
        self.configure(src)
        self.compile()
        self.ctest()
        folder = self.build / "ecg-replay"
        for limit, last in ((100000, b"7"), (25000, b"-")):
            csv = folder / f"watch_{limit}/after_reset/results/Release/host.csv"
            self.assertTrue(csv.read_bytes().endswith(b"," + last + b"\n"))
        stream.write_bytes(check_receiver.HEADER + b"\n8,0,25\n")
        self.assertIn(b"Build the project", self.ctest(fail=True))
        self.compile()
        self.ctest()
        self.assertTrue(csv.read_bytes().endswith(b",8\n"))
        self.assertIn(b"requires a QNX cross-build",
                      self.configure(src, "-DECG_REPLAY_QNX_SSH=unused", code=1))
        project.write_text(project.read_text(encoding="utf-8").replace(
            'CAPTURES "after reset.csv"', 'CAPTURES "after reset.csv" "after reset.csv"'), encoding="utf-8")
        self.assertIn(b"Duplicate case", self.configure(src, "-DECG_REPLAY_QNX_SSH=", code=1))
        self.configure(src, "-DBUILD_TESTING=OFF")
        self.compile()


if __name__ == "__main__":
    unittest.main()
