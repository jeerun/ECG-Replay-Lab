"""Replay a pinned CI assertion from the bundled QNX recordings and canonical JUnit."""
from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import BytesIO, StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import warnings
from zipfile import ZipFile, ZIP_DEFLATED

import paired_ci_bundle as bundles
import window_target as window


def files_from(data):
    with ZipFile(BytesIO(data)) as z:
        return {name: z.read(name) for name in z.namelist()}


def pack(members):
    data = BytesIO()
    with ZipFile(data, "w", compression=ZIP_DEFLATED) as z:
        for name, payload in members:
            z.writestr(name, payload)
    return data.getvalue()


def with_manifest(files, check, update_hashes=True):
    manifest = json.loads(files["manifest.json"])
    manifest["check"] = check
    if update_hashes:
        manifest["sha256"] = {k: sha256(files[k]).hexdigest() for k in manifest["sha256"]}
    return pack({**files, "manifest.json": json.dumps(manifest)}.items())


class CiBundleTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.saved = window.verify_document(json.loads(window.CHANGE_ARCHIVE.read_bytes()))
        cls.raw = bundles.make_bundle(cls.saved)
        cls.files = files_from(cls.raw)
        cls.control = (window.ROOT / "evidence/budget-2480.replay.zip").read_bytes()

    def test_pinned_case_and_junit_match_the_four_original_workers(self):
        info = bundles.inspect_bundle(self.raw)
        self.assertEqual(info.pop("case"), self.saved)
        self.assertEqual(info, {"check":"no_worse@5840ms", "readout_ms":5840, "gate":"no_worse",
                                "passed":False, "tests":82, "failures":24})
        self.assertEqual(bundles.make_bundle(self.saved, info["check"]), self.raw)
        self.assertEqual(self.files["report.junit.xml"], (window.ROOT / "evidence/paired-ci.junit.xml").read_bytes())
        selected = bundles.inspect_bundle(bundles.make_bundle(self.saved, "budget@5840ms"))
        self.assertIs(selected["passed"], True)
        self.assertEqual(selected["gate"], "budget")
        self.assertEqual(selected["failures"], 24)
        for invalid in ("budget@5499ms", "budget@6320ms", "no_worse@5841ms", "budget@05840ms", "other@5840ms", 5840):
            with self.subTest(check=invalid), self.assertRaisesRegex(ValueError, "named CI check"):
                bundles.make_bundle(self.saved, invalid)

    def test_all_pass_control_reconstructs_from_separate_native_captures(self):
        robust = json.loads(window.ROBUST_ARCHIVE.read_bytes())
        saved = window.verify_document({"schema":window.CHANGE, "side":"left", "view":robust["view"],
                                        "previous":json.loads(window.ARCHIVE.read_bytes()), "next":robust["proof"]})
        actual = files_from(bundles.make_bundle(saved))
        self.assertEqual(actual, files_from(self.control))
        info = bundles.inspect_bundle(self.control)
        self.assertEqual((info["check"], info["passed"], info["tests"], info["failures"]),
                         ("budget@2480ms", True, 22, 0))

    def test_rechecks_report_and_transcript_even_after_rehash(self):
        foreign = files_from(self.control)["report.junit.xml"]
        swapped = {**self.files, "report.junit.xml":foreign}
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            bundles.inspect_bundle(with_manifest(swapped, "no_worse@5840ms", update_hashes=False))
        with self.assertRaisesRegex(ValueError, "JUnit does not match"):
            bundles.inspect_bundle(with_manifest(swapped, "no_worse@5840ms"))
        copied = json.loads(self.files["case.json"])
        copied["next"]["cases"][0]["samples"][292]["brain_u"] = 0
        with self.assertRaisesRegex(ValueError, "transcript"):
            bundles.inspect_bundle(with_manifest({**self.files, "case.json":json.dumps(copied).encode()}, "budget@5840ms"))
        with self.assertRaisesRegex(ValueError, "named CI check"):
            bundles.inspect_bundle(with_manifest(self.files, "budget@22000ms"))

    def test_archive_bounds_paths_and_corrupt_input(self):
        names = list(self.files.items())
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            cases = [pack(names[:-1]), pack(names + [names[0]]), pack(names + [("../extra", b"")]),
                     pack([*names[:-1], ("manifest.json", b" " * 4097)]),
                     pack({**self.files, "case.json": b" " * (bundles.LIMITS["case.json"] + 1)}.items()),
                     pack({**self.files, "report.junit.xml": b" " * (bundles.LIMITS["report.junit.xml"] + 1)}.items()),
                     self.raw[:-32], b"not a zip", bytes(bundles.MAX_BUNDLE_BYTES + 1)]
        for i, case in enumerate(cases):
            with self.subTest(i=i), self.assertRaises(ValueError):
                bundles.inspect_bundle(case)

    def test_cli_repack_keeps_pinned_check_and_protects_files(self):
        with TemporaryDirectory() as tmp, redirect_stdout(StringIO()) as output, redirect_stderr(StringIO()):
            archive = Path(tmp) / "selected.zip"
            copy = Path(tmp) / "repacked.zip"
            xml = Path(tmp) / "comparison.xml"
            archive.write_bytes(bundles.make_bundle(self.saved, "no_worse@5820ms"))
            args = ["--verify", str(archive)]
            self.assertEqual(window.main([*args, "--ci-bundle", str(copy), "--comparison-junit", str(xml)]), 0)
            self.assertEqual(archive.read_bytes(), copy.read_bytes())
            self.assertEqual(xml.read_bytes(), self.files["report.junit.xml"])
            self.assertIn("no_worse@5820ms PASS", output.getvalue())
            self.assertEqual(window.main([*args, "--require-no-worse-in-band"]), 1)
            preserved = archive.read_bytes()
            for extra in (["--ci-bundle", str(archive)], ["--ci-bundle", str(copy), "--comparison-csv", str(copy)],
                          ["--ci-check", "budget@5840ms"], ["--ci-bundle", str(copy), "--ci-check", "wrong"]):
                with self.subTest(args=extra), self.assertRaises(SystemExit) as error:
                    window.main([*args, *extra])
                self.assertEqual(error.exception.code, 2)
                self.assertEqual(archive.read_bytes(), preserved)
                self.assertEqual(copy.read_bytes(), preserved)
            archive.write_bytes(self.raw[:-40])
            with self.assertRaises(SystemExit) as corrupt:
                window.main([*args, "--ci-bundle", str(copy)])
            self.assertEqual(corrupt.exception.code, 2)
            self.assertEqual(copy.read_bytes(), preserved)
