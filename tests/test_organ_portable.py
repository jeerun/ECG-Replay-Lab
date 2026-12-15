"""Release tests for the portable Organ replay document."""
from base64 import b64decode, b64encode
import gzip
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

from tools import build_organ_offline as pack
from tools.build_pulse_debugger import pulse_vsix
from tools import pack_surfaces


class PortableReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.page = pack.render().decode()
        envelope = re.search(r'<script id="offline-pack" type="application/octet-stream">([^<]+)</script>', cls.page)
        cls.archive = b64decode(envelope[1], validate=True)
        cls.bundle = json.loads(gzip.decompress(cls.archive))

    def test_receiver_download_is_identical_in_the_local_server_and_offline_module(self):
        from app import public_asset
        module = self.bundle["modules"]["delivery-compare.js"]
        for name in ("receiver-ctest.zip", "receiver-zero.zip"):
            key = "downloads/" + name
            data, mime, filename = public_asset("/" + key)
            self.assertEqual(filename, name)
            self.assertEqual(mime, "application/zip")
            self.assertEqual(b64decode(self.bundle["files"][key][1], validate=True), data)
            self.assertIn(hashlib.sha256(data).hexdigest(), module)
            self.assertIn(f'globalThis.ecgAsset("./{key}")', module)

    def test_team_domain_updates_offline_links_and_preserves_the_same_origin_api(self):
        name = "ecg.team.test"
        self.assertEqual(pack.public_host("ECG.Team.test"), name)
        modified = pack.module_graph(name)
        original = self.bundle["modules"]
        self.assertEqual(set(modified), set(original))
        for module, source in original.items():
            self.assertEqual(modified[module], source.replace(pack.SITE, "https://" + name))
            self.assertNotIn(pack.DEFAULT_HOST, modified[module])
        for module in ("simulation-view.js", "simulation-trial.js", "simulation-ui.js", "organ-lab.js"):
            self.assertIn("https://" + name, modified[module], module)
        module = "motion-copilot.js"
        code = (pack.WEB / module).read_text(encoding="utf-8")
        adapted = pack.site_module(code, name)
        allow = json.loads(re.search(r"const remoteOrigins=(\[.*?\]);", adapted)[1])
        self.assertEqual(allow, ["https://" + name, "https://ecg-replay-judges.ember-hosted-preview.workers.dev"])
        self.assertIn('fetch("/api/replay-ai/debug"', adapted)
        self.assertIn('const remote=!offline&&remoteHost()', adapted)
        replies = (pack.WEB / "reply-assistant-ui.js").read_text(encoding="utf-8")
        service = pack.site_module(replies, name)
        self.assertEqual(json.loads(re.search(r"const remoteOrigins=(\[.*?\]);", service)[1]), allow)
        self.assertIn('fetch("/api/replay-ai/debug"', service)
        self.assertIn('!document.documentElement.hasAttribute("data-offline-start")', service)
        self.assertIn('["guard","trial"].includes(state().variant)', service)
        self.assertEqual(pack.site_module(code, pack.DEFAULT_HOST), code)

    def test_domain_setting_rejects_urls_and_non_dns_input(self):
        for host in ("", "user@team.test", "site.test/file", "site.test:123", "http://team.test",
                     "a.test?url=b", "site.test#fragment", "site.test.", ".site.test", "*.site.test", "a..test",
                     "site.test\n", "site.test\"", " team.test", "a-b-.test", "-ecg.test", "b.test/../../",
                     "127.0.0.1", "localhost", "ecg-ทดสอบ.test", "x" * 64 + ".test", "app." * 64 + "test"):
            with self.subTest(host=host), self.assertRaises(ValueError):
                pack.public_host(host)

    def test_dialogs_and_playback_controls_have_unique_ids(self):
        ids = re.findall(r'\bid="([^"]+)"', self.page)
        self.assertEqual(len(ids), len(set(ids)))
        self.assertTrue({"pair-next", "diff-next", "build-diff", "build-pair"}.issubset(ids))

    def test_load_script_and_payload_are_bound_to_their_digests(self):
        loader, = re.findall("<script>(.*?)</script>", self.page, re.S)
        digest = b64encode(hashlib.sha256(loader.encode()).digest()).decode()
        self.assertIn(f"script-src 'sha256-{digest}' blob: 'wasm-unsafe-eval'; connect-src blob:;", self.page)
        self.assertIn(hashlib.sha256(self.archive).hexdigest(), loader)
        self.assertEqual(self.page.count('data-offline-start=""'), 1)
        self.assertEqual(self.page.count('<script id="host-trace" type="application/octet-stream" data-digest=""></script>'), 1)
        self.assertNotIn('src="http', self.page)
        self.assertNotIn('src="/', self.page)
        self.assertNotIn('href="/', self.page)

        self.assertEqual(self.page.count('<script id="experiment" type="application/octet-stream" data-digest=""></script>'), 1)

    def test_recordings_match_the_checkout_and_all_credit_files_travel(self):
        files = self.bundle["files"]
        self.assertEqual(set(files), set(pack.DATA))
        for name, (mime, encoded) in files.items():
            self.assertTrue(mime)
            origin = (pack.ROOT / "evidence" if name.startswith("qnx-") else pack.WEB) / name
            if name in ("downloads/receiver-ctest.zip", "downloads/receiver-zero.zip"):
                self.assertEqual(mime, "application/zip")
                origin = pack.ROOT / "evidence" / name.split("/")[-1]
            if name == "clock-replay.txt":
                origin = pack.ROOT / "native" / "clock_replay.c"
            if name == "sensor-guard.txt":
                origin = pack.ROOT / "native" / "sensor_guard.c"
            if name == "qnx-watchdog.json":
                files_on_disk = {
                    "a": "evidence/watchdog-a.txt", "b": "evidence/watchdog-b.txt",
                    "c": "evidence/watchdog-c.txt", "probe": "native/watchdog.c",
                    "timer": "native/timer_layout.c", "linux": "evidence/qnx-timer-linux.json",
                    "qnx": "evidence/qnx-timer-layout.json",
                    "raceOne": "evidence/pulse-race-1.txt",
                    "raceTwo": "evidence/pulse-race-2.txt",
                    "raceHost": "evidence/pulse-race-host.txt",
                    "raceBuilds": "evidence/pulse-race-builds.json",
                    "raceSource": "native/pulse_race.c",
                }
                data = json.loads(b64decode(encoded, validate=True))
                self.assertEqual(b64decode(data.pop("pulseExtension"), validate=True), pulse_vsix())
                self.assertEqual(data, {tag: (pack.ROOT / path).read_text(encoding="utf-8")
                                        for tag, path in files_on_disk.items()})
                continue
            original = origin.read_bytes()
            if Path(name).suffix in {".json", ".txt"}:
                original = original.replace(b"\r\n", b"\n")
            self.assertEqual(b64decode(encoded, validate=True), original, name)
        for part in ("BRAIN", "HEART", "LUNG"):
            self.assertIn(f'data-credit="{part}-CREDITS.txt"', self.page)

    def test_modules_resolve_locally_and_in_dependency_order(self):
        loaded = set()
        for name, code in self.bundle["modules"].items():
            for child in re.findall(r'"@replay/([\w.-]+\.js)"', code):
                self.assertIn(child, loaded)
            self.assertNotIn("import.meta.url", code)
            self.assertIsNone(pack.MODULE.search(code))
            loaded.add(name)
        self.assertTrue({"organ-lab.js", "organ-location.js", "organ-circuit.js", "organ-scan.js",
                         "organ-trace.js", "organ-inspector.js", "three.module.js",
                         "organ-compare.js", "organ-compare-data.js", "organ-compare-plot.js",
                         "organ-cache-guest.js", "organ-reducer.js", "organ-reducer-data.js",
                         "organ-cache-view.js", "organ-cache-map.js", "organ-order.js", "organ-order-tools.js", "organ-order-c.js", "organ-order-reference.js", "organ-order-case.js", "organ-order-diff.js", "organ-order-patch.js", "organ-order-kit.js", "organ-order-patch-view.js", "organ-order-wrap.js", "organ-order-wrap-c.js", "organ-order-wrap-proof.js", "organ-order-wrap-tools.js", "organ-order-wrap-view.js", "organ-body.js", "organ-body-data.js", "organ-body-tools.js", "organ-body-layers.js", "organ-body-plots.js", "organ-body-image.js", "organ-body-template.js", "organ-sensors.js", "organ-sensor-data.js", "organ-sensor-tools.js", "organ-sensor-policy.js", "organ-sensor-guard.js", "organ-sensor-diagnostics.js", "organ-sensor-trace.js", "organ-sensor-template.js", "organ-sensor-plot.js", "organ-sensor-image.js", "organ-manikin.js", "organ-order-report.js", "organ-order-plots.js", "organ-order-view.js", "organ-keylab.js", "organ-key-timing.js", "organ-key-compare.js", "organ-key-view.js",
                         "organ-bit.js", "organ-bit-data.js", "organ-experiment.js",
                         "organ-recovery.js", "organ-recovery-data.js",
                         "organ-guest.js", "organ-priority.js", "organ-priority-data.js", "organ-priority-sweep.js",
                         "lung-scene.js"}.issubset(loaded))
        self.assertNotIn("replay-api-transport.js", loaded)


