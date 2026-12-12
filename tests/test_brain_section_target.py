import json
import unittest

from brain_section_target import BrainSectionTarget, reference_contour, setting
from tools import brain_section_audit as proof


class BrainSectionTests(unittest.TestCase):
    def test_only_calibrated_plane_requests(self):
        for request in ({}, {"axis":"oblique","offset_mm":0}, {"axis":[],"offset_mm":0},
                        {"axis":"axial","offset_mm":True}, {"axis":"axial","offset_mm":3.5},
                        {"axis":"coronal","offset_mm":31}, {"axis":"sagittal","offset_mm":-31},
                        {"axis":"axial","offset_mm":0,"mesh":"other"}):
            with self.subTest(request=request), self.assertRaises(ValueError):
                BrainSectionTarget(None).execute(request)
        self.assertEqual(setting({"axis":"coronal","offset_mm":-30}),("coronal",-30))
        with self.assertRaises(RuntimeError):
            BrainSectionTarget(None).execute({"axis":"axial","offset_mm":30})

    def test_exact_coplanar_boundary_and_vertex_conventions(self):
        vertices=[(0,0,0),(10,0,0),(10,10,0),(0,10,0)]
        self.assertEqual(reference_contour(vertices,[(0,1,2),(0,2,3)]), (4,40,(0,0,10,10)))
        self.assertEqual(reference_contour([(0,0,0),(1,1,1),(2,2,2)],[(0,1,2)]),(0,0,None))
        # The triangle has one whole edge on the plane. Its reversed neighbor shares that edge.
        self.assertEqual(reference_contour([(0,0,0),(2,0,0),(0,3,-1),(4,3,1)],[(0,1,2),(1,0,3)]),
                         (1,2,(0,0,2,0)))

    def test_recorded_counts_and_relabel_detection(self):
        archive=proof.reconstruct(proof.TRANSCRIPT.read_bytes())
        self.assertEqual(archive,json.loads(proof.REPORT.read_bytes()))
        for run in archive["cases"]:
            self.assertEqual(run["ipc_messages"],len(run["parts"]))
            self.assertEqual(run["segments"],sum(p["segments"] for p in run["parts"]))
            self.assertTrue(run["segments"]>0)
        run=dict(archive["cases"][0],mode="live")
        with self.assertRaisesRegex(ValueError,"relabeled"):
            proof.audit_live(run,archive)
