"""Compile the file exported by Reply order and exercise it as an outside client."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

from native.build import host_compiler
from tools import capture_renderers


ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")
CLI = ROOT / "tools/check_order.mjs"


class CollectNative(unittest.TestCase):
    def test_prefix_checks_platform_hash_status_order_and_trailing_data(self):
        program, source = b"prefix", b"source"
        record = json.loads((ROOT / "evidence/qnx-frame-diff.json").read_bytes())["runs"][0]
        header = b"SYSTEM QNX 8.0.0 x86pc\nELF " + capture_renderers.digest(program).encode() + b"\n"
        raw = header + b"".join((r["stdout"] + f"EXIT {r['exit']}\n").encode() for r in record["checks"])
        actual = capture_renderers.check_prefix(raw, program, source)
        self.assertEqual(actual["checks"], record["checks"])
        self.assertEqual(actual["source_sha256"], capture_renderers.digest(source))
        for broken in (raw.replace(b"x86pc", b"other"), raw.replace(b"ELF ", b"ELF 0"),
                       raw.replace(b"EXIT 1", b"EXIT 0"), raw.replace(b"Reply 5", b"\nReply 5"),
                       raw[:-1], raw + b"\n", raw + raw):
            with self.assertRaises(ValueError):
                capture_renderers.check_prefix(broken, program, source)

    def test_guest_and_host_must_agree_on_the_executable_and_every_screen(self):
        program, source = b"test binary", b"sample"
        log = b"720/720 pass | 0 mixed | 0 backward | 0 stale | 0 early\n"
        data = {"capture_sha256": "a" * 64, "trials": [{"frames": ["AAA", "BBB"]}]}
        expected = (json.dumps(data) + "\n").encode("ascii")
        header = b"SYSTEM QNX 8.0.0 x86pc\nELF " + capture_renderers.digest(program).encode("ascii") + b"\n"
        raw = header + log + b"EXIT 0\n" + expected

        def read(output):
            return capture_renderers.check_run(output, program, source, expected, "versioned")

        checked = read(raw)
        self.assertEqual(checked["screens"], "AAABBB")
        self.assertEqual(checked["guest_elf_sha256"], checked["cross_built_elf_sha256"])
        self.assertEqual(checked["frames_sha256"], capture_renderers.digest(expected))
        for bad in (raw.replace(b"8.0.0", b"7.0.0"), raw.replace(b"ELF ", b"ELF a"),
                    raw.replace(b"EXIT 0", b"EXIT 1"), raw.replace(b"BBB", b"AAA"), raw[:-1]):
            with self.assertRaises(ValueError):
                read(bad)


@unittest.skipUnless(NODE, "Node.js exports the native fixture")
class NativeRenderer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            cc = Path(host_compiler())
        except SystemExit as exc:
            raise unittest.SkipTest(str(exc)) from None
        cxx = os.getenv("CXX") or shutil.which("c++") or shutil.which("g++")
        if not cxx and cc.with_name("g++.exe").is_file():
            cxx = cc.with_name("g++.exe")
        cls.cc, cls.cxx = cc, cxx

    def setUp(self):
        space = tempfile.TemporaryDirectory(prefix="native renderer ")
        self.addCleanup(space.cleanup)
        self.dir = Path(space.name)
        self.src = self.dir / "renderer.c"
        self.ref = self.dir / "reference.json"
        self.env = os.environ.copy()
        self.env["PATH"] = str(self.cc.parent) + os.pathsep + self.env["PATH"]

    def cmd(self, code, *args):
        process = subprocess.run(args, env=self.env, cwd=self.dir, capture_output=True, timeout=45)
        self.assertEqual(process.returncode, code, (args, process.stderr[:512], process.stdout[:330]))
        return process.stdout.decode("utf-8")

    def export(self, policy, repeat=False):
        extra = ["--receipt", ROOT / "evidence/qnx-order-repeat.json"] if repeat else []
        self.cmd(int(policy != "versioned"), NODE, CLI, "--policy", policy,
                 "--c-test", self.src, "--save", self.ref, *extra)

    def compile(self, source, cpp=False):
        compiler = self.cxx if cpp else self.cc
        if not compiler:
            self.skipTest("Set CXX to exercise the C++17 adapter")
        binary = self.dir / (source.stem + (".exe" if os.name == "nt" else ".bin"))
        self.cmd(0, compiler, "-std=c++17" if cpp else "-std=c11", "-Wall", "-Wextra",
                 "-Werror", "-pedantic", source.name, "-o", binary.name)
        return binary

    def check_policies(self, cpp):
        for repeat in (False, True):
            for policy, passed in (("arrival", 0), ("panel", 0), ("batch", 360), ("versioned", 720)):
                with self.subTest(policy=policy, repeat=repeat):
                    self.src.unlink(missing_ok=True)
                    self.ref.unlink(missing_ok=True)
                    self.export(policy, repeat)
                    source = self.dir / (policy + (".cpp" if cpp else ".c"))
                    source.write_bytes(self.src.read_bytes())
                    binary = self.compile(source, cpp)
                    out = self.dir / (policy + str(repeat) + ".json")
                    summary = self.cmd(int(passed != 720), binary, "--save", out.name)
                    self.assertIn(f"{passed}/720 pass", summary)
                    self.assertEqual(out.read_bytes(), self.ref.read_bytes())
                    stale = policy in ("arrival", "batch")
                    focus = self.cmd(int(stale), binary, "--focus", "stale", "36", "35")
                    self.assertIn("Order 36 " + ("FAIL" if stale else "PASS"), focus)
                    self.assertIn("Order 35 PASS", focus)
                    self.cmd(2, binary, "--save", out.name)
                    self.assertEqual(out.read_bytes(), self.ref.read_bytes())

    def test_c11(self):
        self.check_policies(False)

    def test_cpp17(self):
        self.check_policies(True)

    def check_prefix(self, cpp):
        for run in ("1", "2"):
            self.src.unlink(missing_ok=True)
            self.ref.unlink(missing_ok=True)
            out = self.cmd(1, NODE, CLI, "--scenario", "hold", "--run", run,
                           "--repro", self.src, "--save", self.ref)
            self.assertIn("order 36 | 5/6 replies", out)
            receipts = json.loads((ROOT / "evidence/qnx-frame-diff.json").read_bytes())
            row = receipts["runs"][int(run) - 1]
            self.assertEqual(capture_renderers.digest(self.src.read_bytes()), row["source_sha256"])
            src = self.dir / ("repro.cpp" if cpp else "repro.c")
            src.write_bytes(self.src.read_bytes())
            binary = self.compile(src, cpp)
            for check in row["checks"]:
                result = self.cmd(check["exit"], binary, *check["args"].split())
                self.assertEqual(result.replace("\r\n", "\n"), check["stdout"])
            self.assertIn("Reply 4", self.cmd(0, binary, "--reference", "--until", "4"))
            for args in (("--until", "6"), ("--until", "0"), ("--until", "05"), ("--until", ""),
                         ("--until", "1", "--until", "2"), ("--reference", "--reference"), ("--test",)):
                self.cmd(2, binary, *args)
            self.src.unlink()
            self.cmd(1, NODE, CLI, "--observed", self.ref, "--repro", self.src)
            self.assertIn(b"recorded snapshots only", self.src.read_bytes())
            src.write_bytes(self.src.read_bytes())
            binary = self.compile(src, cpp)
            self.assertIn("AAA vs BBB | DIFF", self.cmd(1, binary))
            self.assertIn("BBB vs BBB | match", self.cmd(0, binary, "--reference"))

        for host, ref in zip(("arrival", "panel", "batch", "versioned"),
                             ("versioned", "arrival", "panel", "batch")):
            with self.subTest(host=host, reference=ref, cpp=cpp):
                self.src.unlink()
                summary = self.cmd(1, NODE, CLI, "--policy", host, "--against", ref,
                                   "--repro", self.src)
                src.write_bytes(self.src.read_bytes())
                binary = self.compile(src, cpp)
                output = self.cmd(1, binary)
                self.assertIn("| DIFF", output)
                self.assertIn(f"{output.count('Reply ')}/6 replies", summary)
                self.assertNotIn("| DIFF", self.cmd(0, binary, "--reference"))
        self.src.unlink()
        self.cmd(0, NODE, CLI, "--policy", "versioned", "--repro", self.src)
        src.write_bytes(self.src.read_bytes())
        binary = self.compile(src, cpp)
        self.assertEqual(self.cmd(0, binary).count(" | match"), 6)

    def test_prefix_c11(self):
        self.check_prefix(False)

    def test_prefix_cpp17(self):
        self.check_prefix(True)

    def test_independent_screen_and_invalid_snapshot(self):
        self.export("versioned")
        original = self.src.read_text(encoding="ascii")
        # The adapter predicts all three B panels before the replies arrive.
        # Checking the final screen alone would miss this bug in every order.
        guessed = self.dir / "predicted.c"
        guessed.write_text(original.replace("return r->visible;",
                                          "Screen b = {{'B','B','B'}}; return b;"), encoding="ascii")
        binary = self.compile(guessed)
        saved = self.dir / "predicted.json"
        self.assertIn("720 early", self.cmd(1, binary, "--save", saved.name))
        observed = self.cmd(1, NODE, CLI, "--observed", saved)
        self.assertIn("720 early", observed)
        self.assertEqual(json.loads(saved.read_bytes())["trials"][0]["frames"], ["BBB"] * 6)
        invalid = self.dir / "invalid.c"
        invalid.write_text(original.replace("return r->visible;",
                                          "r->visible.panel[1] = '?'; return r->visible;"), encoding="ascii")
        bad = self.dir / "invalid.json"
        self.cmd(2, self.compile(invalid), "--save", bad.name)
        self.assertFalse(bad.exists())

    def check_patch_replays(self, cpp):
        receipts = json.loads((ROOT / "evidence/qnx-patch.json").read_bytes())
        for row in receipts["runs"]:
            for scenario, key, name in (("guard", "prefix", "frame-repro"), ("shift", "swap", "swap-repro")):
                with self.subTest(run=row["run"], scenario=scenario):
                    kit = self.dir / f'{scenario}-{row["run"]}.zip'
                    args = ["--scenario", "shift"] if scenario == "shift" else []
                    self.cmd(int(scenario == "shift"), NODE, ROOT / "tools/compare_frames.mjs",
                             "--run", str(row["run"]), "--kit", kit, *args)
                    src = self.dir / (name + (".cpp" if cpp else ".c"))
                    with ZipFile(kit) as archive:
                        src.write_bytes(archive.read(name + ".c"))
                    expected = row[key]
                    self.assertEqual(capture_renderers.digest(src.read_bytes()), expected["source_sha256"])
                    binary = self.compile(src, cpp)
                    for check in expected["checks"]:
                        if key == "swap":
                            flags = check["args"].split()
                        elif check["renderer"] == "control":
                            flags = ["--reference"]
                        else:
                            flags = ["--until", "5"] if check["limit"] == 5 else []
                        output = self.cmd(check["exit"], binary, *flags)
                        self.assertEqual(output.replace("\r\n", "\n"), check["stdout"])
                    for invalid in (("--until", "0"), ("--until", "05"), ("--until", "7"),
                                    ("--until",), ("--reference", "--before")):
                        self.cmd(2, binary, *invalid)
                    if key == "swap":
                        self.cmd(2, binary, "--until", "6")
                        self.assertEqual(self.cmd(1, binary), self.cmd(1, binary, "--after"))

    def test_patch_c11(self):
        self.check_patch_replays(False)

    def test_patch_cpp17(self):
        self.check_patch_replays(True)

    def test_order_table_and_argument_validation(self):
        self.export("versioned")
        binary = self.compile(self.src)
        for args in [("--focus", "stale"), ("--focus", "mixed", "1", "1"),
                     ("--focus", "any", "01"), ("--focus", "any", "0"),
                     ("--focus", "early", "721"), ("--focus", "all", "1"),
                     ("--focus", "backward", "3x"), ("--focus", "any", "1", "2", "3"),
                     ("--save", "file.txt"), ("--save", "new.json", "--focus", "any", "1")]:
            self.cmd(2, binary, *args)
        self.assertFalse((self.dir / "new.json").exists())
        self.assertFalse((self.dir / "file.txt").exists())
        corrupt = self.dir / "corrupt.c"
        corrupt.write_text(self.src.read_text(encoding="ascii").replace('"012345"', '"012354"', 1),
                           encoding="ascii")
        self.cmd(2, self.compile(corrupt), "--save", "bad.json")
        self.assertFalse((self.dir / "bad.json").exists())


if __name__ == "__main__":
    unittest.main()