class HostedSurfaces(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node.js required for the browser decoder")
    def test_exact_mesh_bytes_on_success_retry_and_corrupted_cache(self):
        inputs = (*pack_surfaces.SURFACES, "organ-assets.js")
        files = {name: (pack.WEB / name).read_bytes() for name in inputs}
        pack_surfaces.add_transport(files)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, data in files.items():
                path = root / ("mesh.mjs" if name == "organ-assets.js" else name)
                path.parent.mkdir(exist_ok=True, parents=True)
                path.write_bytes(data)
            # Run the generated registry in Node with real browser APIs. Any
            # silent fallback during the normal path is also a test failure.
            script = """
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const requests=[];
let corrupt=false;
globalThis.fetch=async url=>{
  const bytes=readFileSync(url);
  const packed=url.pathname.includes('/surfaces/');
  requests.push(packed);
  if(corrupt==='both'||(corrupt&&packed))bytes[0]^=1;
  return new Response(bytes);
};
const {surfaceBytes}=await import('./mesh.mjs');
for(const name of process.argv.slice(1)){
  const [a,b]=await Promise.all([surfaceBytes(name),surfaceBytes('./'+name)]);
  assert.deepEqual(Buffer.from(a),readFileSync(name));
  assert.deepEqual(Buffer.from(b),readFileSync(name));
  assert.notEqual(a,b);
  assert.deepEqual(requests.splice(0),[true]);
}
const retry=await import('./mesh.mjs?retry');
corrupt='both';
await assert.rejects(retry.surfaceBytes('heart-anatomy.json'),/Unexpected surface/);
assert.deepEqual(requests.splice(0),[true,false]);
corrupt=true;
const original=await retry.surfaceBytes('heart-anatomy.json');
assert.deepEqual(Buffer.from(original),readFileSync('heart-anatomy.json'));
assert.deepEqual(requests.splice(0),[true,false]);
"""
            subprocess.run([shutil.which("node"), "--input-type=module", "-e", script, *pack_surfaces.SURFACES],
                           cwd=root, check=True, timeout=45)


if __name__ == "__main__":
    unittest.main()
