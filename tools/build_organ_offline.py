"""Pack the reviewed organ views and their QNX recordings into one offline HTML file.

No Node installation, external service or deployed secret is needed to build it.
The module graph is acyclic. Resolve dependencies before their parents so each
import can use a local blob URL without an HTTP server or a dynamic evaluator.
"""
import argparse
import base64
import gzip
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
DEFAULT_HOST = "ecg-replay-lab.pages.dev"
SITE = "https://" + DEFAULT_HOST
DATA = (
    "downloads/receiver-ctest.zip", "downloads/receiver-zero.zip",
    "heart-anatomy.json", "brain-anatomy.json", "circulation-context.json",
    "circulation-deep.json", "lung-surfaces.bin", "body-atlas.bin", "thorax.bin", "projection.bin", "pulmonary.bin", "heart-light.bin", "studio-light.bin", "forearm.bin", "signal-scan.bin", "lung-atlas.webp",
    "qnx-circulation-live.json", "qnx-ventilation.json", "qnx-one-bit.json", "qnx-recovery.json", "qnx-priority.json", "qnx-priority-repeat.json", "qnx-cache.json", "qnx-cache-10k.json", "qnx-cache-map.json", "qnx-cache-brain.json", "qnx-order.json", "qnx-order-repeat.json", "qnx-renderers.json", "qnx-frame-diff.json", "qnx-patch.json", "qnx-rollover.json", "qnx-clocks.json", "clock-replay.txt", "sensor-guard.txt", "qnx-sensors.json", "qnx-sensor-tests.json", "qnx-projection.json", "qnx-motion.json", "qnx-signal-links.json", "qnx-wrist-trial.json", "qnx-lung-pairs.json", "qnx-wrist-patch.json", "qnx-delivery.json", "qnx-builds.json", "qnx-isolation.json", "qnx-fix-validation.json", "qnx-receiver-ipc.json", "qnx-continuity.json", "qnx-continuity-repeat.json", "qnx-continuity-traced.json", "qnx-kernel.json", "qnx-continuity-offset.json", "qnx-kernel-offset.json", "qnx-continuity-traced-repeat.json", "qnx-continuity-offset-repeat.json", "qnx-kernel-traced-repeat.json", "qnx-kernel-offset-repeat.json", "qnx-wrist.json", "qnx-watchdog.json", "qnx-sensors-no-sequence.json", "qnx-keylab.json", "qnx-keylab-repeat.json",
    "HEART-CREDITS.txt", "BRAIN-CREDITS.txt", "LUNG-CREDITS.txt", "THREE-LICENSE.txt",
)
MIME = {".zip": "application/zip", ".json": "application/json", ".txt": "text/plain;charset=utf-8",
        ".webp": "image/webp", ".bin": "application/octet-stream"}
MODULE = re.compile(r"""["']\./([A-Za-z0-9_-][\w.-]*\.js)["']""")
ASSET = re.compile(r"new URL\(([^,\n]+),\s*import\.meta\.url\)")


def b64(payload):
    return base64.b64encode(payload).decode("ascii")


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"Check the portable export hook for {old[:68]}")
    return text.replace(old, new)


def public_host(value):
    """Only accept one bare public DNS hostname for links embedded at build time."""
    labels = value.lower().split(".")
    if (not value.isascii() or len(value) > 253 or len(labels) < 2 or
            not re.fullmatch(r"[a-z][a-z0-9-]*", labels[-1]) or
            any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", s) for s in labels)):
        raise ValueError("Specify a DNS hostname such as ecg.example.org without a scheme, path or port.")
    return ".".join(labels)


def build_host_arg(description):
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--public-host", type=public_host, default=DEFAULT_HOST, metavar="HOST",
                        help="HTTPS domain of this deployment, also used for links copied from offline files")
    return parser.parse_args().public_host


def site_module(text, host):
    """Bind links without redirecting any API request, changing QNX data or trusting URL parameters."""
    if host == DEFAULT_HOST:
        return text
    origin = "https://" + public_host(host)
    return text.replace(SITE, origin)


def module_graph(host=DEFAULT_HOST):
    modules = {}

    def visit(name, seen):
        if name in seen:
            raise ValueError("Portable module import cycle")
        if name in modules:
            return
        text = site_module((WEB / name).read_text(encoding="utf-8"), host)
        for child in sorted(set(MODULE.findall(text))):
            visit(child, (*seen, name))
        text = MODULE.sub(lambda m: '"@replay/' + m[1] + '"', text)
        text = ASSET.sub(r"globalThis.ecgAsset(\1)", text)
        if name == "organ-lab.js":
            text = replace_once(text, 'fetch("/"+name)', 'fetch(globalThis.ecgAsset(name))')
        if name == "organ-proof.js":
            text = replace_once(text, 'byId("raw").href="/"+filename', 'byId("raw").href=globalThis.ecgAsset(filename).href')
        if 'import.meta.url' in text:
            raise ValueError(f"Unresolved offline resource in {name}")
        modules[name] = text

    visit("organ-lab.js", ())
    return modules


