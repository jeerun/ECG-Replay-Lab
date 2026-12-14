"""Exercise the files exported by the browser and Node on a C11 host."""
import hashlib
import json
import os
from pathlib import Path
import random
import shutil
import subprocess
import tempfile
import unittest
from xml.etree import ElementTree
from zipfile import ZipFile

from native.build import host_compiler

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "tools/check_delivery.mjs"
C = ROOT / "native/delivery.c"
HEADER = b"sequence,sent_us,received_us\n"
FOUR = HEADER[:-1] + b",displayed_sequence\n"
BUG = FOUR + b"70,0,2000,70\n72,24000,39000,72\n71,12000,172000,71\n73,180000,185000,73\n"
SAFE = BUG.replace(b"172000,71", b"172000,72")


@unittest.skipUnless(shutil.which("node"), "Node.js required")
class DeliveryTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory(prefix="Timing kit ")
        self.addCleanup(work.cleanup)
        self.folder = Path(work.name)

    def call(self, *args, data=b"", expected=0):
        result = subprocess.run(args, cwd=self.folder, input=data, timeout=45, capture_output=True)
        self.assertEqual(result.returncode, expected, (args, result.stdout[:120], result.stderr[:180]))
        return result.stdout

    def cli(self, *args, **kwargs):
        return self.call("node", CLI, *args, **kwargs)

    def compile(self, name):
        try:
            cc = host_compiler()
        except SystemExit:
            self.skipTest("C11 compiler required")
        exe = self.folder / (name + (".exe" if os.name == "nt" else ""))
        self.call(cc, "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", name + ".c", "-o", exe.name)
        return exe

    def build(self):
        shutil.copyfile(C, self.folder / "delivery.c")
        return self.compile("delivery")

    def test_kit_compiles_and_both_capture_examples_produce_identical_input(self):
        self.cli("--example", "bug", "--kit", "test.zip", "--junit", "review.xml", "--json", "summary.json", expected=1)
        with ZipFile(self.folder / "test.zip") as z:
            self.assertEqual(set(z.namelist()), {"delivery.c", "record.c", "record.mjs", "packet-recorder.mjs",
                                                 "replay.c", "replay.mjs", "receiver.h",
                                                 "test_receiver.c", "test-receiver.mjs", "CMakeLists.txt",
                                                 "START HERE.txt", "LICENSE", "packets.csv", "expected.json", "delivery.xml", "input-log.txt"})
            self.assertEqual(z.read("delivery.c"), C.read_bytes().replace(b"\r\n", b"\n"))
            self.assertEqual(z.read("LICENSE"), (ROOT / "LICENSE").read_text(encoding="utf8").encode())
            self.assertEqual(z.read("packets.csv"), BUG)
            self.assertEqual(z.read("delivery.xml"), (self.folder / "review.xml").read_bytes())
            self.assertEqual(z.read("expected.json"), (self.folder / "summary.json").read_bytes())
            self.assertEqual(ElementTree.fromstring(z.read("delivery.xml")).attrib["failures"], "1")
            self.assertIn(b"DELIVERY 1 QNX", z.read("input-log.txt"))
            z.extractall(self.folder)
        native = self.compile("replay")
        receipt = json.loads((ROOT / "evidence/qnx-delivery.json").read_bytes())["receiver"]
        for name, expected in receipt["files"].items():
            self.assertEqual(hashlib.sha256((self.folder / name).read_bytes()).hexdigest(), expected)
        for name, opts, data in [("bug", ("--unfiltered",), BUG), ("safe", (), SAFE),
                                 ("regressed", ("--stuck",), SAFE.replace(b"185000,73", b"185000,72"))]:
            lines = receipt["runs"][name].split("\n", 2)
            self.assertEqual(lines[:2], ["SYSTEM QNX 8.0.0 x86pc", "ELF " + receipt["elf_sha256"]])
            self.assertEqual(lines[2].encode(), data)
            self.assertEqual(self.call(native, *opts).replace(b"\r\n", b"\n"), data)
            self.assertEqual(self.call("node", "replay.mjs", *opts), data)
        self.call(native, "--unknown", expected=2)
        self.assertEqual(self.call("node", "record.mjs"), BUG)
        self.assertEqual(self.call(self.compile("record")).replace(b"\r\n", b"\n"), BUG)
        probe = self.compile("delivery")
        log = self.call(probe, "--check", "display", data=BUG, expected=1)
        self.assertIn(b"END 4 1 1 1", log)
        self.assertIn(b"END 4 1 0 0", self.call(probe, "--check", "display", data=SAFE))
        self.assertIn(b"END 4 1 0 1", self.call(probe, "--check", "transport", data=SAFE, expected=1))
        (self.folder / "result.txt").write_bytes(log)
        self.cli("--input", "packets.csv", "--result", "result.txt", "--json", "host.json", expected=1)
        self.assertEqual((self.folder / "host.json").read_bytes(), (self.folder / "expected.json").read_bytes())

    def test_kit_checks_the_receiver_without_redirects_or_an_external_oracle(self):
        self.cli("--example", "bug", "--kit", "kit.zip", expected=1)
        with ZipFile(self.folder / "kit.zip") as z:
            z.extractall(self.folder)
        check = self.compile("test_receiver")
        self.assertEqual(self.call(check, "--csv").replace(b"\r\n", b"\n"), SAFE)
        self.call(check, "--unknown", expected=2)
        self.assertIn(b"PASS All 4 display decisions", self.call(check))
        node = ["node", "test-receiver.mjs"]
        self.assertIn(b"PASS All 4", self.call(*node, "--save", "my build.csv"))
        self.assertEqual((self.folder / "my build.csv").read_bytes(), SAFE)
        self.call(*node, "--unfiltered", "--save", "my build.csv", expected=2)
        self.assertEqual((self.folder / "my build.csv").read_bytes(), SAFE)
        self.call(*node, "--save", "receiver.h", expected=2)
        self.call(*node, "--unknown", expected=2)
        self.assertIn(b"line 4, packet 71", self.call(*node, "--unfiltered", "--save", "initial.csv", expected=1))
        self.assertEqual((self.folder / "initial.csv").read_bytes(), BUG)
        self.assertIn(b"line 5, packet 73", self.call(*node, "--stuck", expected=1))

        # The previous display, editable files and callback cannot change the reference.
        (self.folder / "packets.csv").unlink()
        (self.folder / "expected.json").unlink()
        c = self.folder / "delivery.c"
        c.write_text(c.read_text().replace("if (!flags) {", "if (1) {"))
        js = self.folder / "replay.mjs"
        js.write_text(js.read_text().replace("return last?.seq??null;", "return seq;"))
        check = self.compile("test_receiver")
        self.assertEqual(self.call(check, "--csv", expected=1).replace(b"\r\n", b"\n"), BUG)
        first = self.call(check, expected=1).replace(b"\r\n", b"\n")
        self.assertIn(b"FAIL CSV line 4, packet 71, expected 72, displayed 71", first)
        self.assertEqual(self.call(*node, expected=1), first)
        js.write_text(js.read_text().replace("return seq;", "throw Error('receiver offline');"))
        self.call(*node, "--save", "bad.csv", expected=2)
        self.assertFalse((self.folder / "bad.csv").exists())
        js.write_text(js.read_text().replace("throw Error('receiver offline');", "return seq;")
                      .replace("[73,180000,185000]", "[73,180001,185000]"))
        self.call(*node, "--save", "invalid.csv", expected=2)
        self.assertFalse((self.folder / "invalid.csv").exists())
        h = self.folder / "receiver.h"
        h.write_text(h.read_text().replace("return screen.valid;", "return -1;"))
        self.call(self.compile("test_receiver"), expected=2)

    def test_native_log_is_checked_against_actual_input_and_settings(self):
        receipt = json.loads((ROOT / "evidence/qnx-delivery.json").read_bytes())
        self.assertEqual(receipt["source_sha256"], hashlib.sha256(C.read_bytes().replace(b"\r\n", b"\n")).hexdigest())
        path = self.folder / "result.txt"
        path.write_bytes(receipt["safe"].encode("ascii"))
        args = ["--input", "-", "--result", path]
        self.assertIn(b"PASS", self.cli(*args, data=SAFE.replace(b"\n", b"\r\n")))
        for data, extra in [(BUG, ()), (SAFE, ("--check", "transport")), (SAFE, ("--budget-ms", "500")),
                            (SAFE.replace(b"185000", b"185001"), ())]:
            self.cli(*args, *extra, "--json", "wrong.json", data=data, expected=2)
            self.assertFalse((self.folder / "wrong.json").exists())
        path.write_bytes(path.read_bytes().replace(b" 5 72 ", b" 0 71 "))
        self.cli(*args, data=SAFE, expected=2)

    def test_replay_exercises_local_receiver_code_and_handles_blanks_and_wrap(self):
        data = HEADER + b"4294967295,0,300000\n4294967295,300001,300002\n0,300003,300004\n0,300003,300005\n"
        self.cli("--input", "-", "--kit", "wrap.zip", data=data, expected=1)
        with ZipFile(self.folder / "wrap.zip") as z:
            z.extractall(self.folder)
        expected = FOUR + b"4294967295,0,300000,-\n4294967295,300001,300002,4294967295\n0,300003,300004,0\n0,300003,300005,0\n"
        exe = self.compile("replay")
        self.assertEqual(self.call(exe).replace(b"\r\n", b"\n"), expected)
        self.assertEqual(self.call("node", "replay.mjs"), expected)
        self.assertEqual(self.call(self.compile("test_receiver"), "--csv").replace(b"\r\n", b"\n"), expected)
        self.assertIn(b"PASS", self.call("node", "test-receiver.mjs"))
        header, module = self.folder / "receiver.h", self.folder / "replay.mjs"
        header.write_text(header.read_text().replace("return screen.valid;", "return 0;"))
        module.write_text(module.read_text().replace("return last?.seq??null;", "return null;"))
        blanks = FOUR + b"".join(line + b",-\n" for line in data.splitlines()[1:])
        self.assertEqual(self.call(self.compile("replay")).replace(b"\r\n", b"\n"), blanks)
        self.assertEqual(self.call("node", "replay.mjs"), blanks)
        self.cli("--input", "-", "--check", "display", data=blanks, expected=1)
        result = self.call(self.compile("test_receiver"), expected=1).replace(b"\r\n", b"\n")
        self.assertIn(b"expected 4294967295, displayed blank", result)
        self.assertIn(b"3 of 4", result)
        self.assertEqual(result, self.call("node", "test-receiver.mjs", expected=1))

    def test_build_comparison_keeps_the_candidate_gate_and_checks_every_arrival(self):
        earlier = self.folder / "prior build.csv"
        earlier.write_bytes(BUG)
        args = ["--before", earlier, "--input", "-", "--changes", "changes.csv",
                "--json", "review.json", "--junit", "review.xml", "--repro", "fail.zip"]
        for bad, options in [(SAFE.replace(b"39000", b"39001"), ()), (SAFE, ("--check", "transport")),
                             (HEADER + b"1,1,2\n", ())]:
            self.cli(*args, *options, data=bad, expected=2)
            for path in ("changes.csv", "review.json", "review.xml", "fail.zip"):
                self.assertFalse((self.folder / path).exists())
        regressed = SAFE.replace(b"185000,73", b"185000,72")
        message = self.cli(*args, data=regressed, expected=1)
        self.assertIn(b"First new mismatch at CSV line 5", message)
        report = json.loads((self.folder / "review.json").read_bytes())
        self.assertFalse(report["pass"])
        self.assertEqual(report["check"], "display")
        self.assertEqual(report["comparison"]["first_new"]["csv_line"], 5)
        self.assertEqual(report["comparison"]["first_fixed"]["csv_line"], 4)
        self.assertEqual((self.folder / "changes.csv").read_text().splitlines()[1:],
                         ["4,71,71,72,72,fixed", "5,73,73,72,73,new"])
        self.assertEqual(ElementTree.parse(self.folder / "review.xml").getroot().get("failures"), "1")
        with ZipFile(self.folder / "fail.zip") as z:
            self.assertEqual(z.read("packets.csv"), FOUR + b"73,180000,185000,72\n")
        self.cli("--input", "-", "--before", earlier, "--json", "fixed.json", data=SAFE)
        self.assertTrue(json.loads((self.folder / "fixed.json").read_bytes())["pass"])
        self.cli("--input", "-", "--changes", "missing.csv", data=SAFE, expected=2)
        self.assertFalse((self.folder / "missing.csv").exists())

    def test_native_demo_is_measured_and_demo_failure_is_expected(self):
        exe = self.build()
        log = self.call(exe, "--demo", expected=1)
        self.assertIn(b"DELIVERY 1 HOST - - - - - 100000 transport demo", log)
        self.assertEqual(log.count(b"\nE "), 8)
        self.cli("--input", "-", "--json", "demo.json", data=log, expected=1)
        result = json.loads((self.folder / "demo.json").read_bytes())
        self.assertGreaterEqual(result["reasons"]["late"], 2)
        self.assertGreaterEqual(result["max_us"], 120000)

    def test_randomized_native_stream_matches_the_independent_host_check(self):
        rng = random.Random(47)
        rows = []
        for i in range(1300):
            received = 2**53 - 20000000 + i * 7000
            sent = received - rng.randint(1, 200000)
            seq = (i + rng.randrange(-4, 4) - 50) % 2**32
            shown = "-" if i % 9 == 0 else str(seq)
            rows.append(f"{seq},{sent},{received},{shown}")
        packet = FOUR + "\n".join(rows).encode("ascii")
        exe = self.build()
        for gate in ("display", "transport"):
            log = self.call(exe, "--check", gate, "--budget-us", "87654", data=packet, expected=1)
            (self.folder / "run.txt").write_bytes(log)
            out = self.cli("--check", gate, "--input", "-", "--budget-ms", "87.654",
                           "--result", "run.txt", data=packet, expected=1)
            self.assertIn(b"1300 packets", out)
            self.assertIn(b"87654 us", out)

    def test_native_parser_rejects_malformed_or_oversized_inputs(self):
        exe = self.build()
        for bad in (b"", b"1,0,1\n\n", b"1,0,2\n2,1,1", b"01,0,2", b"2,0,2\0", b"1,2,1",
                    b"4294967296,0,9", b"1,1,2\r", b"1,1,2\x1a", b"0,1,2,3", b"1,0,9007199254740992",
                    b"1,0,2" + b"8"*130, b"2,0,2\n"*20001):
            output = self.call(exe, data=HEADER+bad, expected=2)
            self.assertNotIn(b"END ", output)
        for args in (["--check", "display"], ["--budget-us", "60000001"], ["--budget-us", "01"],
                     ["--budget-us", "0"], ["--demo", "--check", "display"], ["--demo", "--demo"], ["--unknown"]):
            self.call(exe, *args, data=HEADER+b"1,0,2", expected=2)
        self.assertIn(b"END 1 0 0 0", self.call(exe, data=HEADER+b"4294967295,1,100001"))
        self.assertIn(b"END 1 1 0 0", self.call(exe, "--check", "display", data=FOUR+b"0,0,100001,-"))

    def test_local_library_observes_wraparound_and_flushes_outside_the_receiver(self):
        shutil.copyfile(C, self.folder / "delivery.c")
        (self.folder / "library.c").write_text("""
#define ECG_DELIVERY_LIBRARY
#include "delivery.c"
int main(void) {
    struct delivery_state s = {0};
    struct delivery_record a[] = {{1, 10, 30, 0, 999}, {2, 40, 41, 1, 2}};
    if (delivery_step(&s, UINT32_MAX, 0, 1, 1)) return 1;
    if (delivery_step(&s, 0, 1, 2, 1)) return 2;
    if (delivery_step(&s, UINT32_MAX, 0, 2, 1) != (REORDERED|LATE) || s.sequence) return 3;
    if (delivery_write_csv(stdout, a, 2, 1)) return 4;
    if (delivery_write_csv(stdout, a, 2, 0)) return 5;
    a[1].received_us = 20;
    if (delivery_write_csv(stdout, a, 2, 0) != -1) return 6;
    if (delivery_write_csv(stdout, a, 20001, 0) != -1) return 7;
    if (delivery_write_csv(stdout, a, 0, 0) != -1) return 8;
    return 0;
}
""", encoding="ascii")
        result = self.call(self.compile("library")).replace(b"\r\n", b"\n")
        self.assertEqual(result, FOUR+b"1,10,30,-\n2,40,41,2\n"+HEADER+b"1,10,30\n2,40,41\n")

    def test_minimal_zip_builds_a_real_guard_test_and_catches_a_regression(self):
        self.cli("--example", "bridge", "--minimal", "small.csv", "--repro", "small.zip", expected=1)
        with ZipFile(self.folder / "small.zip") as z:
            self.assertEqual(set(z.namelist()), {"packets.csv", "delivery.c", "delivery.xml", "test_guard.c",
                                                 "source-lines.json", "expected.json", "LICENSE", "START HERE.txt"})
            self.assertEqual(z.read("packets.csv"), (self.folder / "small.csv").read_bytes())
            self.assertEqual(json.loads(z.read("source-lines.json"))["original_csv_lines"], [20, 21])
            self.assertEqual(json.loads(z.read("expected.json"))["first"]["csv_line"], 3)
            self.assertEqual(z.read("packets.csv").count(b"\n"), 3)
            all_files = b"".join(z.read(f) for f in z.namelist())
            entire_stream = (ROOT / "examples/packet-timing/browser.csv").read_bytes().splitlines()
            self.assertEqual(z.read("packets.csv").splitlines()[1:], entire_stream[-2:])
            self.assertNotIn(b"SYSTEM QNX 8.0.0 x86pc", all_files)
            for omitted in entire_stream[1:-2]:
                self.assertNotIn(omitted.split(b",")[1], all_files)
            z.extractall(self.folder)
        self.assertIn(b"PASS", self.call(self.compile("test_guard")))
        exe = self.compile("delivery")
        log = self.call(exe, "--check", "transport", data=(self.folder / "small.csv").read_bytes(), expected=1)
        self.assertIn(b"END 2 1 0 1", log)
        c = self.folder / "delivery.c"
        c.write_bytes(c.read_bytes().replace(b"flags |= REORDERED;", b"flags |= 0;"))
        self.call(self.compile("test_guard"), expected=1)
        self.cli("--example", "safe", "--minimal", "unused.csv", "--repro", "unused.zip")
        self.assertFalse((self.folder / "unused.csv").exists())
        self.assertFalse((self.folder / "unused.zip").exists())

    def test_one_event_repro_can_distinguish_blank_from_sequence_zero(self):
        for i, data in enumerate((FOUR+b"0,0,100001,0\n", FOUR+b"0,0,0,-\n")):
            path = self.folder / f"one-{i}.zip"
            self.cli("--input", "-", "--check", "display", "--repro", path, data=data, expected=1)
            with ZipFile(path) as z:
                self.assertEqual(z.read("packets.csv"), data)
                z.extractall(self.folder)
            self.assertIn(b"PASS", self.call(self.compile("test_guard")))

    def test_cli_reports_error_without_overwriting_inputs_or_prior_outputs(self):
        path = self.folder / "capture.csv"
        path.write_bytes(BUG)
        for args in (["--input", path, "--json", path], ["--input", path, "--kit", "same", "--json", "same"],
                     ["--input", path, "--example", "bug"], ["--example", "bogus"], ["--example", "demo", "--check", "display"],
                     ["--input", path, "--check", "display", "--check", "display"], ["--input", path, "--budget-ms", "-1"]):
            self.cli(*args, expected=2)
            self.assertEqual(path.read_bytes(), BUG)
            self.assertFalse((self.folder / "same").exists())
        self.cli("--input", "-", "--json", "bad.json", data=b"\xef\xbb\xbf"+SAFE, expected=2)
        self.assertFalse((self.folder / "bad.json").exists())


if __name__ == "__main__":
    unittest.main()
