"""Check displayed timing identity and single-nanosecond changes in exported evidence."""
from copy import deepcopy
from decimal import Decimal
import json
from pathlib import Path
import unittest

from tools.qnx_timing_audit import check_trace

EVIDENCE = Path(__file__).resolve().parents[1] / "evidence"


class TimingAudit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.study = json.loads((EVIDENCE / "qnx-circulation-live.json").read_bytes())
        cls.original = json.loads((EVIDENCE / "qnx-timing.trace.json").read_bytes(), parse_float=Decimal)

    def setUp(self):
        self.trace = deepcopy(self.original)
        self.first = next(e for e in self.trace["traceEvents"] if e["ph"] == "X")

    def test_reordering_json_events_preserves_the_same_measurement(self):
        self.trace["traceEvents"].reverse()
        check_trace(self.study, self.trace)

    def test_one_nanosecond_is_detectable(self):
        self.first["dur"] += Decimal("0.001")
        with self.assertRaisesRegex(ValueError, "duration differs"):
            check_trace(self.study, self.trace)

    def test_foreign_elf_with_identical_timing_fails(self):
        self.first["args"]["guest_elf_sha256"] = "f" * 64
        with self.assertRaisesRegex(ValueError, "identity"):
            check_trace(self.study, self.trace)

    def test_duplicated_slice_cannot_replace_missing_stage(self):
        slices = [i for i, e in enumerate(self.trace["traceEvents"]) if e["ph"] == "X"]
        self.trace["traceEvents"][slices[-1]] = self.first
        with self.assertRaisesRegex(ValueError, "duplicate"):
            check_trace(self.study, self.trace)

    def test_live_trace_cannot_claim_per_call_origins(self):
        self.trace["otherData"]["scope"] = "per-call-relative"
        with self.assertRaisesRegex(ValueError, "different origins"):
            check_trace(self.study, self.trace)