BOOTSTRAP = r"""(async()=>{
  const byId=id=>document.getElementById(id);
  function bytes(text){
    const raw=atob(text),out=new Uint8Array(raw.length);
    for(let i=0;i<out.length;i++)out[i]=raw.charCodeAt(i);
    return out;
  }
  const pack=byId("offline-pack");
  const encoded=bytes(pack.textContent);
  pack.remove();
  const hash=await crypto.subtle.digest("SHA-256",encoded);
  const digest=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
  if(digest!=="__ARCHIVE_DIGEST__")throw Error("Damaged archive");
  const unpacked=new Blob([encoded]).stream().pipeThrough(new DecompressionStream("gzip"));
  const {files,modules}=await new Response(unpacked).json();
  const filesByName=new Map(),scripts=new Map();
  for(const [name,[mime,b64]] of Object.entries(files)){
    filesByName.set(name,URL.createObjectURL(new Blob([bytes(b64)],{type:mime})));
  }
  globalThis.ecgAsset=name=>{
    const key=name.replace(/^\.\//,""),url=filesByName.get(key);
    if(!url)throw Error("Unknown offline asset");
    return new URL(url);
  };
  for(const link of document.querySelectorAll("[data-credit]")){
    link.href=ecgAsset(link.dataset.credit).href;
  }
  for(const [name,source] of Object.entries(modules)){
    const code=source.replace(/"@replay\/([\w.-]+\.js)"/g,(_,child)=>{
      if(!scripts.has(child))throw Error("Unresolved module");
      return JSON.stringify(scripts.get(child));
    });
    scripts.set(name,URL.createObjectURL(new Blob([code],{type:"text/javascript"})));
  }
  await import(scripts.get("organ-lab.js"));
})().catch(()=>{
  const label=document.getElementById("status");
  label.className="status bad";label.textContent="Could not load the offline lab.";
  const error=document.getElementById("error");
  error.hidden=false;error.textContent="Open the original export in a recent browser with JavaScript enabled.";
});"""


