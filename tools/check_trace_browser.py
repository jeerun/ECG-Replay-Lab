"""Recheck the host cache and one-bit QNX recordings in a disconnected browser.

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


def bit_check(page, out):
    """Compare exported JUnit against the independent Python RC verifier."""
    folder = out / "one-bit"
    folder.mkdir()
    page.locator("#bit-launch").click()
    expect(page.locator("#bit-time")).to_have_text("700 ms")
    expect(page.locator("#bit-gap")).to_contain_text("+112.56 mL")
    expect(page.locator("#bit-last canvas")).to_be_visible()
    path = folder / "qnx-one-bit.json"
    path.write_bytes(download(page, "#bit-json"))
    require(path.read_bytes() == (ROOT / "evidence" / path.name).read_bytes().replace(b"\r\n", b"\n"),
            "One-bit export differs from the archived transcripts")
    command = [sys.executable, str(ROOT / "tools/check_qnx_bit.py"), "--verify", str(path)]
    print("\n### Four QNX workers with the same pressure input\n")
    print("| Source edit | Failed channels | CLI exit | Browser vs Python JUnit |")
    print("| --- | ---: | ---: | --- |")
    for variant, failures in (("changed", 2), ("comment", 0), ("restored", 0)):
        xml = folder / (variant + ".xml")
        result = subprocess.run([*command, "--case", variant, "--junit", str(xml)],
                                capture_output=True, encoding="utf-8")
        require(result.returncode == int(bool(failures)), result.stdout or result.stderr)
        page.locator(f'#bit-variants [data-edit="{variant}"]').click()
        expect(page.locator("#bit-verdict")).to_contain_text("FAIL" if failures else "PASS")
        require(download(page, "#bit-xml") == xml.read_bytes(), variant + " browser and CLI differ")
        print(f"| {variant} | {failures} / 5 | {result.returncode} | Match |")
    page.locator("#bit-file").set_input_files(path)
    expect(page.locator("#bit-origin")).to_contain_text("Origin unverified")
    expect(page.locator("#bit-link")).to_be_hidden()
    page.locator('#bit-fields [data-signal="right_ml"]').click()
    expect(page.locator("#bit-gap")).to_have_text("Δ 0.00 mL")
    expect(page.locator("#bit-a")).to_have_text("321.27 mL")
    expect(page.locator("#bit-b")).to_have_text("321.27 mL")
    page.set_viewport_size({"width": 320, "height": 640})
    require(page.locator("#bit").evaluate("el => el.scrollWidth <= el.clientWidth"), "One-bit view overflows")


def recovery_check(page, out, node):
    """Execute both host policies, then reopen the failing CLI artifact offline."""
    folder = out / "recovery"
    folder.mkdir()
    page.set_viewport_size({"width": 1366, "height": 768})
    page.locator("#bit-close").click()
    page.locator("#ipc-launch").click()
    expect(page.locator("#ipc-alert")).to_have_text("4 ms stale · ESRCH")
    expect(page.locator("#ipc-value")).to_have_text("130.5")
    expect(page.locator("#ipc-held")).to_have_text("60 stale / 240")
    expect(page.locator("#ipc-heart canvas:visible").first).to_be_visible()
    trace = folder / "QNX.trace.json"
    (folder / "qnx_recovery.sql").write_bytes((ROOT / "tools/qnx_recovery.sql").read_bytes())
    report = folder / "Recovery-report.html"
    print("\n### Host policy after a QNX worker exit or timeout\n")
    print("| Policy | Stale requests | CLI exit | Offline browser vs CLI |")
    print("| --- | ---: | ---: | --- |")
    for policy, failures in (("hold", 60), ("guard", 0)):
        xml = folder / (policy + ".xml")
        command = [node, str(ROOT / "tools/check_recovery.mjs"), "--policy", policy, "--junit", str(xml)]
        if policy == "hold":
            command.extend(["--trace", str(trace), "--html", str(report), "--template", str(LAB)])
        result = subprocess.run(command, cwd=ROOT, capture_output=True, encoding="utf-8")
        require(result.returncode == int(bool(failures)), result.stdout or result.stderr)
        page.locator(f'#ipc-policies [data-policy="{policy}"]').click()
        require(download(page, "#ipc-xml") == xml.read_bytes(), policy + " JUnit mismatch")
        suite = ElementTree.parse(xml).getroot()
        require(len(suite.findall("testcase")) == 240 and len(suite.findall("testcase/failure")) == failures,
                "Unexpected recovery policy results")
        print(f"| {policy} | {failures} / 240 | {result.returncode} | Match |")
    require(download(page, "#ipc-trace") == trace.read_bytes(), "Guest trace export differs")
    expect(page.locator("#ipc-value")).to_have_text("—")
    old_pid = page.locator("#ipc-worker").inner_text()
    page.locator("#ipc-next").click()
    expect(page.locator("#ipc-value")).to_have_text("130.5")
    require(old_pid != page.locator("#ipc-worker").inner_text(), "The exited worker must be replaced")
    page.locator('#ipc-cases [data-case="timeout"]').click()
    expect(page.locator("#ipc-alert")).to_have_text("No sample · ETIMEDOUT")
    old_pid = page.locator("#ipc-worker").inner_text()
    page.locator("#ipc-next").click()
    require(old_pid == page.locator("#ipc-worker").inner_text(), "The timeout worker must survive")
    page.goto(report.as_uri())
    expect(page.locator("#ipc-alert")).to_have_text("4 ms stale · ESRCH")
    require(download(page, "#ipc-xml") == (folder / "hold.xml").read_bytes(), "Recovery report lost a check")
    page.set_viewport_size({"width": 320, "height": 640})
    require(page.locator("#ipc").evaluate("el => el.scrollWidth <= el.clientWidth"), "Recovery view overflows")


def priority_check(page, out, node):
    """Reopen a failing budget in a standalone report and switch to the passing policy."""
    folder = out / "priority"
    folder.mkdir()
    page.set_viewport_size({"width": 1366, "height": 768})
    page.locator("#ipc-close").click()
    page.locator("#prio-launch").click()
    expect(page.locator("#prio-heart canvas:visible").first).to_be_visible()
    expect(page.locator("#prio-alert")).to_have_text("Deadline missed")
    expect(page.locator("#prio-value")).to_have_text("—")
    trace, csv = folder / "priority.trace.json", folder / "times.csv"
    report = folder / "Priority-report.html"
    print("\n### QNX message priority inheritance · CPU 0\n")
    print("| Policy, 8 ms load | Replies over 4 ms | CLI exit | Browser vs Node JUnit |")
    print("| --- | ---: | ---: | --- |")
    for policy, failures in (("fixed", 32), ("inherit", 0)):
        xml = folder / (policy + ".xml")
        command = [node, str(ROOT / "tools/check_priority.mjs"), "--policy", policy, "--junit", str(xml)]
        if policy == "fixed":
            command.extend(["--csv", str(csv), "--trace", str(trace), "--html", str(report), "--template", str(LAB)])
        result = subprocess.run(command, cwd=ROOT, capture_output=True, encoding="utf-8")
        require(result.returncode == int(bool(failures)), result.stdout or result.stderr)
        page.locator("#prio-" + policy).click()
        require(download(page, "#prio-xml") == xml.read_bytes(), "Priority gate differs for " + policy)
        suite = ElementTree.parse(xml).getroot()
        require(len(suite.findall("testcase")) == 32 and len(suite.findall("testcase/failure")) == failures,
                "Unexpected priority results")
        print(f"| {policy} | {failures} / 32 | {result.returncode} | Match |")
    expect(page.locator("#prio-value")).to_have_text("130.5")
    expect(page.locator("#prio-alert")).to_have_text("Reply in time")
    require(download(page, "#prio-trace") == trace.read_bytes(), "Priority trace export differs")
    require(download(page, "#prio-csv") == csv.read_bytes(), "Priority table differs")
    shutil.copyfile(ROOT / "tools/qnx_priority.sql", folder / "qnx_priority.sql")
    page.locator("#prio-zoom").click()
    expect(page.locator("#prio-time")).to_have_text("53.95 µs")
    expect(page.locator("#prio-fixed .prio-phase")).to_have_text("Waiting for server")
    expect(page.locator("#prio-inherit .prio-phase")).to_have_text("Reply received")
    page.locator("#prio-slowest").click()
    expect(page.locator("#prio-number")).to_have_text("Run 13 / 32")
    page.locator("#prio-budget").select_option("9000")
    expect(page.locator("#prio-fixed-row td").last).to_have_text("16 / 32")
    page.locator('#prio-load [data-load="idle"]').click()
    expect(page.locator("#prio-fixed-row td").last).to_have_text("0 / 32")
    page.goto(report.as_uri())
    expect(page.locator("#prio-alert")).to_have_text("Deadline missed")
    require(download(page, "#prio-xml") == (folder / "fixed.xml").read_bytes(), "Priority report lost a check")
    page.locator("#prio-inherit").click()
    expect(page.locator("#prio-value")).to_have_text("130.5")
    page.set_viewport_size({"width": 320, "height": 640})
    require(page.locator("#priority").evaluate("el => el.scrollWidth <= el.clientWidth"), "Priority view overflows")
    page.set_viewport_size({"width": 1366, "height": 768})
    page.locator("#prio-sweep").click()
    expect(page.locator("#sweep-verdict")).to_have_text("256 / 256 match")
    bands = folder / "bands.csv"
    sweep = folder / "Budget-sweep-report.html"
    print("\n### Repeat the four conditions on a later capture\n")
    print("| Budget | Pattern exceptions | CLI exit | Browser vs Node JUnit |")
    print("| --- | ---: | ---: | --- |")
    for budget, failures in ((4000, 0), (8145, 1)):
        xml = folder / f"pattern-{budget}.xml"
        command = [node, str(ROOT / "tools/check_priority.mjs"), "--record", "pair",
                   "--budget-us", str(budget), "--junit", str(xml)]
        if failures:
            page.locator("#sweep-edge").click()
            command.extend(["--csv", str(bands), "--html", str(sweep), "--template", str(LAB)])
        result = subprocess.run(command, cwd=ROOT, capture_output=True, encoding="utf-8")
        require(result.returncode == failures, result.stdout or result.stderr)
        require(download(page, "#sweep-xml") == xml.read_bytes(), "Priority pattern JUnit differs")
        suite = ElementTree.parse(xml).getroot()
        require(len(suite.findall("testcase")) == 256 and len(suite.findall("testcase/failure")) == failures,
                "Unexpected pattern results")
        print(f"| {budget} µs | {failures} / 256 | {result.returncode} | Match |")
    require(download(page, "#sweep-csv") == bands.read_bytes(), "Budget sweep CSV differs")
    page.goto(sweep.as_uri())
    expect(page.locator("#sweep-finding")).to_contain_text("Repeat run 11")
    page.locator("#sweep-shared").click()
    expect(page.locator("#sweep-why")).to_contain_text("3 ns late")
    page.locator("#sweep-edge").click()
    page.locator("#sweep-inspect").click()
    expect(page.locator("#prio-origin")).to_contain_text("Repeat")
    expect(page.locator("#prio-number")).to_have_text("Run 11 / 32")
    expect(page.locator("#prio-alert")).to_have_text("Reply in time")
    page.locator("#prio-sweep").click()
    expect(page.locator("#sweep-verdict")).to_have_text("1 exception")
    page.set_viewport_size({"width": 320, "height": 640})
    require(page.locator("#priority").evaluate("el => el.scrollWidth <= el.clientWidth"), "Sweep overflows")
    page.locator("#prio-file").set_input_files(csv)
    expect(page.locator("#prio-status")).to_contain_text("Could not verify")
    page.locator("#prio-example").click()
    expect(page.locator("#prio-origin")).to_contain_text("32 paired runs")
    page.locator("#prio-close").click()
    expect(page.locator("#priority")).not_to_be_visible()


def comparison_check(page, out, node):
    """Construct the examples from observed DOM values, independently of the diff UI."""
    folder = out / "comparison"
    folder.mkdir()
    page.set_viewport_size({"width": 1366, "height": 768})
    page.goto(LAB.as_uri())
    expect(page.locator("#status.ok")).to_be_visible()

    def capture():
        page.locator("#records").click()
        details = page.locator("#proof details").filter(has=page.locator("#observations"))
        details.locator("summary").click()
        result = json.loads(download(page, "#observations"))
        details.locator("summary").click()
        page.locator("#dismiss").click()
        return result

    page.locator("#inject").click()
    before = capture()
    page.locator("#inject").click()
    fixed = capture()
    page.locator("#test-worker").click()
    swapped = json.loads(download(page, "#save-routing"))["observations"][0]
    page.locator("#close-routing").click()
    # Patch A restores the heart but binds the swapped right-lung widget.
    partial = {**fixed, "observations": [fixed["observations"][0], swapped, fixed["observations"][2]]}
    for name, blob in [("readouts", before), ("patch-a", partial), ("patch-b", fixed)]:
        fixture = ROOT / "evidence" / f"organ-{name}.json"
        require(blob == json.loads(fixture.read_bytes()), f"Changed {name} browser capture")
        (folder / f"{name}.json").write_bytes(fixture.read_bytes().replace(b"\r\n", b"\n"))

    page.locator("#diff-launch").click()
    report = folder / "Build-comparison.html"
    request = folder / "request.json"
    for key, candidate, code in [("a", partial, 1), ("b", fixed, 0)]:
        page.locator("#diff-" + key).click()
        require(json.loads(download(page, "#diff-save-before")) == before, "Wrong baseline")
        require(json.loads(download(page, "#diff-save-after")) == candidate, "Wrong candidate")
        result = folder / f"patch-{key}.xml"
        args = [node, str(CHECK), "--compare", str(folder / "readouts.json"),
                str(folder / f"patch-{key}.json"), "--junit", str(result)]
        if code:
            args += ["--html", str(report), "--first-failure", str(request)]
        job = subprocess.run(args, cwd=ROOT, capture_output=True, encoding="utf-8")
        require(job.returncode == code, job.stderr or job.stdout)
        require(download(page, "#diff-junit") == result.read_bytes(), "Different comparison XML")
        suite = ElementTree.parse(result).getroot()
        failed = [(t.get("name"), t.find("failure").get("type")) for t in suite.findall("testcase")
                  if t.find("failure") is not None]
        require(failed == ([("lungs.obstructed.2", "NewFailure")] if code else []), "Wrong pairing")

    page.goto(report.as_uri())
    expect(page.locator("#diff-finding")).to_contain_text("4 ms behind")
    expect(page.locator("#diff-stage #heart-scene canvas:visible").first).to_be_visible()
    page.locator("#diff-next").click()
    expect(page.locator("#diff-finding")).to_contain_text("Different worker")
    expect(page.locator("#diff-rows .diff-changed")).to_have_text("42598504")
    expect(page.locator("#diff-stage #lungs-scene canvas:visible").first).to_be_visible()
    require(download(page, "#diff-save-one") == request.read_bytes(), "Wrong isolated input")
    single = json.loads(request.read_bytes())
    require(single == {"schema": "ecg-readout-pair/v1", "before": before["observations"][1],
                       "after": swapped}, "Extra context or different readout in isolated test")
    result = folder / "request.xml"
    job = subprocess.run([node, str(CHECK), "--repro", str(request), "--junit", str(result)],
                         cwd=ROOT, capture_output=True, encoding="utf-8")
    require(job.returncode == 1 and "New failure" in job.stdout, job.stderr or job.stdout)
    page.locator("#diff-open").click()
    page.locator("#diff-one-file").set_input_files(request)
    expect(page.locator("#diff-headline")).to_contain_text("One request")
    require(download(page, "#diff-junit") == result.read_bytes(), "Isolated XML differs")
    page.set_viewport_size({"width": 320, "height": 690})
    require(page.locator("#build-diff").evaluate("el => el.scrollWidth <= el.clientWidth"), "Comparison overflows")
    print("\n### Compare two fixes with unchanged labels\n")
    print("The browser and CLI matched. Patch A fixes the heart but breaks lung routing (2/3 to 2/3). "
          "Patch B passes all three checks. The saved comparison reopened offline. "
          f"The isolated {request.stat().st_size}-byte lung request reproduced the new failure.")


def browser_check(browser, out, node):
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
    expect(page.locator("#trace-stage #heart-scene canvas:visible").first).to_be_visible()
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
    page.locator("#trace-close").click()
    page.set_viewport_size({"width": 1366, "height": 768})
    bit_check(page, out)
    recovery_check(page, out, node)
    priority_check(page, out, node)
    comparison_check(page, out, node)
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
            browser_check(browser, out, node)
        finally:
            browser.close()
    print("\nOpen `trace/Trace-report.html` in the CI artifact to inspect the first mismatch.")
    print("Open `trace/recovery/Recovery-report.html` to replay the QNX worker exit.")
    print("Open `trace/priority/Priority-report.html` to compare QNX priority inheritance under load.")
    print("Open `trace/priority/Budget-sweep-report.html` to inspect the exception in repeat run 11.")
    print("Open `trace/comparison/Build-comparison.html` to inspect the regression behind identical scores.")
    print("All expected failures and controls reproduced without HTTP requests from the page.")


if __name__ == "__main__":
    main()
