"""Verify the packed native transcript, every pressure window and the live transport boundary."""
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
import io
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from breakpoint_target import BreakpointTarget, CLOCKS, decode, pressure_pair, read_archive, settings, verify_proof
from tools.breakpoint_audit import audit_archive, main


class NativeBreakpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive=read_archive()
        cls.default=cls.archive["cases"][0]
        cls.request={"step_pct":145,"rule":{"direction":"absolute","thresholdMmhg":6,"holdMs":20}}
        cls.elf=cls.archive["guest_elf_sha256"]

    def test_archived_native_scans_match_entire_pressure_grid(self):
        cases=audit_archive(self.archive)
        self.assertEqual([len(c["hits"]) for c in cases],[20,25,9,11,0])
        self.assertEqual(pressure_pair(145)[1],"7cb8547df2e10d1b")
        self.assertEqual(pressure_pair(75)[1],"30b0266b1d830cd9")
        hit=next(w for w in cases[0]["hits"] if w["beat"]==8)
        self.assertEqual(hit,{"beat":8,"startMs":460,"endMs":492,"triggerMs":480,"peakMs":476,
                              "triggerDeltaMmhg":-6.14715104,"peakDeltaMmhg":-6.16142015})
        for c in cases:
            clocks=[int(c["receipt"][k]) for k in CLOCKS]
            self.assertEqual(c["receipt"]["compute_ns"],clocks[2]-clocks[1])
            self.assertEqual(c["receipt"]["roundtrip_ns"],clocks[3]-clocks[0])
            self.assertNotEqual(c["receipt"]["caller_pid"],c["receipt"]["worker_pid"])

    def test_only_bounded_rules_reach_transport(self):
        self.assertEqual(settings(self.request),(145,self.request["rule"]))
        bad_rules=[{"direction":"unknown"},{"direction":["absolute"]},{"thresholdMmhg":True},{"thresholdMmhg":-1},
                   {"thresholdMmhg":float("nan")},{"thresholdMmhg":float("inf")},{"thresholdMmhg":"6; x"},
                   {"thresholdMmhg":301},{"holdMs":False},{"holdMs":4.5},{"holdMs":841},{"extra":1}]
        for change in bad_rules:
            with self.subTest(change=change), self.assertRaises(ValueError):
                BreakpointTarget(None).execute({"step_pct":145,"rule":dict(self.request["rule"],**change)})
        for step in (True,90,"145"):
            with self.subTest(step=step), self.assertRaises(ValueError):
                BreakpointTarget(None).execute(dict(self.request,step_pct=step))
        with self.assertRaises(RuntimeError):
            BreakpointTarget(None).execute(self.request)

    def test_malformed_or_inconsistent_native_output_fails(self):
        stdout=self.default["stdout"]
        header,*rows=stdout.rstrip("\n").split("\n")
        fields=header.split()
        changed=[stdout.replace("BREAKPOINT1 qnx","BREAKPOINT1 host"),
                 stdout.replace(fields[13],"f"*16),stdout.replace(rows[0]+"\n",""),
                 header+"\n"+"\n".join([rows[1],rows[0],*rows[2:]])+"\n",
                 stdout.replace(" -614715104 "," -614715103 "),stdout.rstrip("\n")]
        for index,value in ((3,fields[2]),(4,str(2**64)),(5,"0"),(5,"0001"),(6,fields[4]),
                            (8,"75"),(9,"below"),(10,"6_0e-1"),(11,"19"),(12,"2742"),(14,"21")):
            tokens=fields.copy(); tokens[index]=value
            changed.append(stdout.replace(header," ".join(tokens),1))
        for i,raw in enumerate(changed):
            with self.subTest(i=i),self.assertRaises(ValueError):
                decode(raw.encode("ascii"),self.request,"live",self.elf)

    def test_export_checks_fingerprints_clocks_windows_and_provenance(self):
        for key,value in (("pair_fnv64","bad"),("sample_count",True),("backend","host"),("mode","live"),
                          ("stdout_sha256","0"*64),("waveforms",{"low":"0"*64,"high":"1"*64})):
            with self.subTest(key=key),self.assertRaises(ValueError):
                verify_proof(dict(self.default,**{key:value}),self.archive)
        for key,value in (("roundtrip_ns",0),("receive_ns",self.default["receipt"]["send_ns"]),
                          ("guest_elf_sha256","0"*64)):
            altered=deepcopy(self.default);altered["receipt"][key]=value
            with self.subTest(receipt=key),self.assertRaises(ValueError):
                verify_proof(altered,self.archive)
        altered=deepcopy(self.default);altered["hits"][0]["endMs"]+=4
        with self.assertRaises(ValueError):verify_proof(altered,self.archive)

    def test_single_flight_pin_hash_and_duplicate_live_reply(self):
        target=BreakpointTarget(["fake-transport"])
        # Synthetic clocks exercise verification only. No synthetic record is shipped.
        head,tail=self.default["stdout"].split("\n",1)
        fields=head.split(" ")
        fields[2:8]=["100","101","1000000","1000001","1000050","1000060"]
        raw=(" ".join(fields)+"\n"+tail).encode("ascii")
        def call(argv,**kw):
            self.assertEqual(kw["timeout"],12)
            if "openssl" in argv: return subprocess.CompletedProcess(argv,0,("SHA= "+self.elf).encode())
            self.assertEqual(argv[-2:],[self.archive["guest_executable"],"145:absolute:6:20"])
            return subprocess.CompletedProcess(argv,0,raw)
        with patch("pump_target.subprocess.run",side_effect=call):
            target.busy.acquire()
            try:
                with self.assertRaisesRegex(RuntimeError,"busy"):target.execute(self.request)
            finally:target.busy.release()
            restored=target.execute(self.request)
            self.assertEqual(verify_proof(restored,self.archive),restored)
            with self.assertRaises(RuntimeError):target.execute(self.request)
        with self.assertRaisesRegex(ValueError,"Unknown recorded"):
            verify_proof(dict(restored,mode="recorded"),self.archive)
        with patch("pump_target.subprocess.run",return_value=subprocess.CompletedProcess([],0,b"SHA= deadbeef")):
            with self.assertRaisesRegex(RuntimeError,"fingerprint"):target.execute(self.request)

    def test_cli_checks_native_portion_and_rejects_altered_summary(self):
        with TemporaryDirectory() as directory,redirect_stdout(io.StringIO()) as output,redirect_stderr(io.StringIO()):
            file=Path(directory)/"combined.json";file.write_text(json.dumps({"proof":self.default,"report":{}}))
            self.assertEqual(main([str(file)]),0)
            self.assertIn("VERIFIED native QNX breakpoint receipt",output.getvalue())
            file.write_text(json.dumps({"proof":dict(self.default,sample_count=0)}))
            self.assertEqual(main([str(file)]),2)


if __name__=="__main__":
    unittest.main()
