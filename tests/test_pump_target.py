from copy import deepcopy
import gzip
import json
import math
import os
from pathlib import Path
import subprocess
import unittest

from pump_target import ARCHIVE, PumpTarget, check_cycle, decode, setting_for

ROOT=Path(__file__).resolve().parents[1]


def reference_cycle(case):
    """A finer 0.125 ms classical RK4 re-integration of one observed steady-state beat."""
    sample=case["samples"][0]
    state=(sample["lv_ml"],1.40*(sample["ao_mmhg"]-.045*sample["aortic_ml_s"]))
    resistance=1.08*case["resistance_pct"]/100
    h=.000125

    def rhs(t,v):
        ms=t*1000
        x=max(0.,ms-135)
        growth=(x/230)**1.9
        envelope=1.60*growth/((1+growth)*(1+(x/390)**18))
        fraction=max(0.,min((ms-700)/100,1.))
        e=.067+(2.35-.067)*envelope*(1-3*fraction**2+2*fraction**3)
        atrial=(357-v[0]-v[1])/14
        if 5<ms<180: atrial+=2.8*math.sin(math.pi*(ms-5)/175)**2
        left=e*(v[0]-10)
        pressure=v[1]/1.4
        mitral=max(0.,(atrial-left)/.018)
        aortic=max(0.,(left-pressure)/(.045+.030))
        return (mitral-aortic,aortic-(pressure-atrial)/resistance)

    def offset(v,k,mult):
        return (v[0]+k[0]*mult,v[1]+k[1]*mult)

    yield state
    for tick in range(6720):
        t=tick*h
        a=rhs(t,state)
        b=rhs(t+h/2,offset(state,a,h/2))
        c=rhs(t+h/2,offset(state,b,h/2))
        d=rhs(t+h,offset(state,c,h))
        state=tuple(n+h*(a[i]+2*b[i]+2*c[i]+d[i])/6 for i,n in enumerate(state))
        if tick%32==31:yield state


class PumpTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive=json.loads(ARCHIVE.read_bytes())
        source=ROOT/"evidence/qnx-pump-transcripts.json.gz"
        cls.raw=json.loads(gzip.decompress(source.read_bytes()))

    def test_independent_fine_step_solver(self):
        for case in self.archive["cases"]:
            values=list(reference_cycle(case))
            self.assertEqual(len(values),len(case["samples"]))
            for (lv, arterial), row in zip(values,case["samples"]):
                self.assertLess(abs(lv-row["lv_ml"]),.003)
                native_artery=1.4*(row["ao_mmhg"]-.045*row["aortic_ml_s"])
                self.assertLess(abs(arterial-native_artery),.003)

    def test_input_and_live_errors(self):
        for value in (69,161,True,"100",99.9,None):
            with self.assertRaises(ValueError):
                setting_for({"resistance_pct":value})
        with self.assertRaisesRegex(RuntimeError,"Connect"):
            PumpTarget(None).execute({"resistance_pct":123})
        target=PumpTarget(("unused",))
        target.busy.acquire()
        with self.assertRaisesRegex(RuntimeError,"busy"):
            target.execute({"resistance_pct":101})

    def test_all_host_resistances_and_event_order(self):
        path=ROOT/"build"/("ecg-pump-host.exe" if os.name=="nt" else "ecg-pump-host")
        if not path.is_file():
            self.skipTest("Build the standalone solver with native/build.py pump-host")
        prior=float("inf")
        for pct in range(70,161):
            report=decode(subprocess.check_output([str(path),str(pct)]),pct,"host","local",None)
            self.assertLess(report["summary"]["stroke_ml"],prior)
            prior=report["summary"]["stroke_ml"]

    def test_native_command_boundaries(self):
        path=ROOT/"build"/("ecg-pump-host.exe" if os.name=="nt" else "ecg-pump-host")
        if not path.is_file():
            self.skipTest("Build the standalone solver with native/build.py pump-host")
        for args in ([],["69"],["161"],["100abc"],["100","110"],[""]):
            result=subprocess.run([str(path),*args],capture_output=True)
            self.assertEqual(result.returncode,2,args)
            self.assertEqual(result.stdout,b"")

    def test_reject_wrong_identity_or_reversed_clocks(self):
        run=self.raw["runs"][0]
        rows=run["qnx"].splitlines()
        hdr=rows[0].split()
        for index,value in ((3,hdr[2]),(6,"0"),(8,"100")):
            broken=hdr.copy();broken[index]=value
            raw="\n".join([" ".join(broken),*rows[1:]])+"\n"
            with self.assertRaises(ValueError):
                decode(raw.encode(),75,"qnx","live",self.archive["guest_elf_sha256"])

    def test_reject_inconsistent_displayed_beat(self):
        case=deepcopy(self.archive["cases"][1])
        row=max(case["samples"],key=lambda r:r["aortic_ml_s"])
        row["aortic_ml_s"]+=2
        with self.assertRaisesRegex(ValueError,"gradient"):
            check_cycle(case["samples"],case["events"],case["summary"])
