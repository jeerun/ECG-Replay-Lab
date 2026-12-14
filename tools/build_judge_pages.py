"""Build a Pages site for the recorded studies, with a binding to the existing AI Worker."""
import argparse
import json
from pathlib import Path
import re
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.build_judge_site import build_site
from tools.build_judge_worker import public_files, WORKER

OUT = ROOT / "build" / "judge-pages"
EXTRA = {"_worker.js", "_routes.json", "404.html"}


def config(name, host=None):
    if not re.fullmatch(r"[a-z](?:[a-z0-9-]{0,56}[a-z0-9])?", name):
        raise ValueError("Use a Pages project name with lowercase letters, digits or hyphens.")
    default = name + ".pages.dev"
    if host is not None and not re.fullmatch(re.escape(name) + r"(?:-[a-z0-9]+)?\.pages\.dev", host):
        raise ValueError("Use the assigned pages.dev hostname for this project.")
    worker = json.loads((WORKER / "wrangler.jsonc").read_text(encoding="utf-8"))
    return {
        "name": name,
        "compatibility_date": worker["compatibility_date"],
        "pages_build_output_dir": "./public",
        "vars": {"PUBLIC_HOST": host or default},
        "services": [{"binding": "REPLAY", "service": worker["name"]}],
        "env": {"preview": {"vars": {"PUBLIC_HOST": "unpublished.invalid"}, "services": []}},
    }


def build_pages(cfg, destination=OUT):
    host = cfg["vars"]["PUBLIC_HOST"]
    public = build_site(host, destination=destination / "public")
    shutil.copyfile(WORKER / "pages.mjs", public / "_worker.js")
    routes = dict(version=1, include=["/api/*"], exclude=[])
    (public / "_routes.json").write_text(json.dumps(routes) + "\n", encoding="utf-8")
    (public / "404.html").write_text(
        '<!doctype html><html lang="en"><meta charset="utf-8"><title>Replay unavailable</title>'
        '<p>That replay link is unavailable. <a href="/">Open ECG Replay Lab</a></p></html>\n',
        encoding="utf-8")
    names = public_files(public, extra=EXTRA)
    if any((public / s).stat().st_size > 25 * 1024 * 1024 for s in names):
        raise ValueError("A file exceeds the individual Pages asset limit.")
    (destination / "wrangler.jsonc").write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
    print(f"Ready for https://{host} with {len(names - EXTRA) - 1} replay assets and no credentials.")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--project", default="ecg-replay-lab", help="Cloudflare Pages project name")
    cli.add_argument("--host", help="Assigned pages.dev domain, if different from the project name")
    args = cli.parse_args()
    try:
        build_pages(config(args.project, args.host))
    except ValueError as e:
        cli.error(str(e))


if __name__ == "__main__":
    main()
