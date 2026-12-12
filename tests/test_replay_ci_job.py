"""Exercise the paired replay job contract and its all-or-nothing publication."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stderr, redirect_stdout
from io import BytesIO, StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from unittest.mock import patch
from zipfile import ZipFile

import paired_ci_bundle
import replay_ci_job as job
import window_target as window


EVIDENCE = window.ROOT / "evidence"
PASS = EVIDENCE / "budget-2480.replay.zip"
FAIL = EVIDENCE / "qnx-tolerance-change.json"
CANDIDATE = EVIDENCE / "qnx-repeat-candidate.json"
BASE_FILES = {"junit.xml", "selected.replay.zip", "review.html", "summary.md"}


def run(case, dest, *args):
    with redirect_stdout(StringIO()), redirect_stderr(StringIO()):
        return job.main([str(case), "--out-dir", str(dest), *map(str, args)])


def handoff(files):
    with ZipFile(BytesIO(files["selected.replay.zip"])) as bundle:
        return json.loads(bundle.read("manifest.json"))["check"], bundle.read("report.junit.xml")


class ReplayCIJobTests(TestCase):
    def test_repin_input_and_publish_policy_failure_with_independent_repeat(self):
        # Pick a passing assertion in a failing job. CI must open the first failure.
        saved = window.load_capture(FAIL)[0]
        with TemporaryDirectory() as root:
            root = Path(root)
            repinned = root / "custom.zip"
            repinned.write_bytes(paired_ci_bundle.make_bundle(saved, "budget@5840ms"))
            out = root / "job"
            self.assertEqual(run(repinned, out, "--compare-capture", CANDIDATE), 1)
            files = {p.name: p.read_bytes() for p in out.iterdir()}
            raw = root / "raw"
            self.assertEqual(run(FAIL, raw, "--compare-capture", CANDIDATE), 1)
            self.assertEqual(files, {p.name: p.read_bytes() for p in raw.iterdir()})
        self.assertEqual(files.keys(), BASE_FILES | {"repeat.json"})
        self.assertEqual(handoff(files), ("no_worse@5840ms", files["junit.xml"]))
        self.assertEqual(files["junit.xml"], (EVIDENCE / "paired-ci.junit.xml").read_bytes())
        self.assertEqual(json.loads(files["repeat.json"]), json.loads((EVIDENCE / "qnx-repeat-comparison.json").read_bytes()))
        self.assertEqual(files["selected.replay.zip"], paired_ci_bundle.make_bundle(saved))
        summary = files["summary.md"].decode()
        for text in ("58 of 82", "| Budget | 41 | 0 |", "| No worse | 17 | 24 |",
                     "no_worse@5840ms", "no_worse@6160ms", "0.01523804 U", "32,032 of 32,032", "4 of 4"):
            self.assertIn(text, summary)
        self.assertIn(b"no_worse@5840ms", files["review.html"])

    def test_pass_and_independent_only_failure_from_same_verified_case(self):
        with TemporaryDirectory() as root:
            success = Path(root) / "successful"
            success.mkdir()
            self.assertEqual(run(PASS, success), 0)
            files = {p.name: p.read_bytes() for p in success.iterdir()}
            self.assertEqual(files.keys(), BASE_FILES)
            self.assertEqual(handoff(files), ("budget@2480ms", files["junit.xml"]))
            self.assertIn("22 of 22", files["summary.md"].decode())
            self.assertEqual(job.build_review(window.load_capture(PASS)[0]), (0, files))
            reused = Path(root) / "reused"
            self.assertEqual(run(PASS, reused, "--compare-capture", PASS), 1)
            report = json.loads((reused / "repeat.json").read_bytes())
            self.assertTrue(report["identical"])
            self.assertFalse(report["passed"])
            self.assertEqual((reused / "junit.xml").read_bytes(), files["junit.xml"])
            self.assertIn("FAIL", (reused / "summary.md").read_text(encoding="utf-8").splitlines()[0])

    def test_invalid_mismatched_and_missing_input_do_not_publish(self):
        with TemporaryDirectory() as root:
            root = Path(root)
            broken = root / "broken.json"
            broken.write_text('{"schema": "bad"}')
            corrupt = root / "broken.zip"
            corrupt.write_bytes(b"PK")
            out = root / "result"
            for case, extra in ((FAIL, ("--compare-capture", PASS)), (broken, ()), (corrupt, ()), (root / "missing", ())):
                with self.subTest(case=case):
                    self.assertEqual(run(case, out, *extra), 2)
                    self.assertFalse(out.exists())
            original = broken.read_bytes()
            self.assertEqual(run(PASS, broken), 2)
            self.assertEqual(broken.read_bytes(), original)
            with self.assertRaises(ValueError):
                job.build_review({"schema": window.CHANGE})
            with self.assertRaises(ValueError):
                job.build_review(window.load_capture(PASS)[0], {"schema": "bad"})

    def test_collision_preserves_old_directory_and_staging_error_cleans_up(self):
        with TemporaryDirectory() as root:
            root = Path(root)
            out = root / "job"
            out.mkdir()
            sentinel = out / "existing.txt"
            sentinel.write_bytes(b"previous job")
            self.assertEqual(run(PASS, out), 2)
            self.assertEqual(list(out.iterdir()), [sentinel])
            self.assertEqual(sentinel.read_bytes(), b"previous job")
            fresh = root / "fresh"
            write = Path.write_bytes

            def fail_second_write(path, data):
                if path.name == "summary.md":
                    raise OSError("simulated staging failure")
                return write(path, data)

            with patch.object(Path, "write_bytes", fail_second_write):
                self.assertEqual(run(PASS, fresh), 2)
            self.assertEqual(list(root.iterdir()), [out])
            fresh.mkdir()
            with patch.object(Path, "rename", side_effect=OSError("simulated publication failure")):
                with self.assertRaises(OSError):
                    job._publish(fresh, {"summary.md": b"ready"})
            self.assertEqual(list(fresh.iterdir()), [])

    def test_concurrent_jobs_publish_only_one_complete_directory(self):
        with TemporaryDirectory() as root:
            out = Path(root) / "job"

            def publish(value):
                try:
                    job._publish(out, {"a": value, "b": value})
                    return value
                except (OSError, ValueError):
                    return None

            with ThreadPoolExecutor(max_workers=2) as pool:
                winners = [v for v in pool.map(publish, (b"first", b"second")) if v]
            self.assertEqual(len(winners), 1)
            self.assertEqual({p.name: p.read_bytes() for p in out.iterdir()}, {"a": winners[0], "b": winners[0]})
            self.assertEqual(list(Path(root).iterdir()), [out])


if __name__ == "__main__":
    main()
