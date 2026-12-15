"""Build a keyless Cloudflare project from the same QNX studies as the local app."""
import json
from pathlib import Path
import shutil
import sys
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.build_judge_site import build_site
from tools.build_organ_offline import build_host_arg
from tools.pack_surfaces import SURFACES, packed_path
import replay_ai

WORKER = ROOT / "cloudflare"
OUT = ROOT / "build" / "judge-site"


def export_study(name):
    # Share the exact model, instructions, response schema and verified worker rows.
    ms = replay_ai._example(name)["rows"][0][0]
    body, _ = replay_ai._request({"study": name, "ms": ms, "question": "Export", "history": []})
    template = json.loads(body)
    evidence = json.loads(template.pop("input"))["evidence"]
    return {"template": template, "evidence": evidence, "panels": replay_ai.proof_panels(evidence),
            "demo_model": replay_ai.DEMO_MODEL}


def build_worker():
    OUT.mkdir(exist_ok=True, parents=True)
    files = ["worker.mjs", "policy.mjs", "wrangler.jsonc"]
    for filename in files:
        shutil.copyfile(WORKER / filename, OUT / filename)
    studies = {name: export_study(name) for name in ("regression", "control")}
    (OUT / "studies.json").write_text(json.dumps(studies, separators=(",", ":")), encoding="utf-8")
    return [*files, "studies.json"]


def public_files(public, *, extra=()):
    # Never bundle .dev.vars, Wrangler state or arbitrary files left by a local preview.
    (public / "_headers").write_text("/*\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n"
                                     "  X-Content-Type-Options: nosniff\n  Cache-Control: no-cache\n", encoding="utf-8")
    from tools.build_judge_site import ASSETS
    expected = set(ASSETS) | {"organ-lab.html", "HEART-CREDITS.txt", "LUNG-CREDITS.txt",
                              "index.html", "anatomy.html", "replay-studio.html", "replay-studio/control.html",
                              "brain-credits.html", "BRAIN-CREDITS.txt", "_headers",
                              "downloads/replay-ci-job.html", "downloads/replay-ci-control.html",
                              "downloads/organ-replay.html", "downloads/packet-debugger.zip",
                              "downloads/watchdog.zip", "downloads/receiver-ctest.zip", "downloads/receiver-zero.zip",
                              "downloads/no-worse-5840.replay.zip", "downloads/budget-2480.replay.zip"}
    expected.update(packed_path(name) for name in SURFACES)
    expected.update(extra)
    actual = {p.relative_to(public).as_posix() for p in public.rglob("*") if p.is_file()}
    if actual != expected:
        raise ValueError(f"Unexpected public manifest difference: {actual ^ expected}")
    if any(item.is_symlink() for item in public.rglob("*")):
        raise ValueError("Unexpected symlink in the deployment folder.")
    return actual


def main():
    host = build_host_arg(__doc__)
    files = build_worker()
    public = build_site(host)
    actual = public_files(public)
    path = OUT.parent / "ECG-Replay-Lab-Cloudflare.zip"
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as archive:
        for name in sorted(files + ["public/" + s for s in actual]):
            archive.write(OUT / name, "ecg-replay-judges/" + name)
        archive.write(WORKER / "README.md", "ecg-replay-judges/README.md")
    print(f"Built {path.name} for https://{host} with {len(actual)} public assets and no environment files.")


if __name__ == "__main__":
    main()
