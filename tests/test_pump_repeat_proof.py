from copy import deepcopy
import json
import os
from pathlib import Path
import unittest

from tools.pump_audit import ARCHIVE, compare_repeat_host, verify_pair

ROOT=Path(__file__).resolve().parents[1]


class RepeatProofTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive=json.loads(ARCHIVE.read_bytes())
        cls.proof=json.loads((ROOT/"evidence/qnx-pump-repeat.json").read_bytes())
        cls.guest=cls.archive["guest_elf_sha256"]

    def test_browser_export_restores_native_bytes(self):
        first,second=verify_pair(self.proof,self.guest)
        self.assertEqual(first["samples"],second["samples"])
        self.assertEqual(first["events"],second["events"])
        self.assertEqual(first["summary"],second["summary"])
        self.assertEqual(first["receipt"]["waveform_sha256"],"24e3de942958efb3b263a63842e7c09fe55ee8d1d50232ae3fbf5ccd5dbd0b38")

    def test_reject_modified_receipt_or_waveform(self):
        mutations=[
            (["receipt","roundtrip_ns"],0),
            (["receipt","done_ns"],"0"),
            (["receipt","waveform_sha256"],"f"*64),
            (["receipt","guest_elf_sha256"],"f"*64),
            (["receipt","ipc_messages"],True),
            (["receipt","worker_pid"],self.proof["first"]["receipt"]["caller_pid"]),
            (["samples",0,"mitral_open"],1),
            (["samples",0,"time_ms"],2),
            (["samples",0,"lv_ml"],131.111),
            (["events",1,"time_ms"],123.25),
            (["summary","cardiac_output_l_min"],1.5),
            (["mode"],"recorded")
        ]
        for keys,value in mutations:
            with self.subTest(keys=keys):
                export=deepcopy(self.proof)
                target=export["first"]
                for key in keys[:-1]:
                    target=target[key]
                target[keys[-1]]=value
                with self.assertRaises(ValueError):
                    verify_pair(export,self.guest)

    def test_reject_same_process_pair_and_nonsequential_calls(self):
        export=deepcopy(self.proof)
        a,b=export["first"]["receipt"],export["second"]["receipt"]
        for field in ("caller_pid","worker_pid"):
            b[field]=a[field]
        with self.assertRaisesRegex(ValueError,"process pair"):
            verify_pair(export,self.guest)
        export=deepcopy(self.proof)
        export["first"],export["second"]=export["second"],export["first"]
        with self.assertRaisesRegex(ValueError,"second request"):
            verify_pair(export,self.guest)

    def test_host_detects_two_consistent_receipts_for_wrong_setting(self):
        host=ROOT/"build"/("ecg-pump-host.exe" if os.name=="nt" else "ecg-pump-host")
        if not host.is_file():
            self.skipTest("Build the standalone solver with native/build.py pump-host")
        export=deepcopy(self.proof)
        archived=self.archive["cases"][0]
        for name in ("first","second"):
            case=export[name]
            for key in ("samples","events","summary"):
                case[key]=archived[key]
            case["receipt"]["waveform_sha256"]=archived["receipt"]["waveform_sha256"]
        first,_=verify_pair(export,self.guest)
        with self.assertRaisesRegex(ValueError,"fresh host solve"):
            compare_repeat_host(first,host)
