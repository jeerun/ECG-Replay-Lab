"""The native worker reconstructs caliper intersections from triangles alone."""
from pathlib import Path
import json
import os
import struct
import subprocess
import unittest

from caliper_target import decode, request_input

ROOT = Path(__file__).resolve().parents[1]


class NativeCaliperTest(unittest.TestCase):
    def test_standalone_triangle_intersections(self):
        exe = ROOT / "build" / ("ecg-caliper-host.exe" if os.name=="nt" else "ecg-caliper-host")
        if not exe.exists():
            self.skipTest("Build the native comparator with native/build.py caliper-host.")
        faces = bytearray()
        vertices = [(0,0),(1,0),(1,1),(0,1)]
        for i,(x,y) in enumerate(vertices):
            u,v = vertices[(i+1)%4]
            bottom=(x,y,-1);top=(x,y,1);other=(u,v,-1);upper=(u,v,1)
            for tri in ((bottom,other,upper),(bottom,upper,top)):
                faces.extend(struct.pack("<9i",*(int(n*1e6) for p in tri for n in p)))
        # At y=.25 the line avoids the square's diagonal facet joins.
        for a,b,length,count in [(-1,2,1,2),(0,1,1,2),(.25,.75,.5,0),(-1,-.5,0,0),(2,-1,1,2)]:
            wire=bytearray(struct.pack("<8s4d",b"CALINE1",a,.25,b,.25))
            cases=[]
            for k,beat in enumerate((0,365)):
                wire.extend(struct.pack("<II",k+1,8));wire.extend(faces)
                cases.append(({"id":k+1,"time_ms":beat,"input_sha256":"fixture","mm_per_world_unit":1},8))
            result=decode(subprocess.check_output([str(exe)],input=wire),cases,"host")
            for p in result["phases"]:
                self.assertEqual(p["status"],"ok")
                self.assertEqual(p["crossings"],count)
                self.assertAlmostEqual(p["covered_mm"],length)

    def test_invalid_requests_and_pair_identity(self):
        archive=json.loads((ROOT/"evidence/qnx-slice-stack.json").read_bytes())
        request={"surface":"heart left ventricle","points":[[0,0],[.2,0]],"depth":0}
        _, cases=request_input(request)
        self.assertEqual([p["input_sha256"] for p,n in cases],
                         [c["input_sha256"] for c in archive["cases"] if c["depth"]==0])
        for override in [{"points":[[0,0],[0,0]]},{"depth":123},{"surface":None},
                         {"points":[[float("nan"),0],[1,2]]},{"points":[[900,0],[1,1]]}]:
            with self.assertRaises(ValueError):
                request_input({**request,**override})