def render(host=DEFAULT_HOST):
    origin = "https://" + public_host(host)
    files = {}
    for name in DATA:
        path = ROOT / "evidence" / name if name.startswith("qnx-") else WEB / name
        if name in ("downloads/receiver-ctest.zip", "downloads/receiver-zero.zip"):
            path = ROOT / "evidence" / Path(name).name
        if name == "clock-replay.txt":
            path = ROOT / "native/clock_replay.c"
        if name == "sensor-guard.txt":
            path = ROOT / "native/sensor_guard.c"
        if name == "qnx-watchdog.json":
            if __package__:
                from .watchdog_resources import watchdog_resources
            else:
                from watchdog_resources import watchdog_resources
            data = watchdog_resources(ROOT)
        else:
            data = path.read_bytes()
        if path.suffix in (".json", ".txt", ".c"):
            data = data.replace(b"\r\n", b"\n")
        files[name] = [MIME[Path(name).suffix], b64(data)]
    bundle = json.dumps({"files": files, "modules": module_graph(host)},
                        ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    # Level 8 keeps the single-file export below the hosting limit with
    # the native receiver kit and both complete QNX recordings included.
    compressed = gzip.compress(bundle, compresslevel=8, mtime=0)
    envelope = b64(compressed)
    loader = replace_once(BOOTSTRAP, "__ARCHIVE_DIGEST__", hashlib.sha256(compressed).hexdigest())
    page = (WEB / "organ-lab.html").read_text(encoding="utf-8")
    page = replace_once(page, '<html lang="en">', '<html lang="en" data-offline-start="">')
    links = hashlib.sha256(base64.b64decode(files["qnx-signal-links.json"][1])).hexdigest()
    wrist = hashlib.sha256(base64.b64decode(files["qnx-wrist-trial.json"][1])).hexdigest()
    patch = hashlib.sha256(base64.b64decode(files["qnx-wrist-patch.json"][1])).hexdigest()
    delivery = hashlib.sha256(base64.b64decode(files["qnx-delivery.json"][1])).hexdigest()
    motion = hashlib.sha256(base64.b64decode(files["qnx-motion.json"][1])).hexdigest()
    film = hashlib.sha256(base64.b64decode(files["qnx-projection.json"][1])).hexdigest()
    page = replace_once(page, '<meta charset="utf-8">',
                        f'<meta charset="utf-8">\n<meta name="projection-record" content="{film}">\n'
                        f'<meta name="motion-record" content="{motion}">\n'
                        f'<meta name="signal-links-record" content="{links}">\n'
                        f'<meta name="wrist-trial-record" content="{wrist}">\n'
                        f'<meta name="wrist-patch-record" content="{patch}">\n'
                        f'<meta name="delivery-record" content="{delivery}">\n'
                        '<meta name="projection-scan" content="1">\n'
                        '<meta name="projection-refresh" content="1">')
    icon = "data:image/png;base64," + b64((WEB / "app-icon.png").read_bytes())
    for attr in ("href", "src"):
        page = replace_once(page, f'{attr}="/app-icon.png"', f'{attr}="{icon}"')
    for name in ("pump-heart.css", "organ-lab.css", "organ-bit.css", "organ-recovery.css", "organ-priority.css", "organ-compare.css", "organ-reducer.css", "organ-cache-view.css", "organ-key-view.css", "organ-order.css", "organ-order-wrap.css", "organ-body.css", "organ-sensors.css", "organ-wrist.css", "organ-watchdog.css", "organ-race.css", "continuity.css", "motion.css", "signal-link.css", "lab-tour.css", "simulation-home.css", "simulation-trial.css", "delivery.css"):
        sheet = (WEB / name).read_text(encoding="utf-8")
        page = replace_once(page, f'<link rel="stylesheet" href="/{name}">', f"<style>{sheet}</style>")
    page = replace_once(page, '<script type="module" src="/organ-lab.js"></script>', "")
    sha = b64(hashlib.sha256(loader.encode("utf-8")).digest())
    page = replace_once(page, "script-src 'self' 'wasm-unsafe-eval'; connect-src 'self';",
                        f"script-src 'sha256-{sha}' blob: 'wasm-unsafe-eval'; connect-src blob:;")
    page = replace_once(page, "Copy replay link", "Copy web link")
    page = page.replace('href="/organ-lab?view=sensors&amp;replay=sync"', 'href="#view=sensors&amp;replay=sync"')
    page = page.replace('href="/organ-lab?view=sensors"', 'href="#view=sensors"')
    page = page.replace('href="/organ-lab?view=continuity"', 'href="#view=continuity"')
    page = page.replace('href="/organ-lab?view=body"', 'href="#view=body"')
    page = page.replace('href="/organ-lab?view=circulation"', 'href="#view=circulation"')
    page = page.replace('href="/anatomy"', 'href="#view=simulation"')
    page = page.replace('href="/organ-lab"', 'href="#beat=404"')
    page = page.replace('href="/replay-studio', 'target="_blank" rel="noopener noreferrer" href="' + origin + '/replay-studio')
    page = replace_once(page, "Regression studio</span>", "Regression studio ↗</span>")
    page = replace_once(page, "Studio</span>", "Studio ↗</span>")
    for name in ("heart", "lung", "brain", "three"):
        path = "THREE-LICENSE.txt" if name == "three" else name+"-credits"
        credit = "THREE-LICENSE.txt" if name == "three" else name.upper()+"-CREDITS.txt"
        page = replace_once(page, f'href="/{path}"',
                            f'data-credit="{credit}" target="_blank" rel="noopener"')
    if 'href="/' in page or 'src="/' in page:
        raise ValueError("An offline link still depends on the host")
    page = replace_once(page, "</body>",
                        '<script id="experiment" type="application/octet-stream" data-digest=""></script>'
                        '<script id="build-pair" type="application/octet-stream" data-digest=""></script>'
                        '<script id="order-report" type="application/octet-stream" data-digest=""></script>'
                        '<script id="continuity-import" type="application/octet-stream" data-digest=""></script>'
                        '<script id="links-import" type="application/octet-stream" data-digest=""></script>'
                        '<script id="wrist-import" type="application/octet-stream" data-digest=""></script>'
                        '<script id="delivery-import" type="application/octet-stream" data-digest=""></script>'
                        '<script id="motion-import" type="application/octet-stream" data-digest=""></script>'
                        '<script id="kernel-import" type="application/octet-stream" data-digest=""></script>'
                        '<script id="host-trace" type="application/octet-stream" data-digest=""></script>'
                        '<script id="offline-pack" type="application/octet-stream">' + envelope +
                        "</script>\n<script>" + loader + "</script>\n</body>")
    return page.encode("utf-8")


if __name__ == "__main__":
    host = build_host_arg(__doc__)
    output = ROOT / "build" / "ECG-Organ-Replay.html"
    output.parent.mkdir(exist_ok=True)
    output.write_bytes(render(host))
    print(f"Built {output.name} ({output.stat().st_size:,} bytes)")
