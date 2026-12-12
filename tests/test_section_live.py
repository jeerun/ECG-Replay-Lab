"""Exercise live section validation and IPC replies without an SSH connection."""
import hashlib
import http.client
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import struct
import subprocess
import tempfile
from threading import Thread
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import app
import section_live as live
from section_proof import parse_transcript


CASE = 41
DIGEST = "9b" * 32
REMOTE = "/tmp/ecg-section-" + DIGEST[:16]
SSH = ["ssh", "-T", "test-guest"]
INDEX = struct.pack("<III", 0, 1, 2)
SHAPES = [("sample surface", 3, 1, INDEX), ("out of plane", 3, 1, INDEX)]
CLOCK = 2**53 + 345
FIELDS = [
    [CASE, 0, 3, 1, 1, 500000, -300000, 0, 0, 400000, CLOCK, CLOCK+3, CLOCK+11, CLOCK+14],
    [CASE, 1, 3, 1, 0, 0, 0, 0, 0, 0, CLOCK+17, CLOCK+20, CLOCK+25, CLOCK+27],
]


def frame():
    data = bytearray(b"ECGSLC1\0" + struct.pack("<I", len(SHAPES)))
    for ident in range(len(SHAPES)):
        data += struct.pack("<IIII", CASE, ident, 3, 1)
        vertices = [(-600000, 0, -9), (0, 800000, -9), (0, 0, 9)] if not ident else [
            (0, 0, 5), (1, 0, 5), (0, 1, 5)]
        data += b"".join(struct.pack("<iii", *v) for v in vertices) + INDEX
    return bytes(data)


def transcript(rows=FIELDS, header="B qnx 12 19", footer="E 2"):
    lines = [header, *("P " + " ".join(map(str, row)) for row in rows), footer]
    return ("\n".join(lines)+"\n").encode("ascii")


class SectionLiveTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "evidence").mkdir()
        self.receipt = self.root / "evidence/qnx-heart-sections.json"
        self.receipt.write_text(json.dumps({"guest_elf_sha256": DIGEST, "guest_executable": REMOTE}))
        for setting in [patch.object(live, "ROOT", self.root), patch.object(live, "topology", return_value=SHAPES)]:
            setting.start()
            self.addCleanup(setting.stop)
        self.body = frame()
        self.worker = live.SectionWorker(SSH)

    def guest(self, output=None, fingerprint=DIGEST):
        checksum = subprocess.CompletedProcess([], 0, stdout=f"SHA2-256({REMOTE})= {fingerprint}\n".encode())
        result = subprocess.CompletedProcess([], 0, stdout=output if output is not None else transcript())
        return patch("section_live.subprocess.run", side_effect=[checksum, result])

    def test_input_shape_indices_limits_and_exact_end(self):
        self.assertEqual(live.validate_frame(self.body), CASE)
        second = 12 + 16 + 36 + len(INDEX)
        bad = {"truncated header": self.body[:8], "wrong magic": b"X" + self.body[1:],
               "missing part": self.body[:second], "truncated indices": self.body[:-1],
               "trailing data": self.body + b"\0"}
        for label, offset, fmt, value in [
                ("wrong part count", 8, "I", 0xffffffff), ("wrong id", 16, "I", 1),
                ("wrong vertex count", 20, "I", 4), ("wrong face count", 24, "I", 3),
                ("mixed case", second, "I", CASE+1), ("changed face winding", 12+16+36+4, "I", 2),
                ("too positive", 28, "i", 16000001), ("too negative", 32, "i", -16000001)]:
            changed = bytearray(self.body)
            struct.pack_into("<"+fmt, changed, offset, value)
            bad[label] = bytes(changed)
        with patch("section_live.subprocess.run") as guest:
            for label, body in bad.items():
                with self.subTest(label=label), self.assertRaises(ValueError):
                    self.worker.execute(body)
            guest.assert_not_called()

    def test_receipt_binds_exact_bytes_and_preserves_nanosecond_clocks(self):
        with self.guest() as run:
            result = self.worker.execute(self.body)
        self.assertEqual(run.call_args_list[0].args[0], SSH+["openssl", "dgst", "-sha256", REMOTE])
        self.assertEqual(run.call_args_list[1].args[0], SSH+[REMOTE])
        self.assertEqual(run.call_args_list[1].kwargs["input"], self.body)
        self.assertEqual(result["mode"], "live")
        self.assertEqual(result["input_sha256"], hashlib.sha256(self.body).hexdigest())
        self.assertEqual(result["guest_elf_sha256"], DIGEST)
        self.assertEqual((result["vertices"], result["triangles"], result["segments"]), (6, 2, 1))
        self.assertEqual((result["caller_pid"], result["worker_pid"]), (12, 19))
        self.assertEqual((result["worker_compute_ns"], result["roundtrip_ns"]), ("13", "24"))
        a,b = result["parts"]
        self.assertEqual((a["name"], a["perimeter"], a["bounds"]),
                         (SHAPES[0][0], .5, [-.3, 0, 0, .4]))
        self.assertIsNone(b["bounds"])
        self.assertEqual(b["return_ns"], str(CLOCK+27))
        with self.guest(fingerprint="de"*32) as wrong, self.assertRaises(RuntimeError):
            self.worker.execute(self.body)
        self.assertEqual(wrong.call_count, 1)

    def test_parser_rejects_impossible_clocks_and_inconsistent_counts(self):
        changes = [(0, 12, CLOCK+2), (1, 10, CLOCK+13), (1, 5, 8), (0, 6, 100), (1, 1, 0)]
        for row, col, value in changes:
            rows = [f.copy() for f in FIELDS]
            rows[row][col] = value
            with self.subTest(row=row, col=col), self.assertRaises(ValueError):
                parse_transcript(transcript(rows))
        for broken in [transcript(footer="E 1"), transcript(header="B qnx 12 12"),
                       transcript(header="B qnx -1 19"), transcript()[:-8]]:
            with self.subTest(data=broken), self.assertRaises(ValueError):
                parse_transcript(broken)

    def test_reply_identity_busy_and_failed_ssh_recover(self):
        wrong = [r.copy() for r in FIELDS]
        wrong[1][0] += 3
        for reply in [transcript(wrong), transcript(header="B host 12 12")]:
            with self.guest(output=reply), self.assertRaises(RuntimeError):
                self.worker.execute(self.body)
        with self.guest(output=transcript(header="B qnx 12 12")), self.assertRaises(RuntimeError):
            self.worker.execute(self.body)
        self.worker.busy.acquire()
        try:
            with patch("section_live.subprocess.run") as call, self.assertRaises(RuntimeError):
                self.worker.execute(self.body)
            call.assert_not_called()
        finally:
            self.worker.busy.release()
        with patch("section_live.subprocess.run", side_effect=subprocess.TimeoutExpired("ssh",35)):
            with self.assertRaisesRegex(RuntimeError,"timed out"):
                self.worker.execute(self.body)
        with self.guest():
            self.assertEqual(self.worker.execute(self.body)["segments"], 1)

    def test_status_and_post_validation_at_http_entrypoint(self):
        bench = SimpleNamespace(bridge=SimpleNamespace(section_ssh=None, guest_path="/tmp/ecg-qnx"), backend="Host simulation")
        # Obtain the production handler (including its captured worker) without
        # starting the desktop lifetime controller or an acquisition subprocess.
        with patch.object(app, "ThreadingHTTPServer") as factory, patch("builtins.print"):
            app.serve(bench, 0, library_dir=self.root / "runs")
        handler = factory.call_args.args[1]
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            thread = Thread(target=server.serve_forever, kwargs={"poll_interval":.01})
            thread.start()
            def request(method, path, data=None, headers=None):
                conn = http.client.HTTPConnection(*server.server_address, timeout=3)
                try:
                    conn.request(method, path, body=data, headers=headers or {})
                    reply = conn.getresponse()
                    return reply.status, json.loads(reply.read())
                finally:
                    conn.close()
            path = "/api/sections/live"
            binary = {"Content-Type":"application/octet-stream"}
            try:
                code, state = request("GET", "/api/sections/status")
                self.assertEqual(code, 200)
                self.assertFalse(state["live_configured"])
                self.assertEqual(request("POST", "/api/freshness/run", b"{}", {"Content-Type":"application/json"})[0], 503)
                self.assertEqual(request("POST", "/api/freshness/run", b'{"unknown":true}', {"Content-Type":"application/json"})[0], 400)
                capture = (app.ROOT / "evidence/qnx-freshness-live.json").read_bytes()
                headers = {"Content-Type":"application/json"}
                self.assertEqual(request("GET", "/api/brain/status"), (200, {"live_configured": False}))
                self.assertEqual(request("POST", "/api/brain/run", b'{"step_pct":145,"compliance_milli":80}', headers)[0], 503)
                self.assertEqual(request("POST", "/api/brain/run", b'{"step_pct":145,"compliance_milli":true}', headers)[0], 400)
                rounds = (app.ROOT / "evidence/qnx-rounds.json").read_bytes()
                code, normalized = request("POST", "/api/rounds/inspect", rounds, headers)
                self.assertEqual(code, 200)
                self.assertEqual(normalized, json.loads(rounds))
                del normalized["freshness"]
                self.assertEqual(request("POST", "/api/rounds/inspect", json.dumps(normalized).encode(), headers)[0], 400)
                self.assertEqual(request("GET", "/api/loadstep/status"), (200, {"live_configured": False}))
                for payload, expected in [({"step_pct": 75}, 503), ({"step_pct": 145}, 503), ({"step_pct": 90}, 400), ({"step_pct": True}, 400)]:
                    self.assertEqual(request("POST", "/api/loadstep/run", json.dumps(payload).encode(), headers)[0], expected)
                for acquisition, expected in [({"angle_deg": 27, "prf_hz": 8000}, 503),
                                              ({"angle_deg": -1, "prf_hz": 8000}, 400),
                                              ({"angle_deg": 60, "prf_hz": 0}, 400)]:
                    self.assertEqual(request("POST", "/api/doppler/run",
                                             json.dumps(acquisition).encode(), headers)[0], expected)
                code, restored = request("POST", "/api/freshness/inspect", capture, headers)
                self.assertEqual(code, 200)
                self.assertEqual(restored, json.loads(capture))
                restored["rows"][53]["received"][4] += 1
                self.assertEqual(request("POST", "/api/freshness/inspect", json.dumps(restored).encode(), headers)[0], 400)
                self.assertEqual(request("POST", path, self.body, binary)[0], 503)
                self.assertEqual(request("POST", path, self.body, {"Content-Type":"application/json"})[0], 400)
                self.assertEqual(request("POST", path, b"", binary)[0], 413)
                self.assertEqual(request("POST", path, b"", {**binary, "Content-Length": str(4*1024*1024+1)})[0], 413)
                self.assertEqual(request("POST", path, self.body, {**binary, "Origin":"http://elsewhere.test"})[0], 403)
            finally:
                server.shutdown()
                thread.join()

