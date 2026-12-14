"""Independent fixed-point raster checks. No QNX installation or NumPy required."""
import gzip
import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from tools import capture_projection as cp


def block(shift=32, width=64):
    # Two parallel squares 10 model mm apart. Each ray on the diagonal
    # must count just one triangle per side. Translation is one pixel.
    vertices = [(x, y, z, shift, 0, 0) for z in (2048, 2208)
                for x, y in ((0, 0), (width, 0), (width, 64), (0, 64))]
    faces = [(0, 1, 2), (0, 2, 3), (4, 6, 5), (4, 7, 6)]
    return (struct.pack("<4s6I", b"CRD1", 1, 8, 4, 2, 0, 10) +
            b"".join(struct.pack("<6h", *v) for v in vertices) +
            b"".join(struct.pack("<3I", *f) for f in faces))


class ProjectionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.exe = Path(cls.tmp.name) / ("project.exe" if os.name == "nt" else "project")
        flags = ["-static"] if os.name == "nt" else []
        subprocess.run([cp.host_compiler(), "-std=c11", "-Wall", "-Wextra", "-Werror",
                        "-O2", *flags, cp.SOURCE, "-o", cls.exe], check=True, cwd=cp.ROOT, timeout=60)

    def project(self, mesh):
        return subprocess.run([self.exe], input=mesh, capture_output=True, timeout=15)

    def test_shared_diagonal_and_motion(self):
        result = self.project(block())
        self.assertEqual(result.returncode, 0)
        target = bytearray(2*cp.SIZE)
        for i in (0, 512, cp.SIZE+1, cp.SIZE+513):
            target[i:i+2] = b"\xff\xff"
        self.assertTrue(result.stdout == bytes(target))

    def test_partial_coverage_and_clipping(self):
        raw = self.project(block(-32, 48)).stdout
        self.assertEqual(raw[:3], bytes([255, 128, 0]))
        self.assertEqual(raw[cp.SIZE:cp.SIZE+2], bytes([128, 0]))
        self.assertEqual(sum(raw), (255+128+128)*2)

    def test_reject_invalid_input(self):
        original = block()
        for raw in (b"", b"BROK"+original[4:], original[:-1], original+b"x",
                    original[:-4]+struct.pack("<I", 8)):
            self.assertNotEqual(self.project(raw).returncode, 0)
        for offset, value, kind in ((4, 11, "I"), (8, 0, "I"), (12, 2**32-1, "I"),
                                    (16, 14, "I"), (20, 4, "I"), (24, 0, "I"),
                                    (32, 0, "h"), (38, 1024, "h")):
            mutated = bytearray(original)
            struct.pack_into("<"+kind, mutated, offset, value)
            self.assertEqual(self.project(mutated).returncode, 1 if offset == 4 else 2)

    def test_pinned_projection(self):
        m = json.loads((cp.ROOT / "evidence/qnx-projection.json").read_bytes())
        self.assertEqual(m["system"], cp.SYSTEM)
        self.assertEqual(m["mesh_sha256"], cp.MESH_SHA)
        self.assertEqual(m["source_sha256"], cp.digest((cp.ROOT / cp.SOURCE).read_bytes().replace(b"\r\n", b"\n")))
        packed = (cp.ROOT / "web/projection.bin").read_bytes()
        self.assertEqual(cp.digest(packed), m["pack_sha256"])
        self.assertEqual(len(gzip.decompress(packed)), 70*cp.SIZE)
        self.assertEqual([row["name"] for row in m["layers"]], list(cp.GROUPS))
        self.assertEqual([row["phases"] for row in m["layers"]], list(cp.STEPS))
        self.assertEqual(sum(row["elapsed_ns"] for row in m["layers"]), 1527016641)
        self.assertEqual(sum(row["repeat_ns"] for row in m["layers"]), 1452495890)

    def test_guest_validates_each_layer_and_both_binaries(self):
        # A tiny stand-in for the trusted mesh. Only the expected geometry
        # digest and dimensions are overridden, never a binary or SSH command.
        mesh = struct.pack("<4sI5I", b"CRD1", 1, 1, 1, 2, 0, 10)+bytes(24)
        payload = bytes([0, 255, 77, 0, 255, 0, 77, 1])
        header = (f"SYSTEM {cp.SYSTEM}\nELF {cp.digest(b'elf')}\nMESH {cp.digest(mesh)}\n"
                  f"LAYER 0 1 1 2 2000\nPLANES {cp.digest(payload)}\n").encode()
        good = header + payload
        with patch.multiple(cp, MESH_SHA=cp.digest(mesh), GROUPS=("lung",), STEPS=(2,), SIZE=4):
            layers, raw = cp.validate(good, b"elf", mesh, payload)
            self.assertEqual(layers[0]["elapsed_ns"], 2000)
            self.assertEqual(gzip.decompress(cp.pack(raw)), bytes([0, 255, 77, 0, 255, 1, 0, 1]))
            for bad in (good[1:], good[:-1], good+b"\n", good.replace(b"ELF", b"BAD"),
                        good.replace(b"MESH", b"NONE"), good.replace(b"2000\n", b"0\n"),
                        good.replace(b"LAYER 0 1", b"LAYER 0 9"), good.replace(b"PLANES", b"BROKEN")):
                with self.assertRaises(ValueError):
                    cp.validate(bad, b"elf", mesh, payload)


if __name__ == "__main__":
    unittest.main()
