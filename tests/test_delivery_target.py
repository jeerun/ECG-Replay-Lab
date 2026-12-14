"""Local packet timing controls. Exercise metadata validation and a fresh C build."""
from pathlib import Path
import os
import subprocess
import tempfile
import unittest

from delivery_target import DeliveryTarget, check_input, MAX_BYTES
from native.build import host_compiler

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "examples/packet-timing"


class DeliveryTargetTests(unittest.TestCase):
    def test_data_format_must_be_valid_before_calling_a_configured_target(self):
        self.assertEqual(check_input(b"", "transport"), 8)
        self.assertEqual(check_input((EXAMPLES / "safe.csv").read_bytes(), "display"), 4)
        self.assertEqual(check_input((EXAMPLES / "browser.csv").read_bytes(), "transport"), 20)
        target = DeliveryTarget(("example",))
        for data in (b"DEMO 0 transport\n", b"DEMO 60000001 transport\n", b"RUN 1 transport\n", b"DEMO 1 display\n",
                     b"DEMO 1 transport\n123", b"RUN 0 transport\n0", b"RUN 001 transport\n1",
                     b"RUN 1 display\nsequence,sent_us,received_us\n1,0,1\n", b"X" * (MAX_BYTES+1)):
            with self.subTest(length=len(data)), self.assertRaises(ValueError):
                target.execute(data)
        header = b"RUN 100000 transport\nsequence,sent_us,received_us\n"
        for data in (b"\n", b"-1,0,1", b"1,0,2\n2,0,1", b"1,1,0", b"4294967296,0,2",
                     b"1,3,9007199254740992", b"1,2,3,4", b"1,2,3\n"*20001):
            with self.assertRaises(ValueError):
                target.execute(header+data)

    def test_local_page_and_runner_require_an_available_program(self):
        with tempfile.TemporaryDirectory() as tmp:
            a = DeliveryTarget(directory=Path(tmp))
            html = b"<head></head>"
            self.assertEqual(a.page(html), html)
            with self.assertRaises(RuntimeError):
                a.execute(b"DEMO 100000 transport\n")
            a.busy.acquire()
            with self.assertRaisesRegex(RuntimeError, "already running"):
                a.execute(b"DEMO 100000 transport\n")
            a.busy.release()
            self.assertNotEqual(a.token, DeliveryTarget().token)

    def test_local_native_control_executes_only_the_prebuilt_test(self):
        try:
            cc = host_compiler()
        except SystemExit:
            self.skipTest("C11 compiler required")
        with tempfile.TemporaryDirectory() as tmp:
            runner = DeliveryTarget(directory=Path(tmp))
            self.assertEqual(runner.program.name, "ecg-delivery-host" + (".exe" if os.name == "nt" else ""))
            subprocess.run([cc, "-std=c11", "-O2", ROOT / "native/delivery.c", "-o", runner.program], check=True, timeout=45)
            content = runner.page(b"<head></head>")
            self.assertIn(b'name="delivery-runner" content="host"', content)
            self.assertIn(runner.token.encode(), content)
            for source, suffix in [("safe", b"END 4 1 0 0\n"), ("bug", b"END 4 1 1 1\n")]:
                result = runner.execute(b"RUN 100000 display\n" + (EXAMPLES / (source + ".csv")).read_bytes())
                self.assertTrue(result.startswith(b"DELIVERY 1 HOST"))
                self.assertTrue(result.endswith(suffix))
