"""Recheck the independent host cache example in a disconnected browser.

CI-only integration check. The product and the Node verifier do not import
Playwright. Build ECG-Organ-Replay.html first and choose a new output folder.
"""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
from xml.etree import ElementTree

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CHECK = ROOT / "tools" / "check_organ_replay.mjs"
EXAMPLE = ROOT / "tools" / "host_cache_example.py"
LAB = ROOT / "build" / "ECG-Organ-Replay.html"
CASES = [("text", [10, 23, 44]), ("time", [23]), ("identity", [])]


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def generate(out, node):
    """The Python widget has no expected verdict and never invokes the checker."""
    if not LAB.is_file():
        raise SystemExit("Run python tools/build_organ_offline.py first.")
    out.mkdir(parents=True, exist_ok=False)
    for key, failures in CASES:
        path, xml = out / (key + ".json"), out / (key + ".xml")
        subprocess.run([sys.executable, str(EXAMPLE), "--key", key, "--out", str(path)], check=True)
        args = [node, str(CHECK), "--observed", str(path), "--junit", str(xml)]
        if key == "text":
            args.extend(["--html", str(out / "Trace-report.html")])
        job = subprocess.run(args, capture_output=True, encoding="utf-8")
        require(job.returncode == int(bool(failures)), job.stderr or job.stdout)
        suite = ElementTree.parse(xml).getroot()
        actual = [int(case.get("name").split(".")[-1]) for case in suite.findall("testcase")
                  if case.find("failure") is not None]
        require(actual == failures and len(suite.findall("testcase")) == 48, key + " JUnit differs")


def download(page, selector):
    with page.expect_download() as event:
        page.locator(selector).click()
    return event.value.path().read_bytes()


def browser_check(browser, out):
    """Exercise file:// with a fresh profile. A missing or fetching asset fails CI."""
    page = browser.new_page(offline=True, accept_downloads=True, reduced_motion="reduce",
                            viewport={"width": 1366, "height": 768})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: errors.append(r.url[:120]) if r.url.startswith(("http:", "https:")) else None)
    page.set_default_timeout(20000)
    page.goto((out / "Trace-report.html").as_uri())
    expect(page.locator("#trace-kind")).to_have_text("Offline report")
    expect(page.locator("#trace-result")).to_have_text("3 mismatches")
    expect(page.locator("#trace-index")).to_have_text("10 / 48")
    expect(page.locator("#trace-stage #heart-scene canvas").first).to_be_visible()
    expect(page.locator("#trace-reason")).to_have_text("4 ms behind")
    page.locator("#trace-replay").click()
    expect(page.locator("#verdict")).to_have_text("FAIL · 4 ms stale")
    # Capture the actual bound DOM values after replaying the selected error.
    page.locator("#trace-visible").click()
    replay = json.loads(download(page, "#trace-json"))
    original = json.loads((out / "text.json").read_bytes())
    require(replay["observations"][0] == original["observations"][9], "Heart binding changed during replay")
    page.locator("#trace-close").click()
    page.locator("#inject").click()
    page.locator("#trace-visible").click()
    expect(page.locator("#trace-result")).to_have_text("All 3 match")
    page.locator("#trace-example").click()
    for key, failures in CASES:
        page.locator(f'#trace-keys [data-key="{key}"]').click()
        expected = json.loads((out / (key + ".json")).read_bytes())
        require(json.loads(download(page, "#trace-json")) == expected, key + " browser and Python differ")
        require(download(page, "#trace-xml") == (out / (key + ".xml")).read_bytes(),
                key + " browser and Node JUnit differ")
        if key == "text":
            page.locator("#trace-next").click()
            expect(page.locator("#trace-index")).to_have_text("23 / 48")
            expect(page.locator("#trace-reason")).to_have_text("Different worker")
            expect(page.locator("#trace-stage #lungs-scene canvas").first).to_be_visible()
            page.locator("#trace-receipts summary").click()
            row = json.loads(download(page, "#trace-one"))
            require(row["observations"] == [expected["observations"][22]], "Wrong isolated request")
            page.locator("#trace-receipts summary").click()
            page.locator("#trace-replay").click()
            expect(page.locator("#binding-status")).to_contain_text("FAIL")
            page.locator("#swap-worker").click()
            expect(page.locator("#binding-status")).to_contain_text("PASS")
            page.locator("#binding-back").click()
            page.locator("#trace-next").click()
            expect(page.locator("#trace-index")).to_have_text("44 / 48")
            expect(page.locator("#trace-stage #brain-scene canvas").first).to_be_visible()
        elif key == "time":
            expect(page.locator("#trace-index")).to_have_text("23 / 48")
            expect(page.locator("#trace-result")).to_have_text("1 mismatch")
        else:
            expect(page.locator("#trace-result")).to_have_text("All 48 match")
        print(f"| {key} | {48-len(failures)} / 48 | {len(failures)} | Match |")
    # A matched lung replay must also update the comparison panel's metric.
    page.locator("#trace-replay").click()
    expect(page.locator("#channel")).to_have_value("lungs")
    expect(page.locator("#expected")).to_contain_text("540 ms")
    expect(page.locator("#shown")).to_contain_text("299.126057")
    page.locator("#trace-launch").click()
    page.set_viewport_size({"width": 390, "height": 844})
    page.locator("#trace-file").set_input_files(out / "text.json")
    expect(page.locator("#trace-index")).to_have_text("10 / 48")
    require(page.locator("#trace").evaluate("el => el.scrollWidth <= el.clientWidth"), "Trace overflows")
    page.close()
    require(not errors, str(errors))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", required=True, type=Path)
    parser.add_argument("--chrome", default=shutil.which("google-chrome") or shutil.which("chromium"))
    args = parser.parse_args()
    node = shutil.which("node")
    if not node:
        parser.error("Node.js is required.")
    out = args.out_dir.resolve()
    generate(out, node)
    print("### QNX host readouts in an offline browser\n")
    print("| Cache key | Verified | Mismatches | Python vs browser and Node JUnit |")
    print("| --- | ---: | ---: | --- |")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome,
                                     args=["--disable-background-networking", "--enable-unsafe-swiftshader"])
        try:
            browser_check(browser, out)
        finally:
            browser.close()
    print("\nOpen `trace/Trace-report.html` in the CI artifact to inspect the first mismatch.")
    print("Three intentional failures reproduced. All controls passed. No HTTP requests from the page.")


if __name__ == "__main__":
    main()
