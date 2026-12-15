"""Recheck the host cache and one-bit QNX recordings in a disconnected browser.

CI-only integration check. The product and the Node verifier do not import
Playwright. Build ECG-Organ-Replay.html first and choose a new output folder.
"""
import argparse
import base64
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit
from xml.etree import ElementTree
from zipfile import ZipFile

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


def check_entry_file(raw, receipt):
    """Independently enumerate this entry in the native stdout, keeping the guest clocks as integers."""
    entry = json.loads(raw)
    stdout = json.loads(receipt.read_bytes())["stdout"]
    require(hashlib.sha256(stdout.encode()).hexdigest() == entry["stdout_sha256"], "Wrong QNX output")
    require(entry["schema"] == "ecg-cache-entry/v1" and entry["key"] == "time" and entry["batch"] == 1,
            "Wrong situation in cache entry")
    rows = (line.split() for line in stdout.splitlines()[4:])
    matches = [list(map(int, row)) for row in rows if row[0] == "1" and row[2] == "0"]
    first, *reads = matches
    w = entry["writer"]
    require((w["request"], w["pid"], w["row"], w["round_trip_ns"]) ==
            (first[1] + 1, first[3], first[4], first[8] - first[5]), "Writer did not match guest")
    require(len(entry["reads"]) == len(reads) == 909 and
            (entry["correct_reads"], entry["wrong_reads"]) == (908, 1), "Wrong number of QNX reads")
    for row, read in zip(reads, entry["reads"]):
        require((row[3], row[4]) == (w["pid"], w["row"]) and
                (read["request"], read["round_trip_ns"], read["since_writer_reply_ns"]) ==
                (row[1] + 1, row[8] - row[5], row[6] - first[7]), "Read timing or binding differs")
        require(read["correct"] == (row[1] != 9999) == (read["expected_waveform"] == w["waveform"]),
                "Unexpected failing read or waveform")


def reducer_check(page, out, node):
    """Compare a QNX guest transcript, the Python reference and the offline browser."""
    target = out / "reducer"
    replay = ROOT / "tools/replay_cache.mjs"
    receipt = ROOT / "evidence/qnx-cache-10k.json"
    control = ROOT / "evidence/qnx-cache.json"

    def run(code, *args):
        command = [node, str(replay), *map(str, args)]
        job = subprocess.run(command, capture_output=True, encoding="utf-8")
        require(job.returncode == code, job.stderr or job.stdout)

    def pick(key):
        page.locator(f'#rd-keys [data-key="{key}"]').click()

    with tempfile.TemporaryDirectory() as scratch:
        temp = Path(scratch)
        full = temp / "full.json"
        entry = temp / "entry.json"
        run(0, "--follow", receipt, "--at", 10000, "--key", "time", "--out", entry)
        expected_entry = entry.read_bytes()
        check_entry_file(expected_entry, receipt)
        run(0, "--verify", receipt, "--key", "text", "--readouts", full)
        run(0, "--suite", full, "--key", "text", "--out", target)
        require(sorted(p.name for p in target.iterdir()) == ["01-heart.json", "02-lungs.json"],
                "Wrong number of reduced cases")
        run(0, "--verify", control, "--trace", target / "cache.trace.json")
        for path in (receipt, control, ROOT / "tools/qnx_cache.sql"):
            shutil.copyfile(path, target / path.name)
        for case, key, code in (("01-heart", "text", 1), ("01-heart", "time", 0),
                                ("02-lungs", "time", 1), ("02-lungs", "identity", 0)):
            name = f"{case[3:]}-{key}"
            requests = target / (case + ".json")
            host, expected = temp / (name + ".json"), temp / (name + "-guest.json")
            run(code, "--replay", requests, "--key", key, "--junit", target / (name + ".xml"),
                "--readouts", expected)
            subprocess.run([sys.executable, str(EXAMPLE), "--requests", str(requests),
                            "--key", key, "--out", str(host)], check=True)
            require(json.loads(host.read_bytes()) == json.loads(expected.read_bytes()), name + " cache differs")
            job = subprocess.run([node, str(CHECK), "--observed", str(host), "--junit", str(temp / (name + ".xml"))],
                                 capture_output=True, encoding="utf-8")
            require(job.returncode == code and (temp / (name + ".xml")).read_bytes() ==
                    (target / (name + ".xml")).read_bytes(), name + " Python and Node JUnit differ")

    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(LAB.as_uri()+"#test=reduce&inspect=10000")
    loc = page.locator
    expect(loc("#rd-heading")).to_have_text("10,000 → 2 requests", timeout=15000)
    expect(loc("#rd-counts b")).to_have_text(["909", "1", "0"])
    expect(loc("#rd-finding")).to_have_text("Fail · Wrong worker")
    expect(loc("#rd-binding")).to_contain_text("Reused #1 · PID 42598504")
    expect(loc("#rd-stage #lungs-scene canvas:visible").first).to_be_visible()
    loc("#rd-zoom").click()
    expect(loc("#rd-axis")).to_contain_text("#9,980 – #10,000")
    expect(loc("#rd-split span")).to_have_text(["Delivery 696 ns", "Service 51 ns", "Return 893 ns"])
    expect(loc("#rd-log")).to_have_text("Log")
    loc("#rd-log").click()
    expect(loc("#rd-log")).to_have_text("Linear")
    expect(loc("#rd-reads")).to_have_text("908 correct · 1 wrong")
    expect(loc("#rd-place")).to_have_text("Read 909 / 909")
    expect(loc("#rd-after")).to_be_disabled()
    require(download(page, "#rd-entry") == expected_entry, "QNX entry differs from CLI")
    loc("#rd-writer").click()
    expect(loc("#rd-axis")).to_contain_text("#1 – #21")
    expect(loc("#rd-place")).to_have_text("Write")
    expect(loc("#rd-binding")).to_contain_text("Pass · Wrote cache")
    expect(loc("#rd-before")).to_be_disabled()
    expect(loc("#rd-replay-label")).to_have_text("Cold replay · #1 → #10,000")
    expect(loc("#rd-finding")).to_have_text("Fail · Wrong worker")
    loc("#rd-after").click()
    expect(loc("#rd-seek")).to_have_value("12")
    expect(loc("#rd-place")).to_have_text("Read 1 / 909")
    require(download(page, "#rd-entry") == expected_entry, "Writer and reader entries differ")
    # Reopen the reader from the bookmark in a fresh document. Verify the
    # selected call, scale and pinned reproduction independently of JS state.
    require("inspect=12" in page.url and "zoom=1" in page.url and "scale=linear" in page.url,
            "Entry navigation did not update the offline bookmark")
    page.reload()
    expect(loc("#rd-seek")).to_have_value("12")
    expect(loc("#rd-place")).to_have_text("Read 1 / 909")
    expect(loc("#rd-replay-label")).to_have_text("Cold replay · #1 → #10,000")
    loc("#rd-last").click()
    expect(loc("#rd-seek")).to_have_value("10000")
    expect(loc("#rd-log")).to_have_text("Linear")
    loc("#rd-before").click()
    expect(loc("#rd-seek")).to_have_value("9989")
    expect(loc("#rd-binding")).to_contain_text("Pass")
    loc("#rd-after").click()
    expect(loc("#rd-axis")).to_contain_text("#9,980 – #10,000")
    loc("#rd-slowest").click()
    expect(loc("#rd-reads")).to_have_text("No reads")
    expect(loc("#rd-last")).to_be_hidden()
    expect(loc("#rd-binding")).to_contain_text("Pass")
    expect(loc("#rd-selected")).to_contain_text("#9,818")
    expect(loc("#rd-axis")).to_contain_text("#9,808 – #9,828")
    loc("#rd-next").click()
    expect(loc("#rd-seek")).to_have_value("10000")
    loc("#rd-zoom").click()
    expect(loc("#rd-split")).to_be_hidden()
    for item in (0, 1):
        loc(f'#rd-tests [data-trial="{item}"]').click()
        expect(loc("#rd-finding")).to_contain_text("Pass")
        single = ElementTree.fromstring(download(page, "#rd-xml"))
        require(len(single.findall("testcase")) == 1 and not single.findall(".//failure"), "Cold control failed")
    loc('#rd-tests [data-trial="2"]').click()
    require(download(page, "#rd-save") == (target / "02-lungs.json").read_bytes(), "Lung input differs")
    require(download(page, "#rd-receipt") == receipt.read_bytes().replace(b"\r\n", b"\n"), "Wrong stress receipt")
    require(download(page, "#rd-xml") == (target / "lungs-time.xml").read_bytes(), "Lung failure differs")
    loc("#rd-fix").click()
    expect(loc("#rd-finding")).to_contain_text("Pass")
    expect(loc("#rd-reads")).to_have_text("No reads")
    expect(loc("#rd-writer")).to_have_text("Writer #10,000")
    require(download(page, "#rd-xml") == (target / "lungs-identity.xml").read_bytes(), "Identity fix differs")
    pick("text")
    expect(loc("#rd-pairs button")).to_have_text(["Heart × 908", "Lungs × 1"])
    loc("#rd-pairs button").first.click()
    expect(loc("#rd-finding")).to_have_text("Fail · Wrong sample row")
    require(download(page, "#rd-save") == (target / "01-heart.json").read_bytes(), "Heart input differs")
    require(download(page, "#rd-xml") == (target / "heart-text.xml").read_bytes(), "Heart failure differs")
    pick("time")
    require(download(page, "#rd-xml") == (target / "heart-time.xml").read_bytes(), "Time fix differs")
    loc('#rd-cases [data-case="brain"]').click()
    expect(loc("#rd-heading")).to_have_text("48 → 2 requests")
    expect(loc("#rd-stage #brain-scene canvas:visible").first).to_be_visible()
    require(download(page, "#rd-trace") == (target / "cache.trace.json").read_bytes(), "QNX trace differs")
    loc("#rd-close").click()
    loc("#case-file").set_input_files(target / "02-lungs.json")
    expect(loc("#rd-heading")).to_have_text("Two-request replay")
    expect(loc("#rd-finding")).to_have_text("Fail · Wrong worker")
    page.set_viewport_size({"width": 320, "height": 680})
    require(loc("#reduce").evaluate("el => el.scrollWidth <= el.clientWidth"), "Reducer overflows")
    print("\n### Reduce a QNX cache failure\n")
    print("Followed writer 1 through 909 reads. The browser and CLI match all recorded intervals. "
          "Request 10,000 is the only wrong read of that entry.\n")
    print("Matched 30,000 stress calls and 192 control calls. Two cold tests cover all 909 text collisions. "
          "Each request passes on its own. The 209-byte lung example still fails with a timestamp and "
          "passes with sample identity. Open the JSON files in trace/reducer from Organ replay.")


def cache_map_check(page, out, node):
    """The compact sweep and a new two-request QNX process share one failing input."""
    folder = out / "map"
    folder.mkdir()
    for name in ("qnx-cache-map.json", "qnx-cache-brain.json"):
        shutil.copyfile(ROOT / "evidence" / name, folder / name)
    for widget, key, code in (("all", "text", 1), ("all", "time", 1), ("all", "identity", 0),
                              ("brain", "time", 1), ("brain", "identity", 0)):
        xml = folder / (widget + "-" + key + ".xml")
        args = [node, str(ROOT / "tools/check_cache_map.mjs"), "--key", key, "--junit", str(xml)]
        if widget == "brain":
            args.extend(["--widget", widget])
            if key == "time":
                args.extend(["--first-failure", str(folder / "brain.json")])
        job = subprocess.run(args, capture_output=True, encoding="utf-8")
        require(job.returncode == code, job.stderr or job.stdout)
        results = ElementTree.parse(xml).getroot()
        require(len(results.findall("testcase")) == (3 if widget == "all" else 1)
                and bool(results.findall(".//failure")) == bool(code), "Wrong pair map JUnit")
    page.set_viewport_size({"width": 1366, "height": 768})
    page.goto(LAB.as_uri() + "#test=map")
    loc = page.locator
    expect(loc("#cm-heading")).to_have_text("178,084 brain pairs", timeout=15000)
    expect(loc("#cm-keys b")).to_have_text(["1,854", "4", "0"])
    expect(loc("#cm-finding")).to_have_text("Fail · Wrong worker")
    expect(loc("#cm-batch")).to_contain_text("Batch 67 · pair 3,115")
    expect(loc("#cm-stage #brain-scene canvas:visible").first).to_be_visible()
    require(download(page, "#cm-file") == (folder / "qnx-cache-map.json").read_bytes().replace(b"\r\n", b"\n"),
            "Pair map export differs")
    require(download(page, "#cm-xml") == (folder / "brain-time.xml").read_bytes(), "Map gate differs")
    require(download(page, "#cm-save") == (folder / "brain.json").read_bytes(), "Brain requests differ")
    loc("#cm-design").click()
    expect(loc("#kl-result")).to_have_text("Wrong worker", timeout=15000)
    loc("#kl-close").click()
    expect(loc("#cm-stage #brain-scene canvas:visible").first).to_be_visible()
    loc("#cm-open").click()
    expect(loc("#rd-finding")).to_have_text("Fail · Wrong worker")
    require(download(page, "#rd-receipt") == (folder / "qnx-cache-brain.json").read_bytes().replace(b"\r\n", b"\n"),
            "Independent QNX pair capture differs")
    loc("#rd-design").click()
    expect(loc("#kl-result")).to_have_text("Wrong worker")
    loc("#kl-fix").click()
    expect(loc("#kl-result")).to_have_text("Correct sample")
    loc("#kl-close").click()
    expect(loc("#rd-stage #brain-scene canvas:visible").first).to_be_visible()
    expect(loc("#rd-finding")).to_have_text("Fail · Wrong worker")
    loc("#rd-close").click()
    loc("#cm-next").click()
    expect(loc("#cm-position")).to_contain_text("756 ms")
    loc("#cm-swap").click()
    expect(loc("#cm-position")).to_have_text("low 756 ms → high 756 ms")
    loc('#cm-keys [data-key="identity"]').click()
    expect(loc("#cm-finding")).to_contain_text("Pass")
    require(download(page, "#cm-xml") == (folder / "brain-identity.xml").read_bytes(), "Fixed gate differs")
    loc('#cm-widgets [data-widget="lungs"]').click()
    expect(loc("#cm-keys b")).to_have_text(["7,342", "502", "0"])
    loc('#cm-widgets [data-widget="heart"]').click()
    expect(loc("#cm-keys b")).to_have_text(["64", "0", "0"])
    loc("#cm-close").click()
    page.set_viewport_size({"width": 320, "height": 690})
    loc("#case-file").set_input_files(folder / "qnx-cache-map.json")
    expect(loc("#cm-origin")).to_contain_text("Local · 474,609", timeout=15000)
    require(loc("#cache-map").evaluate("el => el.scrollWidth <= el.clientWidth"), "Pair map overflows")
    print("\n### All ordered pairs in the five QNX signal windows\n")
    print("The browser and CLI matched 474,609 pair records. "
          "Text gives 9,260 incorrect bindings. Adding time leaves 506. Sample identity passes all pairs. "
          "A separate QNX process reproduced the first brain collision at 344 ms.")


def keylab_check(browser, out, node):
    """Compare browser exports, the host CLI, and actual standalone Node test results."""
    folder = out / "keylab"
    folder.mkdir()
    for name in ("qnx-keylab.json", "qnx-keylab-repeat.json"):
        shutil.copyfile(ROOT / "evidence" / name, folder / name)

    page = browser.new_page(offline=True, accept_downloads=True, reduced_motion="reduce",
                            viewport={"width": 1366, "height": 768})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: errors.append(r.url[:120]) if r.url.startswith(("http:", "https:")) else None)
    page.set_default_timeout(20000)
    page.goto(LAB.as_uri() + "#test=keylab")
    loc = page.locator
    expect(loc("#kl-expanded")).to_have_text("1,848 wrong", timeout=15000)
    expect(loc("#kl-original")).to_have_text("0 wrong")
    expect(loc("#kl-stage #lungs-scene canvas:visible").first).to_be_visible()
    expect(loc("#kl-bound")).to_have_text("299.1 mL")
    expect(loc("#kl-target")).to_have_text("143.9 mL")

    shutil.copyfile(ROOT / "tools/qnx_keylab.sql", folder / "qnx_keylab.sql")
    trace = folder / "keylab.trace.json"
    with tempfile.TemporaryDirectory() as temp:
        for name, fields, code in (("pid-time", "pid,time_ms", 1), ("identity", "pid,waveform,index", 0)):
            if not code:
                loc("#kl-fix").click()
                expect(loc("#kl-expanded")).to_have_text("0 wrong")
                expect(loc("#kl-bound")).to_have_text("143.9 mL")
            js, xml = folder / (name + ".test.mjs"), folder / (name + ".xml")
            full = folder / (name + ".all.test.mjs")
            args = [node, str(ROOT / "tools/check_keylab.mjs"), "--fields", fields,
                    "--test", str(js), "--full-test", str(full), "--junit", str(xml)]
            if code:
                args.extend(["--trace", str(trace)])
            job = subprocess.run(args, capture_output=True, encoding="utf-8")
            require(job.returncode == code, job.stderr or job.stdout)
            require(download(page, "#kl-save") == js.read_bytes(), "Different standalone test")
            require(download(page, "#kl-xml") == xml.read_bytes(), "Different Key lab JUnit")
            run = subprocess.run([node, "--test", "--test-reporter=tap", js.name],
                                 cwd=folder, capture_output=True, encoding="utf-8")
            require(run.returncode == code and "# tests 4" in run.stdout and f"# fail {code}" in run.stdout,
                    run.stdout or run.stderr)
            loc('#kl-tabs [data-view="proof"]').click()
            require(download(page, "#kl-full") == full.read_bytes(), "Different complete suite")
            all_rows = subprocess.run([node, "--test", "--test-reporter=tap", full.name],
                                      cwd=folder, capture_output=True, encoding="utf-8")
            require(all_rows.returncode == code and "# tests 6" in all_rows.stdout
                    and f"# fail {2*code}" in all_rows.stdout, all_rows.stdout or all_rows.stderr)
            if code:
                links = [s.strip() for s in all_rows.stdout.splitlines() if s.strip().startswith("https://")]
                require(len(links) == 2 and links[0].endswith("pair=replay.423.925")
                        and links[1].endswith("pair=replay.1427.1849"), "Missing the first failing sample pairs")
            loc('#kl-tabs [data-view="replay"]').click()
        loc('#kl-tabs [data-view="timing"]').click()
        expect(loc("#kl-number")).to_have_text("#979")
        loc("#kl-slowest").click()
        expect(loc("#kl-duration")).to_have_text("971.489 µs")
        require(download(page, "#kl-export-timing") == trace.read_bytes(), "Different QNX timing export")
        repeat = Path(temp) / "repeat.trace.json"
        subprocess.run([node, str(ROOT / "tools/check_keylab.mjs"), "--fields", "pid,waveform,index",
                        "--receipt", str(folder / "qnx-keylab-repeat.json"), "--trace", str(repeat)],
                       capture_output=True, check=True)
        loc('#kl-captures [data-run="1"]').click()
        require(download(page, "#kl-export-timing") == repeat.read_bytes(), "Different repeat timing export")
        shutil.copyfile(repeat, folder / "keylab-repeat.trace.json")
    loc("#kl-slowest").click()
    expect(loc("#kl-number")).to_have_text("#989")
    expect(loc("#kl-duration")).to_have_text("645.683 µs")
    loc('#kl-tabs [data-view="proof"]').click()
    require(download(page, "#kl-receipt") == (folder / "qnx-keylab-repeat.json").read_bytes(), "Different run")
    loc('#kl-tabs [data-view="matrix"]').click()
    expect(loc('#kl-grid button[data-pass="true"]')).to_have_count(6)
    loc('#kl-scope [data-scope="recorded"]').click()
    expect(loc('#kl-grid button[data-pass="true"]')).to_have_count(18)
    loc('#kl-grid button[data-key="0"]').click()
    page.set_viewport_size({"width": 320, "height": 650})
    require(loc("#keylab").evaluate("el => el.scrollWidth <= el.clientWidth"), "Key matrix overflows")
    loc("#kl-collision").click()
    expect(loc("#kl-pair-title")).to_have_text("Heart · Compare samples")
    require(loc("#keylab").evaluate("el => el.scrollWidth <= el.clientWidth"), "Collision replay overflows")
    loc("#kl-exit-pair").click()
    loc('#kl-tabs [data-view="proof"]').click()
    loc("#kl-wrap").click()
    expect(loc("#kl-pair-side")).to_contain_text("512 ms")
    loc("#kl-left").click()
    expect(loc("#kl-pair-side")).to_contain_text("0 ms")
    page.set_viewport_size({"width": 1366, "height": 768})
    for link, widget in zip(links, ("Lungs", "Brain")):
        # Open the exact exported link parameters on the disconnected host.
        page.goto(LAB.as_uri() + "#" + link.split("?", 1)[1])
        expect(loc("#kl-pair-title")).to_have_text(widget + " · Compare samples", timeout=15000)
        expect(loc("#kl-pair-stage canvas:visible").first).to_be_visible()
        loc("#kl-left").click()
        expect(loc("#kl-left")).to_have_attribute("aria-pressed", "true")
    loc("#kl-close").click()
    loc("#case-file").set_input_files(folder / "qnx-keylab.json")
    expect(loc("#kl-origin")).to_have_text("Unpinned local capture", timeout=15000)
    expect(loc("#kl-copy")).to_be_hidden()
    page.close()
    require(not errors, str(errors))
    print("\n### Cache keys on two QNX workers\n")
    print("Two QNX captures agree on all 32 keys. PID and time miss 1,848 replay pairs. "
          "Adding waveform identity fixes this recording. The exported Node tests, JUnit and CLI agree. "
          "The trace/keylab directory includes the failing PID + time example and passing sample identity.")


def order_check(browser, out, node):
    """Round-trip a real generated renderer on the disconnected host."""
    folder = out / "orders"
    folder.mkdir()
    for name in ("qnx-order.json", "qnx-order-repeat.json", "qnx-renderers.json", "qnx-frame-diff.json", "qnx-patch.json", "qnx-rollover.json"):
        shutil.copyfile(ROOT / "evidence" / name, folder / name)
    shutil.copyfile(ROOT / "tools/qnx_order.sql", folder / "qnx_order.sql")
    page = browser.new_page(offline=True, accept_downloads=True, reduced_motion="reduce",
                            viewport={"width": 1366, "height": 768})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: errors.append(r.url[:120]) if r.url.startswith(("http:", "https:")) else None)
    page.set_default_timeout(20000)
    page.goto(LAB.as_uri() + "#test=order")
    loc = page.locator

    def tab(name):
        loc(f'#or-tabs [data-tab="{name}"]').click()

    def run(args, code=0):
        job = subprocess.run([node, *map(str, args)], capture_output=True, encoding="utf-8")
        require(job.returncode == code, job.stderr or job.stdout)
        return job.stdout

    expect(loc("#or-state")).to_have_text("The lungs went backwards", timeout=15000)
    expect(loc('#or-models [data-frame="B"]')).to_have_count(2)
    for key in ("heart", "lungs", "brain"):
        expect(loc(f"#or-models #{key}-scene canvas:visible").first).to_be_visible()
    expect(loc("#or-models .or-values b").nth(1)).to_have_text("299.1 mL")
    loc("#or-back").click()
    expect(loc("#or-models .or-values b").nth(1)).to_have_text("143.9 mL")
    loc("#or-forward").click()
    loc("#or-swap").click()
    expect(loc("#or-number")).to_have_value("35")
    expect(loc("#or-state")).to_have_text("Frame B is visible now")
    loc("#or-swap").click()
    tab("map")
    expect(loc("#or-other")).to_have_text("#35 · Pass")
    expect(loc("#or-command")).to_have_text("node renderer.test.mjs --focus stale 36 35")
    loc("#or-chart").press("ArrowLeft")
    expect(loc("#or-summary")).to_have_text("#35 · Pass")
    loc("#or-example").click()

    cli = ROOT / "tools/check_order.mjs"
    trace = folder / "order.trace.json"
    with tempfile.TemporaryDirectory() as tmp:
        for policy, code, failures in (("arrival", 1, 720), ("versioned", 0, 0)):
            if not code:
                loc("#or-fix").click()
                expect(loc("#or-state")).to_have_text("One complete frame")
            test, xml = folder / (policy + ".test.mjs"), folder / (policy + ".xml")
            frames = Path(tmp) / (policy + ".json")
            source = folder / (policy + ".c")
            cmd = [cli, "--policy", policy, "--test", test, "--c-test", source,
                   "--junit", xml, "--save", frames]
            if code:
                cmd += ["--trace", trace, "--csv", folder / "arrival.csv"]
            run(cmd, code)
            require(ElementTree.parse(xml).getroot().get("failures") == str(failures), "Wrong order count")
            require(download(page, "#or-test") == test.read_bytes(), "Different renderer test")
            require(download(page, "#or-junit") == xml.read_bytes(), "Different JUnit")
            tab("host")
            loc("#or-driver [data-driver=c]").click()
            expect(loc("#or-test")).to_have_text("Save C test")
            require(download(page, "#or-test") == source.read_bytes(), "Different C/C++ test")
            tab("map")
            expect(loc("#or-command")).to_contain_text("./renderer --focus")
            tab("host")
            loc("#or-driver [data-driver=node]").click()
            expect(loc("#or-test")).to_have_text("Save Node test")
            require(download(page, "#or-frames") == frames.read_bytes(), "Different display histories")
            observed = folder / "frames.json" if not code else Path(tmp) / "host.json"
            run([test, "--save", observed], code)
            require(observed.read_bytes() == frames.read_bytes(), "Generated renderer disagrees with QNX")
            focus = run([test, "--focus", "stale", "36", "35"], code)
            if code:
                require("1/2 orders failed" in focus, "Expected a one-swap counterexample")
                require(download(page, "#or-csv") == (folder / "arrival.csv").read_bytes(), "Different CSV")
                tab("timing")
                require(download(page, "#or-trace") == trace.read_bytes(), "Different Perfetto export")
                loc("#or-runs button").last.click()
                expect(loc("#or-origin")).to_contain_text("Run 2")
                repeat = folder / "order-repeat.trace.json"
                run([cli, "--policy", "versioned", "--receipt", folder / "qnx-order-repeat.json", "--trace", repeat])
                require(download(page, "#or-trace") == repeat.read_bytes(), "Different repeat trace")
                loc("#or-runs button").first.click()
                expect(loc("#or-origin")).to_contain_text("Run 1")
            tab("replay")

        # The host deliberately holds a complete frame for one callback. The
        # four rules all pass, but comparison with C on QNX must find it.
        tab("host")
        loc("#or-hold").click()
        expect(loc("#or-distance")).to_have_text("1 of 4,320 screens differs")
        expect(loc("#or-diverge")).to_contain_text("Replay #36")
        held = folder / "hold.json"
        held.write_bytes(download(page, "#or-frames"))
        rules, comparison = folder / "hold-rules.xml", folder / "hold-comparison.xml"
        run([cli, "--observed", held, "--junit", rules])
        result = run([cli, "--observed", held, "--against", "versioned", "--junit", comparison], 1)
        require("order 36 step 5 | host AAA | QNX BBB" in result, "Wrong screen difference")
        require(ElementTree.parse(rules).getroot().get("failures") == "0" and
                ElementTree.parse(comparison).getroot().get("failures") == "1", "Wrong reference failures")
        require(download(page, "#or-junit") == rules.read_bytes(), "Different four-rule result")
        loc("#or-details").click()
        require(download(page, "#or-ref-code") == (folder / "versioned.c").read_bytes(), "Wrong source")
        require(download(page, "#or-ref-proof") == (folder / "qnx-renderers.json").read_bytes(), "Wrong proof")
        require(download(page, "#or-ref-frames") == (folder / "frames.json").read_bytes(), "Wrong screens")
        require(download(page, "#or-ref-junit") == comparison.read_bytes(), "Different comparison JUnit")
        loc("#or-baseline").select_option("batch")
        expect(loc("#or-stdout")).to_contain_text("360/720 pass")
        loc("#or-baseline").select_option("versioned")
        loc("#or-diverge").click()
        expect(loc("#or-state")).to_have_text("One update behind")
        expect(loc("#or-progress")).to_have_text("5 / 6")
        loc("#or-compare").click()
        expect(loc("#od-state")).to_have_text("Reply 5 differs")
        expect(loc("#od-gap")).to_contain_text("+155.2 mL")
        expect(loc("#od-pair .organ:visible canvas:visible")).to_have_count(2)
        expect(loc("#od-rows button").nth(4)).to_have_attribute("aria-pressed", "true")
        require(download(page, "#or-junit") == comparison.read_bytes(), "Wrong frame diff JUnit")
        prefix = folder / "hold-repro.c"
        run([cli, "--scenario", "hold", "--repro", prefix], 1)
        require(download(page, "#od-save") == prefix.read_bytes(), "Wrong five-reply program")
        loc("#od-show").click()
        expect(loc("#od-output")).to_contain_text("AAA vs BBB | DIFF")
        loc("#od-checks button").last.click()
        expect(loc("#od-output")).to_contain_text("BBB vs BBB | match")
        require(download(page, "#od-record") == (folder / "qnx-frame-diff.json").read_bytes(), "Wrong QNX checks")
        loc("#od-show").click()
        loc("#od-inspect").click()
        expect(loc("#od-binding")).to_contain_text("lungs/symmetric")
        expect(loc("#od-binding")).to_contain_text("lungs/obstructed")
        expect(loc("#od-binding")).to_contain_text("Initial A")
        loc("#od-inspect").click()
        loc("#od-next").click()
        expect(loc("#od-state")).to_have_text("Back in sync")
        expect(loc("#od-gap")).to_have_text("Δ 0.0 mL")
        loc("#od-first").click()
        loc("#od-chart").press("ArrowRight")
        expect(loc("#od-cursor")).to_contain_text("560 ms")
        loc("#od-return").click()
        for organ, delta in (("heart", "-4 ms"), ("brain", "+0.02190 mmHg"), ("lungs", "+155.2 mL")):
            loc(f"#od-panels [data-organ={organ}]").click()
            expect(loc("#od-gap")).to_contain_text(delta)
            if organ == "heart":
                loc("#od-zoom").click()
                expect(loc("#od-chart")).to_have_attribute("aria-valuemin", "388")
                loc("#od-zoom").click()
            if organ == "brain":
                loc("#od-plane input").press("ArrowLeft")
                expect(loc("#od-plane")).to_contain_text("14 mm")
        tab("replay")
        loc("#or-fix").click()
        expect(loc("#or-models")).to_contain_text("143.9")
        loc("#or-fix").click()
        loc("#or-forward").click()
        expect(loc("#or-state")).to_have_text("Back in sync")
        tab("host")
        loc("#or-hold").click()
        expect(loc("#or-hold")).to_have_text("Delay one update")
        loc("#or-file").set_input_files(folder / "frames.json")
        expect(loc('#or-policies [data-policy="observed"]')).to_contain_text("720 / 720 pass")
        expect(loc("#or-copy")).to_be_hidden()
        mutant = Path(tmp) / "mutant.test.mjs"
        src = (folder / "versioned.test.mjs").read_text(encoding="utf-8")
        mutant.write_text(src.replace(" && revision > screen[0]", ""), encoding="utf-8")
        failed, xml = Path(tmp) / "mutant.json", Path(tmp) / "mutant.xml"
        run([mutant, "--save", failed], 1)
        run([cli, "--observed", failed, "--junit", xml], 1)
        loc("#or-file").set_input_files(failed)
        expect(loc("#or-state")).to_have_text("The whole screen went backwards")
        expect(loc('#or-policies [data-policy="observed"]')).to_contain_text("360 / 720 pass")
        require(download(page, "#or-junit") == xml.read_bytes(), "Different host failures")
        page.set_viewport_size({"width": 320, "height": 640})
        for name in ("replay", "diff", "map", "timing", "host"):
            tab(name)
            require(loc("#reply-order").evaluate("d => d.scrollWidth <= d.clientWidth"), "Order view overflows")
        loc("#or-close").click()
        loc("#case-file").set_input_files(folder / "frames.json")
        expect(loc("#or-state")).to_have_text("One complete frame")

        loc("#or-close").click()
        page.set_viewport_size({"width": 1366, "height": 768})
        loc("#or-launch").click()
        expect(loc("#or-state")).to_have_text("The lungs went backwards")
        tab("patch")
        expect(loc("#op-all")).to_have_text("3,960 / 4,320")
        expect(loc("#op-groups i[data-bad=true]")).to_have_count(360)
        expect(loc("#op-host")).to_have_text("299.1 mL")
        expect(loc("#op-target")).to_have_text("143.9 mL")
        loc("#op-swap").click()
        expect(loc("#or-number")).to_have_value("35")
        loc("#op-swap").click()
        expect(loc("#or-number")).to_have_value("36")
        loc("#op-toggle").click()
        expect(loc("#op-all")).to_have_text("4,320 / 4,320")
        expect(loc("#op-host")).to_have_text("143.9 mL")
        loc("#op-input").click()
        expect(loc("#or-calls button").last).to_have_attribute("aria-pressed", "true")
        tab("patch")
        compare = ROOT / "tools/compare_frames.mjs"
        archive = folder / "revision-guard.zip"
        run([compare, "--kit", archive])
        require(download(page, "#op-kit") == archive.read_bytes(), "The GUI and CLI patch kits differ")
        loc("#op-equal").click()
        expect(loc("#op-pattern")).to_contain_text("36 and 34")
        expect(loc("#op-fixed")).to_have_text("1")
        expect(loc("#op-regressed")).to_have_text("1")
        loc("#op-to-fixed").click()
        expect(loc("#or-number")).to_have_value("36")
        loc("#op-to-regressed").click()
        expect(loc("#or-number")).to_have_value("34")
        loc("#op-evidence summary").click()
        require(download(page, "#op-record") == (folder / "qnx-patch.json").read_bytes(), "Wrong patch proof")
        shifted = folder / "shifted-paint.zip"
        run([compare, "--scenario", "shift", "--kit", shifted], 1)
        require(download(page, "#op-kit") == shifted.read_bytes(), "Different swap cases")
        with ZipFile(shifted) as z:
            require(download(page, "#op-case") == z.read("swap-repro.c"), "Different C witness")
            loc("#op-files").click()
            for name, field in (("before", "left"), ("after", "right")):
                path = Path(tmp) / ("shift-" + name + ".json")
                path.write_bytes(z.read(name + ".json"))
                loc("#op-" + field).set_input_files(path)
            loc("#op-load").click()
            expect(loc("#or-copy")).to_be_hidden()
            expect(loc("#op-pattern")).to_contain_text("36 and 34")
            require(download(page, "#or-junit") == z.read("after.xml"), "Different comparison JUnit")
        page.set_viewport_size({"width": 320, "height": 640})
        require(loc("#reply-order").evaluate("d => d.scrollWidth <= d.clientWidth"), "Patch lab overflows")
    page.close()
    require(not errors, str(errors))
    print("\n### Concurrent QNX clients\n")
    print("All 720 controlled orders verified twice. Each reply passes 0, complete frames pass 360, "
          "and complete frames with a revision check pass 720. The disconnected browser reproduced the "
          "360-order regression after removing the revision check. The browser and CLI produced identical "
          "C/C++ and Node source. The held update passes all 720 rule checks. Comparison against the "
          "recorded C program detects exactly one difference in 4,320 screens at order 36, reply 5. "
          "The browser and CLI exported the same five-reply C test. The QNX transcript covers the "
          "four-reply start, the delayed paint and the reference. Patch lab exported the same revision "
          "guard and adjacent-swap C test as the CLI. Tests and traces are in trace/orders.")


def watchdog_check(page, folder, node):
    """Replay three actual QNX recordings and compare both exports byte for byte."""
    loc = page.locator
    expect(loc("#wr-band-id")).to_have_text("Packet ID 00210")
    loc("#wr-flight").click()
    expect(loc("#wd-total")).to_have_text("48/64 passed", timeout=30000)
    expect(loc("#wd-play")).to_be_enabled(timeout=30000)
    loc("#wd-tour").click()
    loc("#wd-guide-play").click()
    loc("#wd-guide-time").focus()
    page.keyboard.press("End")
    expect(loc("#wd-guide-result")).to_have_text("60/64 passed")
    page.keyboard.press("Home")
    expect(loc("#wd-guide-result")).to_have_text("48/64 passed")
    page.keyboard.press("Escape")
    expect(loc("#wd-walk")).to_be_hidden()
    loc("#wd-next").click()
    expect(loc("#wd-total")).to_have_text("35/64 passed")
    loc("#wd-next").click()
    expect(loc("#wd-total")).to_have_text("64/64 passed")
    expect(loc("#wd-ms-36")).to_have_attribute("aria-pressed", "true")
    loc("#wd-next").click()
    expect(loc("#wd-b")).to_have_attribute("aria-pressed", "true")
    expect(loc("#wd-total")).to_have_text("64/64 passed")
    loc("#wd-next").click()
    expect(loc("#wd-total")).to_have_text("60/64 passed")
    expect(loc("#wd-run")).to_have_value("9")
    expect(loc("#wd-hold")).to_have_value("25")
    loc("#wd-next").click()
    expect(loc(".wt-cells")).to_have_count(1)
    expect(loc("#wt-chart")).to_contain_text("80.676 ms longer")
    loc("#wt-body").get_by_text("Compare all 64", exact=True).click()
    expect(loc(".wt-pair-grid button")).to_have_count(64)
    expect(loc(".wt-pair-grid .regressed")).to_have_count(4)
    loc('.wt-pair-grid button[aria-label*="request 31."]').click()
    expect(loc("#wt-chart")).to_contain_text("42.359 ms")
    loc('.wt-pair-grid button[aria-label*="request 35."]').click()
    expect(loc("#wt-chart")).to_contain_text("106.351 ms")
    loc(".wt-zoom-check").click()
    expect(loc("#tw-gap")).to_have_text("Checked 8.705 µs before close")
    expect(loc("#tw-records button")).to_have_count(3)
    expect(loc("#tw-clock")).to_have_text("+106.342180 ms")
    expect(loc("#tw-state")).to_have_text("Alert raised")
    loc("#tw-less").click()
    expect(loc("#tw-clock")).to_have_text("+106.342179 ms")
    expect(loc("#tw-view")).to_have_attribute("data-alert", "false")
    loc("#tw-right").click()
    expect(loc("#tw-state")).to_have_text("Closed")
    loc("#tw-less").click()
    expect(loc("#tw-state")).to_have_text("Alert raised")
    loc("#tw-frame").click()
    expect(loc("#wd-field")).to_have_attribute("data-status", "alarm")
    # Explore an independent, controlled retry while retaining the timer cursor.
    loc("#wd-race").click()
    expect(loc("#race-result")).to_have_text("Stale alert")
    expect(loc("#race-pass")).to_have_text("13 / 22")
    expect(loc('#race-matrix [data-pass="false"]')).to_have_count(9)
    loc("#race-flip").click()
    expect(loc("#race-id")).to_have_value("19")
    expect(loc("#race-result")).to_have_text("Pulse ignored")
    loc('#race-steps [data-left="3"]').click()
    expect(loc("#race-id")).to_have_value("16")
    sample = folder / "race.c"
    report = folder / "race.json"
    proc = subprocess.run([node, ROOT / "tools/check_race.mjs", "--guard", "pending",
                           "--order", "16", "--emit", sample, "--json", report],
                          cwd=ROOT, capture_output=True, encoding="utf-8", timeout=20)
    require(proc.returncode == 1, proc.stderr or proc.stdout)
    require(download(page, "#race-save") == sample.read_bytes(), "Pulse race C export mismatch.")
    loc("#race-proof").click()
    require(download(page, "#race-json") == report.read_bytes(), "Pulse race report mismatch.")
    loc("#race-proof").click()
    loc("#race-debug").click()
    expect(loc(".pd-active .pd-num")).to_have_text("33")
    expect(loc('.pd-cell[data-field="pulse"] b')).to_have_text("41")
    expect(loc('.pd-cell[data-field="active"] b')).to_have_text("42")
    loc("#pd-cpu").select_option("2")
    loc("#pd-break").click()
    loc("#pd-run").click()
    expect(loc("#pd-count")).to_have_text("6 / 7")
    loc("#pd-rewind").click()
    expect(loc("#pd-count")).to_have_text("4 / 7")
    case = folder / "pulse-16.zip"
    case.write_bytes(download(page, "#race-ide"))
    with ZipFile(case) as workspace:
        prefix = "ECG-Pulse-16/"
        require(workspace.read(prefix + "race-16-pending.c") == sample.read_bytes(), "Editor source mismatch.")
        configs = json.loads(workspace.read(prefix + ".vscode/launch.json"))["configurations"]
        require([c["guard"] for c in configs] == ["pending", "both"] and
                all(c["step"] == 4 and c["cpu"] == 2 and c["breakpoints"] == [33] for c in configs),
                "The editor did not inherit the recorded stop.")
        for line in workspace.read(prefix + "SHA256SUMS").decode().splitlines():
            digest, name = line.split("  ", 1)
            require(hashlib.sha256(workspace.read(prefix + name)).hexdigest() == digest, name)
    loc("#race-debug").click()
    loc("#race-fix").click()
    expect(loc("#race-pass")).to_have_text("22 / 22")
    expect(loc("#race-kept")).to_have_text("9 / 9")
    expect(loc("#race-result")).to_have_text("Pulse ignored")
    loc("#race-next").click()
    loc("#race-next").click()
    expect(loc("#race-result")).to_have_text("Valid alert")
    loc("#wt-close").click()
    expect(loc("#wd-field")).to_have_attribute("data-status", "alarm")
    expect(loc("#wd-run")).to_have_value("9")
    loc("#wd-next").click()
    loc("#wt-body").get_by_text("Actual duration", exact=True).click()
    expect(loc(".wt-cells")).to_have_count(2)
    path = folder / "witness.json"
    delta = folder / "comparison.json"
    proc = subprocess.run([node, ROOT / "tools/check_watchdog.mjs", "--capture", "C", "--auto",
                           "--proof", path, "--compare-b", delta],
                          cwd=ROOT, capture_output=True, encoding="utf-8", timeout=20)
    require(proc.returncode == 1, proc.stderr or proc.stdout)
    require(download(page, '#wt-body button:has-text("Save both proofs")') == path.read_bytes(),
            "Browser and CLI disagree about the minimum witness.")
    require(download(page, '#wt-body button:has-text("Save comparison")') == delta.read_bytes(),
            "Browser and CLI disagree about paired QNX timings.")
    loc(".wt-cells").last.locator("button").first.click()
    expect(loc("#wd-ms-12")).to_have_attribute("aria-pressed", "true")
    loc("#wd-to-return").click()
    expect(loc("#wd-packet")).to_have_text("00280")
    loc("#wd-timer").click()
    expect(loc("#wt-body")).to_contain_text("Disarmed")
    loc("#wt-body").get_by_text("Name the fields", exact=True).click()
    expect(loc(".wt-columns .wt-active")).to_have_count(2)
    loc("#wt-source").set_input_files(ROOT / "native/timer_layout.c")
    expect(loc("#wt-body")).to_contain_text("ECG201")
    suggested = download(page, '#wt-body button:has-text("Save named copy")')
    receipt = json.loads((ROOT / "evidence/qnx-timer-layout.json").read_bytes())
    fixed = suggested.replace(b"\r\n", b"\n")
    require(hashlib.sha256(fixed).hexdigest() == receipt["runs"][1]["source_sha256"],
            "Browser rewrite differs from the recorded C source.")
    loc("#wt-evidence").click()
    loc("#wt-log").set_input_files(ROOT / "evidence/watchdog-c.txt")
    expect(loc("#wd-copy")).to_be_disabled()
    expect(loc("#wd-local")).to_have_attribute("aria-pressed", "true")
    loc("#wd-back").click()
    expect(loc("#wr-received")).to_have_text("210")


def wrist_check(page, folder, node):
    """Follow a changed QNX reply to its input in a disconnected browser."""
    kit = folder / "monitor.zip"
    job = subprocess.run([node, ROOT / "tools/check_wrist.mjs", "--ipc-kit", kit],
                         capture_output=True, encoding="utf-8", timeout=60)
    require(job.returncode == 1, job.stderr or job.stdout)
    loc = page.locator
    loc("#sn-wrist").click()
    expect(loc(".wr-cam[data-state=ready]")).to_have_count(3, timeout=25000)
    expect(loc("#wr-compare")).to_be_enabled(timeout=25000)
    expect(loc("#wr-received")).to_have_text("210")
    watchdog_check(page, folder, node)
    loc("#wr-ipc").click()
    expect(loc("#wr-ipc-missed")).to_have_text("210", timeout=25000)
    require(download(page, "#wr-ipc-save") == kit.read_bytes(), "IPC kit differs from CLI")
    with ZipFile(kit) as files:
        loc("#wr-ipc-explore").click()
        expect(loc("#wr-ipc-position")).to_have_text("Line 842 · Column 14")
        expect(loc("#wr-ipc-row mark")).to_have_text("0")
        require(download(page, "#wr-ipc-sarif") == files.read("difference.sarif"), "Reply locations differ")
        loc("#wr-ipc-seek").focus()
        page.keyboard.press("End")
        expect(loc("#wr-ipc-spot")).to_contain_text("4,196")
        loc("#wr-ipc-return").click()
        loc("#wr-ipc-clean").click()
        expect(loc("#wr-ipc-missed")).to_have_text("0")
        expect(loc("#wr-ipc-explore")).to_be_hidden()
        loc("#wr-ipc-faults").click()
        dump = files.read("without-sequence.txt").split(b"\n", 1)[1]
        loc("#wr-ipc-file").set_input_files({"name": "local.txt", "mimeType": "text/plain", "buffer": dump})
        expect(loc("#wr-ipc-message")).to_contain_text("230 changed")
        require(download(page, "#wr-ipc-xml") == files.read("difference.xml"), "Imported reply counts differ")
    loc("#wr-ipc-jump").click()
    expect(loc("#wr-ipc-position")).to_have_text("Line 841 · Column 14")
    loc("#wr-ipc-trace").click()
    expect(loc("#sw-location")).to_have_text("packets.txt:841:133")
    expect(loc("#sw-text mark")).to_have_text("210")
    loc("#sw-close").click()


def anatomy_check(browser, out, node):
    """Reopen the three host experiments without a network or a QNX target."""
    folder = out / "anatomy"
    folder.mkdir()
    errors = []

    def page_for(name, tool, args, code):
        page = browser.new_page(offline=True, accept_downloads=True, reduced_motion="reduce",
                                viewport={"width": 1366, "height": 768})
        page.set_default_timeout(25000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda r: errors.append(r.url[:120]) if r.url.startswith(("http:", "https:")) else None)
        target = folder / (name + ".html")
        job = subprocess.run([node, ROOT / "tools" / tool, *args, "--html", target, "--template", LAB],
                             capture_output=True, encoding="utf-8", timeout=60)
        require(job.returncode == code, job.stderr or job.stdout)
        page.goto(target.as_uri())
        return page

    counter = folder / "rollover.zip"
    page = page_for("Rollover", "check_rollover.mjs", ["--kit", counter], 1)
    loc = page.locator
    expect(loc("#ow-title")).to_have_text("Stuck on frame 255", timeout=25000)
    expect(loc("#ow-wrong")).to_contain_text("1,260 wrong screens")
    require(download(page, "#ow-kit") == counter.read_bytes(), "Rollover kits differ")
    loc("#ow-fix").click()
    expect(loc("#ow-passed")).to_contain_text("65,536 / 65,536")
    loc("#ow-break").click()
    expect(loc("#ow-total")).to_contain_text("184,320 / 184,320")
    expect(loc("#ow-passed")).to_contain_text("33,280 / 65,536")
    loc("#ow-expr").fill("delta >= 1 && delta <= 127")
    loc("#ow-test").click()
    expect(loc("#ow-scope")).to_have_text("Local model")
    expect(loc("#or-copy")).to_be_hidden()
    with ZipFile(counter) as files:
        loc("#ow-file").set_input_files({"name": "trace.txt", "mimeType": "text/plain",
                                        "buffer": files.read("trace.txt")})
    expect(loc("#ow-scope")).to_have_text("Local trace")
    expect(loc("#ow-wrong")).to_contain_text("1,260 wrong screens")
    page.close()

    clocks = folder / "clocks.zip"
    page = page_for("Body-replay", "check_clocks.mjs", ["--locked", "--kit", clocks], 1)
    loc = page.locator
    expect(loc("#bd-world")).to_have_attribute("data-ready", "yes", timeout=25000)
    expect(loc("#bd-badge")).to_have_text("Wrong row")
    expect(loc("#bd-lungs")).to_have_text("116.5")
    loc("#bd-proof").click()
    require(download(page, "#bd-package") == clocks.read_bytes(), "Clock experiment kits differ")
    loc("#bd-close").click()
    loc("#bd-fault").click()
    expect(loc("#bd-lungs")).to_have_text("235.7")
    loc("#bd-tour").click()
    expect(loc("#bd-guide")).to_contain_text("1 / 7")
    loc("#bd-tour").click()
    page.close()

    kit, unit = folder / "sensors.zip", folder / "packet.c"
    diagnostics = folder / "packet-issues.zip"
    page = page_for("Sensor-lab", "check_sensors.mjs",
                    ["--faults", "--guard", "replay", "--unit", unit, "--kit", kit,
                     "--diagnostic-kit", diagnostics], 1)
    loc = page.locator
    expect(loc("#sn-world")).to_have_attribute("data-ready", "yes", timeout=25000)
    expect(loc("#sn-diff-seq td")).to_have_text(["280", "210"])
    expect(loc("#sn-diff-label td")).to_have_text(["108.6", "108.6"])
    loc("#sn-diff-seq button").click()
    expect(loc("#sw-location")).to_have_text("packets.txt:841:133")
    expect(loc("#sw-text mark")).to_have_text("210")
    loc("#sw-origin").click()
    expect(loc("#sw-line")).to_have_value("631")
    expect(loc("#sw-state")).to_have_text("Match")
    loc("#sw-origin").click()
    loc("#sw-guard").click()
    expect(loc("#sg-missed")).to_have_text("239 / 535")
    loc("#sg-min").click()
    expect(loc("#sg-blind")).to_have_text("472,500")
    expect(loc("#sg-native")).to_contain_text("Verified C")
    require(download(page, "#sg-code") == unit.read_bytes(), "C unit tests differ")
    loc("#sg-strict").click()
    expect(loc("#sg-pass")).to_have_text("8 / 8")
    fixed = download(page, "#sg-code")
    loc("#sg-file").set_input_files(unit)
    expect(loc("#sg-pass")).to_have_text("5 / 8")
    loc("#sg-file").set_input_files({"name": "packet.c", "mimeType": "text/plain", "buffer": fixed})
    expect(loc("#sg-pass")).to_have_text("8 / 8")
    expect(loc("#sg-native")).to_contain_text("Verified C")
    loc("#sg-file").set_input_files({"name": "edited.c", "mimeType": "text/plain", "buffer": fixed + b"x"})
    expect(loc("#sg-import")).to_contain_text("Only the five")
    expect(loc("#sg-pass")).to_have_text("8 / 8")
    loc("#sg-close").click()
    loc("#sn-proof").click()
    require(download(page, "#sn-kit") == kit.read_bytes(), "Sensor regression kits differ")
    expect(loc("#sn-source")).to_contain_text("line 841 · column 133")
    require(download(page, "#sn-diagnostics") == diagnostics.read_bytes(), "Packet diagnostics differ")
    packets = download(page, "#sn-packets")
    loc("#sn-close").click()
    wrist_check(page, folder, node)
    loc("#sn-clean").click()
    expect(loc("#sn-failed")).to_have_text("0")
    loc("#sn-file").set_input_files({"name": "local.txt", "mimeType": "text/plain", "buffer": packets})
    expect(loc("#sn-caption")).to_contain_text("Local trace")
    expect(loc("#sn-failed")).to_have_text("535")
    expect(loc("#sn-share")).to_be_disabled()
    page.set_viewport_size({"width": 360, "height": 780})
    require(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Sensor lab overflows")
    page.close()
    require(not errors, str(errors))
    print("\n### Packet integrity and bounded counters\n")
    print("The disconnected browser reproduced seven injected incidents and verified the QNX output for "
          "the selected C unit test. GUI and Node exported identical sensor, clock, IPC and rollover kits. "
          "The IPC check traced a cleared wrist mask back to the stale sequence in packets.txt. "
          "Open the three self-contained reports in `trace/anatomy`.")


def wrist_trial_check(browser, page, width, errors):
    """Exercise the same C build, single-file export and all four outcomes offline."""
    loc = page.locator
    fix = loc("#sm-fix")
    expect(fix).to_be_in_viewport()
    fix.click()
    trial = loc("#sm-trial")
    expect(trial).to_have_attribute("data-rule", "packet", timeout=15000)
    expect(loc("#wt-engine")).to_have_text("C in WebAssembly")
    expect(loc("#wt-tag")).to_contain_text("#490")
    expect(loc("#wt-actual")).to_have_text("Show 98%")
    expect(loc("#wt-expected")).to_have_text("Hold")
    expect(loc("#wt-advance")).to_be_in_viewport()
    expect(loc("#wt-advance")).to_be_focused()
    page.keyboard.press("Enter")
    expect(loc("#wt-advance")).to_be_focused()
    expect(trial).to_have_attribute("data-rule", "latest")
    expect(trial).to_have_attribute("data-ms", "6732")
    expect(loc("#wt-total")).to_contain_text("3,294")
    expect(loc("#wt-result-key")).to_have_text("18 of 21 differ")
    expect(loc("#wt-actual")).to_have_text("Hold")
    expect(loc("#wt-expected")).to_have_text("Show 98%")
    loc("#wt-prev").click()
    expect(trial).to_have_attribute("data-ms", "6728")
    expect(loc("#wt-actual")).to_have_text("Show 98%")
    loc("#wt-first").click()
    expect(trial).to_have_attribute("data-ms", "96")
    if width == 1280:
        loc("#wt-evidence").click()
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            offline = folder / "Offline test.html"
            job = subprocess.run(["node", ROOT / "tools/check_wrist_trial.mjs", "--rule", "latest",
                                  "--c", "test.c", "--before-c", "before.c",
                                  "--junit", "test.xml", "--html", "case.html"],
                                 cwd=folder, capture_output=True, timeout=30)
            require(job.returncode == 1, "Latest wrist must fail on a valid sample")
            expect(loc("#wt-evidence")).to_be_in_viewport()
            require(download(page, "#wt-control") == (folder / "before.c").read_bytes(), "Different control")
            require(download(page, "#wt-c") == (folder / "test.c").read_bytes(), "Different C test")
            for button, filename in [("#wt-patch", "qnx-wrist-patch.json"), ("#wt-json", "qnx-wrist-trial.json")]:
                require(download(page, button) == (ROOT / "evidence" / filename).read_bytes(),
                        "Different recorded results for " + filename)
            require(download(page, "#wt-xml") == (folder / "test.xml").read_bytes(), "Different wrist JUnit")
            offline.write_bytes(download(page, "#wt-html"))
            require(offline.read_bytes() == (folder / "case.html").read_bytes(), "Different offline test")
            copy = browser.new_page(offline=True, reduced_motion="reduce")
            copy.on("pageerror", lambda exc: errors.append(str(exc)))
            copy.on("request", lambda r: errors.append(r.url[:80]) if r.url.startswith(("http:", "https:")) else None)
            copy.goto(offline.as_uri())
            expect(copy.locator("#sm-trial")).to_have_attribute("data-rule", "latest", timeout=30000)
            expect(copy.locator("#sm-trial")).to_have_attribute("data-ms", "96")
            expect(copy.locator("#wt-engine")).to_have_text("C in WebAssembly")
            expect(copy.locator("#wt-actual")).to_have_text("Hold")
            copy.locator("#wt-advance").click()
            copy.locator("#wt-advance").click()
            expect(copy.locator("#wt-state")).to_have_text("PASS")
            copy.locator("#wt-evidence").click()
            hook = copy.locator("#wt-file")
            hook.set_input_files({"name": "truncated.txt", "mimeType": "text/plain", "buffer": b"HOST 1 faults"})
            expect(copy.locator("#wt-error")).to_be_visible()
            run = json.loads((ROOT / "evidence" / "qnx-wrist-trial.json").read_bytes())["stdout"].split("\n", 2)[2]
            hook.set_input_files({"name": "run.txt", "mimeType": "text/plain", "buffer": run.encode("ascii")})
            expect(copy.locator("#sm-trial")).to_have_attribute("data-rule", "candidate")
            expect(copy.locator("#wt-state")).to_have_text("PASS")
            expect(copy.locator("#wt-share")).to_be_hidden()
            copy.locator("#wt-evidence").click()
            expect(copy.locator("#wt-source")).to_contain_text("QNX format")
            copy.locator("#wt-remove").click()
            expect(copy.locator("#wt-share")).to_be_visible()
            copy.close()
        loc("#wt-evidence").click()
    loc("#wt-advance").click()
    expect(trial).to_have_attribute("data-rule", "sample")
    expect(loc("#wt-total")).to_contain_text("21")
    expect(loc("#wt-why")).to_contain_text("1.296 s")
    loc("#wt-advance").click()
    expect(trial).to_have_attribute("data-rule", "linked")
    expect(loc("#wt-state")).to_have_text("PASS")
    expect(loc("#wt-actual")).to_have_text("Hold")
    loc("#wt-see").click()
    expect(loc("#wt-bad")).to_have_text("21 invalid ticks shown · Exit 1")
    expect(loc("#wt-good")).to_have_text("0 invalid ticks shown · Exit 0")
    expect(loc("#wt-after")).to_contain_text("captured_ok == 1")
    expect(loc("#wt-evidence")).to_be_in_viewport()
    loc("#wt-evidence").click()
    expect(loc("#wt-see")).to_be_focused()
    if width < 741:
        loc("#wt-map summary").click()
    loc("#wt-map-clean input").press("End")
    expect(trial).to_have_attribute("data-ms", "8316")
    expect(trial).to_have_attribute("data-mode", "clean")
    loc("#wt-ids button").last.click()
    expect(trial).to_have_attribute("data-ms", "8388")
    loc("#wt-seek").press("End")
    expect(trial).to_have_attribute("data-ms", "8396")
    require(trial.evaluate("node => node.scrollWidth <= node.clientWidth"), "Wrist test overflow")
    page.keyboard.press("Escape")
    expect(trial).to_be_hidden()
    expect(loc("#sm-app")).to_have_attribute("data-ms", "6720")


def build_review_check(page, width):
    """From the home screen, replay both examples and compare a real pair of CTest outputs."""
    loc = page.locator
    entry = loc("#sm-check-entry" if width > 840 else "#sm-check")
    expect(entry).to_be_in_viewport(ratio=.98)
    entry.click()
    expect(loc("#dv-bk-packet")).to_have_text("Packet #20000", timeout=15000)
    expect(loc("#dv-bk-error")).to_have_text("See trigger")
    loc("#dv-bk-error").click()
    expect(loc("#dv-bk-packet")).to_have_text("Packet #19998")
    expect(loc("#dv-bk-why")).to_contain_text("out of order")
    loc("#dv-bk-counter").click()
    expect(loc("#dv-bk-packet")).to_have_text("Packet #0", timeout=15000)
    expect(loc("#dv-bk-value-0")).to_have_text("#4294967295")
    expect(loc("#dv-bk-value-1")).to_have_text("#0")
    expect(loc("#dv-bk-grade-0")).to_have_text("4 errors")
    loc("#dv-bk-code-toggle").click()
    expect(loc("#dv-bk-new")).to_contain_text("uint32_t step")
    loc("#dv-bk-error").click()
    expect(loc("#dv-bk-line")).to_have_text("CSV line 6")
    loc("#dv-bk-limit").click()
    expect(loc("#dv-bk-value-1")).to_have_text("#19999", timeout=15000)
    expect(loc("#dv-bk-line")).to_have_text("CSV line 20001")
    loc("#dv-bk-isolate").click()
    expect(loc("#dv-bk-iso-verdict")).to_contain_text("stuck on #19999", timeout=15000)
    expect(loc("#dv-bk-iso-cell-0-2")).to_have_text("#20000")
    expect(loc("#dv-bk-iso-cell-1-2")).to_have_text("#19999")
    for index in range(3):
        keep = loc(f"#dv-bk-iso-keep-{index}")
        keep.click()
        expect(loc("#dv-bk-iso-verdict")).to_contain_text("passed on both platforms")
        expect(loc(f"#dv-bk-iso-decision-{index}")).to_have_text("Omitted")
        keep.click()
        expect(loc("#dv-bk-iso-verdict")).to_contain_text("stuck on #19999")
    loc("#dv-bk-iso-version").click()
    expect(loc("#dv-bk-iso-cell-1-2")).to_have_text("#20000")
    require(loc("#sm-delivery").evaluate("e => e.scrollWidth <= e.clientWidth"), "Isolation overflow")
    loc("#dv-bk-iso-version").click()
    loc("#dv-bk-iso-local").click()
    expect(loc("#dv-bk-iso-command")).to_contain_text("isolate_receiver.py --example")
    require(download(page, "#dv-bk-iso-download") == (ROOT / "evidence/receiver-ctest.zip").read_bytes(),
            "Local reducer archive does not match")
    loc("#dv-bk-iso-local").click()
    loc("#dv-bk-iso-back").click()
    loc("#dv-bk-prev").click()
    expect(loc("#dv-bk-packet")).to_have_text("Packet #19998")
    loc("#dv-bk-error").click()
    loc("#dv-bk-toggle").click()
    expect(loc("#dv-bk-value-1")).to_have_text("#20000", timeout=15000)
    expect(loc("#dv-bk-error")).to_be_hidden()
    require(loc("#sm-delivery").evaluate("e => e.scrollWidth <= e.clientWidth"), "Review overflow")
    loc("#dv-bk-validate").click()
    expect(loc("#dv-bk-fx-title")).to_contain_text("78 errors", timeout=20000)
    expect(loc("#dv-bk-fx-status")).to_contain_text("QNX shows #255")
    expect(loc("#dv-bk-fx-note")).to_contain_text("Source line 257")
    loc("#dv-bk-fx-jump").click()
    expect(loc("#dv-bk-fx-status")).to_contain_text("QNX shows #511")
    expect(loc("#dv-bk-fx-range")).to_have_value("512")
    loc("#dv-bk-fx-trace").click()
    expect(loc("#dv-bk-ip-path")).to_contain_text("got #512 and returned #511", timeout=30000)
    loc("#dv-bk-ip-b").click()
    expect(loc("#dv-bk-ip-b")).to_have_attribute("aria-pressed", "true")
    expect(loc("#dv-bk-ip-position")).to_have_text("512 / 20,000")
    require(loc("#sm-delivery").evaluate("e => e.scrollWidth <= e.clientWidth"), "QNX trace overflow")
    loc("#dv-bk-ip-compare").click()
    expect(loc("#dv-bk-tm-note")).to_contain_text("Trial fix #511", timeout=30000)
    expect(loc("#dv-bk-tm-note")).to_contain_text("Corrected #512")
    expect(loc("#dv-bk-ip-share")).to_be_visible()
    loc("#dv-bk-tm-max-0").click()
    expect(loc("#dv-bk-ip-range")).to_have_value("9529")
    expect(loc("#dv-bk-ip-explain")).to_contain_text("slowest trial reply was correct")
    loc("#dv-bk-ip-jump").click()
    expect(loc("#dv-bk-ip-range")).to_have_value("9728")
    loc("#dv-bk-ip-range").press("Home")
    loc("#dv-bk-ip-jump").click()
    expect(loc("#dv-bk-tm-detail-0")).to_contain_text("1.453 µs")
    loc("#dv-bk-ip-a").click()
    expect(loc("#dv-bk-tm-detail-0")).to_contain_text("1.451 µs")
    if width == 1280:
        rows = download(page, "#dv-bk-ip-csv").splitlines()
        require(len(rows) == 20001 and rows[256] == b"256,256,3000,256,255,256,581,151,719,612,60,795",
                "Wrong arrival or phase times in QNX CSV")
    loc("#dv-bk-ip-jump").click()
    require(loc("#sm-delivery").evaluate("e => e.scrollWidth <= e.clientWidth"), "Timing overflow")
    loc("#dv-bk-ip-compare").click()
    expect(loc("#dv-bk-ip-path")).to_contain_text("got #512 and returned #511")
    loc("#dv-bk-ip-back").click()
    expect(loc("#dv-bk-fx-range")).to_have_value("512")
    if width == 1280:
        with tempfile.TemporaryDirectory() as tmp:
            path, kit = Path(tmp) / "validation.html", Path(tmp) / "regression.zip"
            command = ["node", ROOT / "tools/check_fix.mjs", "--example", "trial", "--require-qnx",
                       "--html", path, "--zip", kit]
            rc = subprocess.run(command, capture_output=True, timeout=40)
            require(rc.returncode == 1, "Trial fix expected to fail only the full target check")
            require(download(page, "#dv-bk-fx-report") == path.read_bytes(), "Fix report differs from CLI")
            require(download(page, "#dv-bk-fx-kit") == kit.read_bytes(), "C boundary test differs from CLI")
    loc("#dv-bk-fx-switch").click()
    expect(loc("#dv-bk-fx-status")).to_contain_text("QNX shows #512", timeout=20000)
    expect(loc("#dv-bk-fx-changes")).to_contain_text("0 new")
    require(loc("#sm-delivery").evaluate("e => e.scrollWidth <= e.clientWidth"), "Fix validation overflow")
    loc("#dv-bk-fx-limit").click()
    expect(loc("#dv-bk-rp-detail")).to_contain_text("Packet #4955", timeout=20000)
    expect(loc("#dv-bk-rp-display")).to_contain_text("PASS")
    expect(loc("#dv-bk-rp-time")).to_contain_text("FAIL")
    require(loc("#sm-delivery").evaluate("e => e.scrollWidth <= e.clientWidth"), "Reply limit overflow")
    if width == 1280:
        with tempfile.TemporaryDirectory() as tmp:
            files = {"--reply-csv": "replies.csv", "--junit": "review.xml", "--html": "review.html",
                     "--markdown": "review.md", "--report": "review.json"}
            command = ["node", ROOT / "tools/check_fix.mjs", "--example", "guard", "--max-reply-us", "1000"]
            for flag, name in files.items():
                command.extend([flag, Path(tmp) / name])
            rc = subprocess.run(command, capture_output=True, timeout=40)
            require(rc.returncode == 1, "A reply missed 1 ms in the second recording")
            with ZipFile(BytesIO(download(page, "#dv-bk-rp-kit"))) as archive:
                for name in files.values():
                    require(archive.read(name) == (Path(tmp) / name).read_bytes(), "Reply check differs for " + name)
    loc("#dv-bk-rp-ask").click()
    expect(loc("#dv-bk-ra-modes button:visible")).to_have_count(1)
    loc("#dv-bk-ra-question").fill("Were late replies also wrong?")
    loc("#dv-bk-ra-send").click()
    expect(loc("#dv-bk-ra-answer table")).to_contain_text("39,999")
    loc("#dv-bk-ra-answer table button").last.click()
    expect(loc("#dv-bk-ip-range")).to_have_value("4955")
    expect(loc("#dv-bk-ip-b")).to_have_attribute("aria-pressed", "true")
    loc("#dv-bk-ip-limit").click()
    loc("#dv-bk-rp-ask").click()
    loc("#dv-bk-ra-prompts button").first.click()
    expect(loc("#dv-bk-ra-answer")).to_contain_text("300.949 µs")
    loc("#dv-bk-ra-question").fill("What if the limit were 2 ms?")
    loc("#dv-bk-ra-send").click()
    expect(loc("#dv-bk-ra-answer")).to_contain_text("Timing PASS")
    expect(loc("#dv-bk-rp-us")).to_have_value("1000")
    loc("#dv-bk-ra-answer button").first.click()
    expect(loc("#dv-bk-rp-us")).to_have_value("2000")
    expect(loc("#dv-bk-rp-time")).to_contain_text("PASS")
    loc("#dv-bk-rp-back").click()
    if width == 1280:
        loc("#dv-bk-fx-more-title").click()
        captured = download(page, "#dv-bk-fx-save")
        with page.expect_file_chooser() as chooser:
            loc("#dv-bk-fx-open").click()
        chooser.value.set_files({"name": "validation.json", "mimeType": "application/json", "buffer": captured})
        expect(loc("#dv-bk-fx-title")).to_have_text("The candidate passes both tests.", timeout=20000)
        expect(loc("#dv-bk-fx-switch")).to_be_hidden()
        loc("#dv-bk-fx-check").click()
        loc("#dv-bk-fx-input-candidate").set_input_files(ROOT / "examples/packet-timing/slot-zero.h")
        expect(loc("#dv-bk-fx-hold")).to_be_visible()
        expect(loc("#dv-bk-fx-report")).to_be_disabled()
        loc("#dv-bk-fx-remove-candidate").click()
        loc("#dv-bk-fx-input-original").set_input_files(ROOT / "examples/packet-timing/stuck-on-target.h")
        expect(loc("#dv-bk-fx-state-original")).to_contain_text("Matched both tests")
        expect(loc("#dv-bk-fx-report")).to_be_enabled()
        loc("#dv-bk-fx-clear").click()
        expect(loc("#dv-bk-drop")).to_be_visible()
        expect(loc("#dv-bk-fx-sha")).to_have_text("")
        # The rollover case adds the original capture to the two logs and
        # validation. A bad capture must prevent inspection or export.
        rollover = download(page, "#dv-bk-zero")
        require(rollover == (ROOT / "evidence/receiver-zero.zip").read_bytes(), "Wrong rollover sample")
        with ZipFile(BytesIO(rollover)) as archive:
            def payload(name):
                return {"name": name.split("/")[-1], "mimeType": "application/octet-stream", "buffer": archive.read(name)}

            group = [payload("Trial/" + n) for n in ("trace-repeat.json", "packets.csv", "validation.json", "trace.json")]
            wrong = {**group[1], "buffer": group[1]["buffer"].replace(b"962499", b"962498", 1)}
            picker = loc("#dv-bk-files")
            picker.set_input_files([group[0], wrong, *group[2:]])
            expect(loc("#dv-error")).to_contain_text("CSV does not match")
            expect(loc("#dv-bk-ip-path")).to_be_hidden()
            picker.set_input_files(group)
            expect(loc("#dv-bk-ip-path")).to_contain_text("got #0 and returned Blank")
            expect(loc("#dv-bk-fx-check")).to_contain_text("CSV matched")
            loc("#dv-bk-ip-compare").click()
            expect(loc("#dv-bk-tm-note")).to_contain_text("Expected #0")
            expect(loc("#dv-bk-tm-note")).to_contain_text("Run 2 Blank")
            loc("#dv-bk-fx-check").click()
            loc("#dv-bk-fx-input-capture").set_input_files(wrong)
            expect(loc("#dv-bk-ip-csv")).to_be_disabled()
            loc("#dv-bk-fx-input-candidate").set_input_files(payload("Source/fixed.h"))
            expect(loc("#dv-bk-fx-state-candidate")).to_have_class(re.compile(r"\bbk-bad\b"))
            loc("#dv-bk-fx-input-capture").set_input_files(group[1])
            expect(loc("#dv-bk-fx-state-capture")).to_contain_text("Matched all 513")
            expect(loc("#dv-bk-ip-csv")).to_be_disabled()
            loc("#dv-bk-fx-input-candidate").set_input_files(payload("Source/trial.h"))
            expect(loc("#dv-bk-ip-csv")).to_be_enabled()
            require(download(page, "#dv-bk-ip-csv").splitlines()[130].split(b",")[3:6] == [b"0", b"-", b"-"],
                    "A blank display must be distinct from a valid zero")
            loc("#dv-bk-fx-clear").click()
            expect(loc("#dv-bk-fx-check")).to_have_text("Check files")
            expect(loc("#dv-bk-fx-state-capture")).to_have_text("No file selected")
        # Import the downloaded sample with the validation between the logs.
        # Reject a duplicate before showing either run, then compare both files.
        with ZipFile(BytesIO(download(page, "#dv-bk-sample"))) as pair:
            names = ["trace-repeat.json", "validation.json", "trace.json"]
            require(sorted(pair.namelist()) == sorted(names), "Unexpected paired replay files")
            selected = [{"name": k, "mimeType": "application/json", "buffer": pair.read(k)} for k in names]
        picker = loc("#dv-bk-files")
        picker.set_input_files([selected[0], selected[1], {**selected[0], "name": "copy.json"}])
        expect(loc("#dv-error")).to_contain_text("identical", timeout=30000)
        expect(loc("#dv-bk-ip-path")).to_be_hidden()
        picker.set_input_files(selected)
        expect(loc("#dv-bk-ip-path")).to_contain_text("1.451 µs", timeout=30000)
        expect(loc("#dv-bk-ip-kit")).to_be_hidden()
        loc("#dv-bk-ip-b").click()
        expect(loc("#dv-bk-ip-path")).to_contain_text("1.453 µs")
        loc("#dv-bk-ip-compare").click()
        expect(loc("#dv-bk-tm-detail-0")).to_contain_text("1.451 µs")
        expect(loc("#dv-bk-tm-detail-1")).to_contain_text("1.453 µs")
        expect(loc("#dv-bk-tm-note")).to_contain_text("Run 2 #255")
        expect(loc("#dv-bk-ip-share")).to_be_hidden()
        expect(loc("#dv-bk-ip-choices")).to_be_hidden()
        loc("#dv-bk-ip-back").click()
        expect(loc("#dv-bk-fx-intro")).to_contain_text("reproduced 78 display errors")
        summary = download(page, "#dv-bk-fx-report")
        for record in (selected[0], selected[2]):
            log_hash = json.loads(record["buffer"])["log_sha256"]
            require(log_hash.encode("ascii") in summary, "Missing trace digest in the report")
        require(b"IPC 1 " not in summary, "Raw log in the summary")
        loc("#dv-bk-fx-trace").click()
        expect(loc("#dv-bk-ip-b")).to_have_attribute("aria-pressed", "true")
        loc("#dv-bk-ip-compare").click()
        expect(loc("#dv-bk-tm-note")).to_contain_text("Run 1 #255")
        loc("#dv-bk-ip-limit").click()
        expect(loc("#dv-bk-rp-share")).to_be_hidden()
        expect(loc("#dv-bk-rp-display")).to_contain_text("FAIL")
        expect(loc("#dv-bk-rp-time")).to_contain_text("PASS")
        loc("#dv-bk-rp-ask").click()
        expect(loc("#dv-bk-ra-modes button:visible")).to_have_count(1)
        loc("#dv-bk-ra-prompts button").first.click()
        expect(loc("#dv-bk-ra-answer")).to_contain_text("showed #255")
        loc("#dv-bk-ra-close").click()
        loc("#dv-bk-fx-clear").click()
        expect(loc("#dv-bk-rp-detail")).to_have_text("")
        expect(loc("#dv-bk-ra-answer")).to_have_text("")
        expect(loc("#dv-bk-rp-plot-0")).to_have_attribute("width", "1")
        expect(loc("#dv-bk-tm-receipts")).to_have_text("")
        expect(loc("#dv-bk-tm-note")).to_have_text("")
        expect(loc("#dv-bk-tm-plot-0")).to_have_attribute("width", "1")
        expect(loc("#dv-bk-ip-hashes")).to_have_text("")
        expect(loc("#dv-bk-ip-path")).to_have_text("")
    loc("#dv-bk-results").click()
    source = ROOT / "evidence/qnx-ctest"
    a, b = (source / f"rollover-{key}.json" for key in ("bug", "fixed"))
    file = loc("#dv-bk-files")
    file.set_input_files([a, b.with_suffix(".csv")])
    expect(loc("#dv-error")).to_contain_text("checksum")
    expect(loc("#dv-bk-result")).to_be_hidden()
    file.set_input_files([a, a.with_suffix(".csv")])
    expect(loc("#dv-bk-add")).to_be_visible()
    with page.expect_file_chooser() as chooser:
        loc("#dv-bk-add").click()
    chooser.value.set_files([b.with_suffix(".csv"), b])
    expect(loc("#dv-bk-headline")).to_have_text("All display errors fixed")
    if width == 1280:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "review.html"
            subprocess.run(["node", ROOT / "tools/review_build.mjs", "--ctest", a, "--after", b,
                            "--html", path], check=True, timeout=20, capture_output=True)
            require(download(page, "#dv-bk-report") == path.read_bytes(), "Browser and CLI reports differ")
        loc("#dv-bk-program").click()
        loc("#dv-bk-exe-1").set_input_files(a)
        expect(loc("#dv-bk-match-1")).to_contain_text("After program mismatch")
        expect(loc("#dv-bk-report")).to_be_disabled()
        expect(loc("#dv-bk-bundle")).to_be_disabled()
        loc("#dv-bk-reset-1").click()
        expect(loc("#dv-bk-report")).to_be_enabled()
        loc("#dv-bk-program").click()
    loc("#dv-bk-flip").click()
    expect(loc("#dv-bk-grade-1")).to_have_text("4 errors")
    loc("#dv-bk-inspect").click()
    expect(loc("#dv-new")).to_have_text("4 new")
    loc("#dv-diff-back").click()
    expect(loc("#dv-bk-grade-1")).to_have_text("4 errors")
    loc("#dv-bk-clear").click()
    expect(loc("#dv-bk-drop")).to_be_visible()
    loc("#dv-close").click()


def delivery_check(browser, page, width, errors):
    """Use real MessageChannel timestamps, then exercise reproducible native receipts."""
    loc = page.locator
    before = loc("#sm-app").get_attribute("data-ms")
    expect(loc("#sm-live")).to_be_in_viewport(ratio=.98)
    loc("#sm-live").click()
    expect(loc("#dv-inject")).to_be_in_viewport(timeout=15000)
    expect(loc("#dv-id")).to_contain_text("#")
    loc("#dv-inject").click()
    expect(loc("#dv-again")).to_be_visible(timeout=7000)
    expect(loc("#dv-pass")).to_have_text("Transport fail")
    expect(loc("#dv-flags")).to_contain_text("Late")
    expect(loc("#dv-platform")).to_have_text("C guard · WebAssembly")
    loc("#dv-shrink").click()
    expect(loc("#dv-mini-result")).to_contain_text("Same decision")
    expect(loc("#dv-mini-run")).to_be_hidden()
    loc("#dv-full").click()
    loc("#dv-save").click()
    capture = download(page, "#dv-csv")
    last = capture.splitlines()[-1].split(b",")
    require(len(last) == 3 and int(last[2]) - int(last[1]) > 100000, "Missing measured delay")
    loc("#dv-example").click()
    expect(loc("#dv-id")).to_have_text("Packet #71")
    expect(loc("#dv-actual")).to_have_text("#71")
    expect(loc("#dv-expected")).to_have_text("#72")
    expect(loc("#dv-pass")).to_have_text("Display fail")
    loc("#dv-budget").fill("500")
    expect(loc("#dv-status")).to_contain_text("Recalculated locally")
    expect(loc("#dv-flags")).to_have_text("Out of order")
    loc("#dv-budget").fill("100")
    loc("#dv-repair").click()
    expect(loc("#dv-pass")).to_have_text("Display pass")
    expect(loc("#dv-actual")).to_have_text("#72")
    loc("#dv-gate").select_option("transport")
    expect(loc("#dv-pass")).to_have_text("Transport fail")
    loc("#dv-native").click()
    expect(loc("#dv-platform")).to_contain_text("MsgReply")
    expect(loc("#dv-id")).to_have_text("Packet #701")
    expect(loc("#dv-run")).to_be_hidden()
    loc("#dv-bridge").click()
    expect(loc("#dv-id")).to_have_text("Packet #16")
    expect(loc("#dv-shrink")).to_have_text("Reduce to 2 packets")
    loc("#dv-shrink").click()
    expect(loc("#dv-mini-title")).to_have_text("From 20 packets to 2")
    expect(loc("#dv-kept > div")).to_have_count(2)
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        job = subprocess.run(["node", ROOT / "tools/check_delivery.mjs", "--example", "bridge",
                              "--minimal", "small.csv", "--repro", "repro.zip"], cwd=folder, capture_output=True, timeout=15)
        require(job.returncode == 1, "Expected the injected delay to fail")
        require(download(page, "#dv-repro") == (folder / "repro.zip").read_bytes(), "Reduced C test differs")
        require(download(page, "#dv-min-csv") == (folder / "small.csv").read_bytes(), "Reduced CSV differs")
    page.keyboard.press("Escape")
    expect(loc("#dv-shrink")).to_be_focused()
    loc("#dv-proof").click()
    expect(loc("#dv-age")).to_have_text("281.5 ms")
    expect(loc("#dv-us")).to_have_text("1.288 µs")
    expect(loc("#dv-reply")).to_contain_text("Keep #20")
    page.keyboard.press("Escape")
    expect(loc("#dv-proof")).to_be_focused()
    require(loc("#sm-delivery").evaluate("e => e.scrollWidth <= e.clientWidth"), "Timing view overflow")
    loc("#dv-open").click()
    # A new failure can exactly offset an old fix. Exercise both on the
    # same pinned QNX arrivals, then reject a different clock in a user CSV.
    loc("#dv-compare-files").click()
    expect(loc("#dv-start-kit")).to_have_text("Get starter kit")
    require(download(page, "#dv-ctest") == (ROOT / "evidence/receiver-ctest.zip").read_bytes(),
            "Offline CTest download differs from the checked source and QNX observations")
    loc("#dv-diff-swap").click()
    loc("#dv-platform-example").click()
    expect(loc("#dv-before-label")).to_have_text("Host")
    expect(loc("#dv-after-label")).to_have_text("QNX")
    expect(loc("#dv-new")).to_have_text("1 QNX only")
    expect(loc("#dv-diff-after")).to_have_text("#72")
    loc("#dv-branch-toggle").click()
    expect(loc("#dv-branch-old")).to_contain_text("#ifdef __QNXNTO__")
    expect(loc("#dv-branch-new")).to_contain_text("delivery_step(")
    loc("#dv-branch-toggle").click()
    loc("#dv-diff-try").click()
    expect(loc("#dv-diff-after")).to_have_text("#73")
    expect(loc("#dv-new")).to_have_text("0 QNX only")
    loc("#dv-platform-example").click()
    expect(loc("#dv-new")).to_have_text("1 new")
    expect(loc("#dv-fixed")).to_have_text("1 fixed")
    expect(loc("#dv-diff-line")).to_have_text("CSV line 5 · Packet #73")
    expect(loc("#dv-diff-before")).to_have_text("#73")
    expect(loc("#dv-diff-after")).to_have_text("#72")
    expect(loc("#dv-diff-expected")).to_have_text("#73")
    loc("#dv-fixed").click()
    expect(loc("#dv-diff-line")).to_contain_text("line 4")
    loc("#dv-diff-next").click()
    expect(loc("#dv-diff-line")).to_contain_text("line 5")
    loc("#dv-diff-inspect").click()
    expect(loc("#dv-pass")).to_have_text("Display fail")
    loc("#dv-proof").click()
    expect(loc("#dv-us")).to_have_text("2.099 µs")
    loc("#dv-done").click()
    loc("#dv-compare").click()
    loc("#dv-diff-try").click()
    expect(loc("#dv-new")).to_have_text("0 new")
    expect(loc("#dv-fixed")).to_have_text("1 fixed")
    require(loc("#sm-delivery").evaluate("e => e.scrollWidth <= e.clientWidth"), "Display comparison overflow")
    loc("#dv-diff-swap").click()
    samples = ROOT / "examples/packet-timing"
    loc("#dv-before-file").set_input_files(samples / "bug.csv")
    expect(loc("#dv-start-kit")).to_have_text("Receiver kit")
    loc("#dv-after-file").set_input_files({"name": "different.csv", "mimeType": "text/csv",
                                           "buffer": (samples / "safe.csv").read_bytes().replace(b"39000", b"39001")})
    expect(loc("#dv-error")).to_contain_text("CSV line 3")
    expect(loc("#dv-diff-result")).to_be_hidden()
    loc("#dv-after-file").set_input_files(samples / "regressed.csv")
    expect(loc("#dv-diff-line")).to_contain_text("line 5")
    if width == 1280:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            cmd = ["node", ROOT / "tools/check_delivery.mjs", "--input", samples / "regressed.csv",
                   "--before", samples / "bug.csv", "--changes", "changes.csv", "--html", "compare.html"]
            result = subprocess.run(cmd, cwd=folder, capture_output=True, timeout=35)
            require(result.returncode == 1, "Expected the second display to fail")
            for btn, name in [("#dv-diff-csv", "changes.csv"), ("#dv-diff-html", "compare.html")]:
                require(download(page, btn) == (folder / name).read_bytes(), "Display comparison differs " + name)
            saved = browser.new_page(offline=True, reduced_motion="reduce")
            saved.on("pageerror", lambda exc: errors.append(str(exc)))
            saved.on("request", lambda r: errors.append(r.url[:80]) if r.url.startswith(("http:", "https:")) else None)
            saved.goto((folder / "compare.html").as_uri())
            expect(saved.locator("#dv-new")).to_have_text("1 new", timeout=30000)
            expect(saved.locator("#dv-diff-after")).to_have_text("#72")
            saved.close()
    loc("#dv-open").click()
    file = loc("#dv-file")
    file.set_input_files({"name": "bad.csv", "mimeType": "text/csv", "buffer": b"sequence,value\n0,43\n"})
    expect(loc("#dv-error")).to_contain_text("sequence,sent_us,received_us")
    sample = download(page, "#dv-sample")
    file.set_input_files({"name": "sample.csv", "mimeType": "text/csv", "buffer": sample})
    expect(loc("#dv-status")).to_have_text("Your CSV")
    expect(loc("#dv-pass")).to_have_text("Display fail")
    loc("#dv-prev").click()
    expect(loc("#dv-id")).to_have_text("Packet #72")
    loc("#dv-jump").click()
    expect(loc("#dv-id")).to_have_text("Packet #71")
    if width == 1280:
        loc("#dv-save").click()
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            src = folder / "sample.csv"
            src.write_bytes(sample)
            cmd = ["node", ROOT / "tools/check_delivery.mjs", "--input", src, "--check", "display",
                   "--kit", "kit.zip", "--html", "test.html", "--junit", "report.xml"]
            job = subprocess.run(cmd, cwd=folder, capture_output=True, timeout=35)
            require(job.returncode == 1, "The deliberately faulty display must fail")
            for button, name in [("#dv-kit", "kit.zip"), ("#dv-xml", "report.xml"), ("#dv-html", "test.html")]:
                require(download(page, button) == (folder / name).read_bytes(), "Delivery export differs " + name)
            copy = browser.new_page(offline=True, reduced_motion="reduce")
            copy.on("pageerror", lambda exc: errors.append(str(exc)))
            copy.on("request", lambda r: errors.append(r.url[:80]) if r.url.startswith(("http:", "https:")) else None)
            copy.goto((folder / "test.html").as_uri())
            expect(copy.locator("#dv-id")).to_have_text("Packet #71", timeout=30000)
            expect(copy.locator("#dv-actual")).to_have_text("#71")
            copy.locator("#dv-save").click()
            # A cancelled file picker must never turn verification into a new import.
            copy.locator("#dv-file").dispatch_event("cancel", {"bubbles": True, "cancelable": False})
            expect(copy.locator("#dv-verify")).to_be_visible()
            receipts = json.loads((ROOT / "evidence/qnx-delivery.json").read_bytes())
            for case in ("safe", "bug"):
                with copy.expect_file_chooser() as selector:
                    copy.locator("#dv-verify").click()
                selector.value.set_files({"name": "result.txt", "mimeType": "text/plain",
                                          "buffer": receipts[case].encode("ascii")})
                if case == "safe":
                    expect(copy.locator("#dv-error")).to_contain_text("CSV line 4")
            expect(copy.locator("#dv-status")).to_contain_text("All 4 decisions matched")
            expect(copy.locator("#dv-clock")).to_have_text("IPC round trip")
            copy.close()
    loc("#dv-close").click()
    expect(loc("#sm-delivery")).to_be_hidden()
    loc("#sm-tools").click()
    loc("#sm-compare-entry").click()
    expect(loc("#dv-new")).to_have_text("1 new")
    loc("#dv-close").click()
    loc("#sm-tools").click()
    loc("#sm-file-entry").click()
    expect(loc("#dv-choose")).to_be_visible()
    loc("#dv-close").click()
    expect(loc("#sm-app")).to_have_attribute("data-ms", before)


def lung_trial_check(page, width):
    """Check the model, receiver and exported C against one QNX publication."""
    loc = page.locator
    app, scene = loc("#sm-app"), loc("#sm-scene")
    before = app.get_attribute("data-ms")
    expect(scene).to_have_attribute("data-layer", "inside")
    loc("#sm-surface").click()
    expect(scene).to_have_attribute("data-layer", "surface")
    loc("#sm-detail").click()
    loc("#sm-inside").click()
    expect(scene).to_have_attribute("data-view", "heart")
    expect(scene).to_have_attribute("data-layer", "inside")
    expect(app).to_have_attribute("data-ms", before)
    loc("#sm-detail").click()
    left = loc('#sm-rows [data-channel="2"]')
    left.click()
    expect(scene).to_have_attribute("data-focus", "2")
    left.press("ArrowRight")
    expect(app).to_have_attribute("data-ms", str((int(before) // 20 + 1) * 20))
    expect(loc("#sm-probe")).to_contain_text("Left lung")
    plot = loc("#sm-plot-2")
    plot.scroll_into_view_if_needed()
    box = plot.bounding_box()
    x, y = box["x"], box["y"] + box["height"] / 2
    page.mouse.move(x + box["width"] * .4, y)
    page.mouse.down()
    page.mouse.move(x + box["width"] * .8, y, steps=4)
    page.mouse.up()
    expect(app).to_have_attribute("data-playing", "false")
    require(3300 < int(app.get_attribute("data-ms")) < 3550, "Unexpected waveform seek")
    expect(loc("#sm-strip")).to_have_text("0.00 – 4.20 s")
    loc("#sm-fault").click()
    expect(app).to_have_attribute("data-ms", "2380")
    expect(loc("#sm-routes")).to_have_attribute("data-crossed", "true")
    expect(loc("#sm-explain")).to_contain_text("212.7 mL")
    loc("#sm-compare").click()
    expect(app).to_have_attribute("data-ms", "2380")
    expect(loc("#sm-routes")).to_have_attribute("data-crossed", "false")
    expect(loc("#sm-explain")).to_contain_text("212.7 mL")
    loc("#sm-pair").click()
    expect(loc("#lp-check")).to_contain_text("QNX 8.0")
    expect(loc("#lp-verdict")).to_contain_text("14 of 27")
    loc("#lp-try").click()
    expect(loc("#lp-verdict")).to_have_attribute("data-pass", "true")
    if width == 1280:
        source = download(page, "#lp-download")
        loc("#lp-evidence summary").click()
        native = json.loads(download(page, "#lp-log"))
        require(hashlib.sha256(source).hexdigest() == native["source_sha256"], "Pair file digest changed")
        require(native["host"] == native["qnx"][2:], "Native pair outputs differ")
    loc('#lp-rules [data-rule="rows"]').click()
    expect(loc("#lp-verdict")).to_contain_text("4 of 27")
    loc('#lp-cases [data-event="bit"]').click()
    expect(app).to_have_attribute("data-ms", "6080")
    expect(loc("#sm-routes")).to_be_hidden()
    expect(loc("#sm-finding")).to_have_text("One bit changed")
    loc("#sm-fault").click()
    loc('[data-cam="chest"]').click()
    expect(app).to_have_attribute("data-mode", "clean")


def simulation_check(browser, route, errors):
    """The home screen, guided tour and offline evidence export require no account."""
    for width, height in ((1280, 720), (390, 844)):
        page = browser.new_page(viewport={"width": width, "height": height}, offline=True,
                                reduced_motion="reduce", accept_downloads=True)
        page.route("**/*", route)
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        loc = page.locator
        page.goto("https://replay.test/")
        app = loc("#sm-app")
        expect(app).to_have_attribute("data-ready", "true", timeout=30000)
        expect(app).to_have_attribute("data-playing", "false")
        expect(app).to_have_attribute("data-mode", "clean")
        expect(app).to_have_attribute("data-camera", "chest")
        expect(loc("#sm-tour")).to_be_in_viewport(ratio=.98)
        expect(loc("#sm-fault")).to_be_in_viewport(ratio=.98)
        expect(loc("#sm-scene")).to_have_attribute("data-overview", "ready", timeout=35000)
        expect(loc("#sm-loading")).to_be_hidden(timeout=35000)
        expect(loc("#sm-links")).to_have_text("5/5 linked")
        expect(loc("#sm-rows button")).to_have_count(7)
        require(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Home screen overflow")
        build_review_check(page, width)
        delivery_check(browser, page, width, errors)
        original = app.get_attribute("data-ms")
        # Opening the guide changes the available height on desktop. The canvas
        # must keep its old backing store until the next projection is painted.
        if width == 1280:
            page.evaluate("""() => new Promise(done => requestAnimationFrame(() => {
              const host = document.getElementById("sm-scene");
              const canvas = host.querySelector("canvas");
              const old = host.clientHeight;
              const pixels = canvas.height;
              const observer = new ResizeObserver(() => {
                if (host.clientHeight === old) return;
                observer.disconnect();
                window.tourFrameHeld = pixels > 1 && canvas.height === pixels;
              });
              observer.observe(host);
              done();
            }))""")
        loc("#sm-tour").click()
        if width == 1280:
            page.wait_for_function("() => 'tourFrameHeld' in window", timeout=5000)
            require(page.evaluate("window.tourFrameHeld"), "Tour resize cleared the anatomy before redraw")
        for step, camera in enumerate(("chest", "vessel", "brain", "wrist", "wrist"), start=1):
            expect(app).to_have_attribute("data-step", str(step))
            expect(app).to_have_attribute("data-camera", camera)
            expect(loc("#sm-guide-next")).to_be_in_viewport()
            if step == 1:
                loc("#sm-auto").click()
                expect(loc("#sm-auto")).to_have_attribute("aria-pressed", "true")
                loc("#sm-detail").click()
                expect(loc("#sm-auto")).to_have_attribute("aria-pressed", "false")
            if step == 2:
                expect(loc("#sm-vessel canvas")).to_be_visible()
                loc("#sm-detail").click()
                expect(app).to_have_attribute("data-detail", "true")
                expect(loc("#sm-rate")).to_contain_text("mL/s")
            if step == 3:
                expect(loc("#sm-scene")).to_have_attribute("data-section", "ready", timeout=25000)
                loc("#sm-cut").press("ArrowRight")
                expect(loc("#sm-offset")).to_have_text("4 mm")
            if step == 4:
                expect(loc("#sm-value-6")).to_have_text("Held")
                expect(loc("#sm-value-6")).to_be_in_viewport()
            if step == 5:
                expect(loc("#sm-tags")).to_be_in_viewport()
                expect(loc("#sm-tags")).to_contain_text("#490")
            loc("#sm-trace" if step == 4 else "#sm-guide-next").click()
        expect(loc("#sm-guide")).to_be_hidden()
        expect(app).to_have_attribute("data-ms", original)
        expect(app).to_have_attribute("data-camera", "chest")
        lung_trial_check(page, width)
        loc("#sm-detail").click()
        loc("#sm-valve").click()
        expect(loc("#sm-title")).to_have_text("Aortic valve")
        loc("#sm-fault").click()
        expect(app).to_have_attribute("data-ms", "6720")
        expect(loc("#sm-links")).to_have_text("4/5 linked")
        expect(loc("#sm-ipc-1")).to_contain_text("48.800 µs")
        wrist_trial_check(browser, page, width, errors)
        loc("#sm-messages").click()
        expect(loc("#sm-k-raw")).to_contain_text("L16345")
        loc("#sm-k-next").click()
        expect(loc("#sm-k-raw")).to_contain_text("THSEND")
        loc("#sm-k-steps button").last.click()
        expect(loc("#sm-k-raw")).to_contain_text("L16516")
        loc("#sm-k-sensors").click()
        expect(loc("#sm-k-end")).to_have_text("1.909 µs")
        expect(loc("#sm-k-raw")).to_contain_text("L16516")
        expect(loc("#sm-k-steps button")).to_have_count(4)
        expect(loc("#sm-k-track-1")).to_be_hidden()
        loc("#sm-k-optical").click()
        expect(loc("#sm-k-end")).to_have_text("48.800 µs")
        expect(loc("#sm-k-raw")).to_contain_text("L16345")
        loc("#sm-k-both").click()
        expect(loc("#sm-k-end")).to_have_text("49.186 µs")
        if width == 1280:
            events = json.loads(download(page, "#sm-k-export"))["traceEvents"]
            require(sum(e["ph"] == "X" for e in events) == 2200, "Missing exported IPC spans")
            require(sum(e["ph"] == "i" for e in events) == 8800, "Missing exported kernel events")
        page.keyboard.press("Escape")
        expect(loc("#sm-ipc")).to_be_hidden()
        loc("#sm-compare").click()
        expect(app).to_have_attribute("data-ms", "6720")
        expect(loc("#sm-links")).to_have_text("5/5 linked")
        expect(loc("#sm-tags")).not_to_contain_text("#490")
        loc("#sm-compare").click()
        if width == 1280:
            loc("#sm-tools").click()
            saved = download(page, "#sm-offline")
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory, "Simulation.html")
                path.write_bytes(saved)
                copy = browser.new_page(offline=True, reduced_motion="reduce")
                copy.on("pageerror", lambda exc: errors.append(str(exc)))
                copy.on("request", lambda r: errors.append(r.url[:100]) if r.url.startswith(("http:", "https:")) else None)
                copy.goto(path.as_uri())
                expect(copy.locator("#sm-app")).to_have_attribute("data-ready", "true", timeout=30000)
                expect(copy.locator("#sm-app")).to_have_attribute("data-ms", "6720")
                expect(copy.locator("#sm-tags")).to_contain_text("#490")
                copy.close()
        loc("#sm-inspect").click()
        expect(loc("#sl-dialog")).to_be_visible(timeout=30000)
        expect(loc("#sl-raw")).to_contain_text("SND_MESSAGE")
        page.keyboard.press("Escape")
        loc("a.brand").click()
        expect(loc("#sm-tour")).to_be_visible(timeout=30000)
        page.close()
    require(not errors, str(errors))
    print("Simulation, live packet timing, QNX result matching, tour, lung and wrist rules, eight IPC events and offline exports passed on desktop and mobile.")


def assistant_check(browser, root):
    """Exercise the shipped AI clients against a local responder with the production referrer policy."""
    origin = "https://ecg-replay-lab.pages.dev"
    # Firefox can fail navigation before its route handler in offline mode.
    # Every engine intercepts all requests and fulfills them locally or aborts.
    page = browser.new_page(offline=browser.browser_type.name == "chromium", service_workers="block",
                            reduced_motion="reduce", viewport={"width": 1280, "height": 800})
    errors, received = [], []

    def intercept(route):
        request = route.request
        url = urlsplit(request.url)
        if not request.url.startswith(origin + "/"):
            errors.append("Unexpected domain")
            return route.abort()
        if url.path.startswith("/api/"):
            headers = request.all_headers()
            if (headers.get("x-replay-mode") != "demo" or "authorization" in headers or "cookie" in headers
                    or headers.get("referer") not in (None, origin + "/")):
                errors.append("Unexpected service headers")
                return route.abort()
            if request.method == "GET" and url.path == "/api/replay-ai/status":
                return route.fulfill(json={"configured": True, "model": "gpt-test"})
            if request.method != "POST" or headers.get("origin") != origin:
                errors.append("Invalid request origin")
                return route.abort()
            data = request.post_data_json
            if url.path == "/api/replay-ai/ask":
                received.append("studio")
                return route.fulfill(json={"answer": "Test reference at 5840 ms", "citations": [5840], "model": "gpt-test"})
            if url.path == "/api/replay-ai/debug":
                if set(data) == {"question", "organ", "state"}:
                    received.append("motion")
                    return route.fulfill(json={"plan": ["fault", "worker"], "model": "gpt-test"})
                if data == {"question": "Why is this reply late?", "tool": "reply"}:
                    received.append("reply")
                    return route.fulfill(json={"plan": ["delay"], "model": "gpt-test"})
            errors.append("Unexpected request data")
            return route.abort()
        name = url.path.lstrip("/") or "index"
        asset = (root / (name if "." in name else name + ".html")).resolve()
        if request.method != "GET" or not asset.is_relative_to(root) or not asset.is_file():
            errors.append("Unknown asset " + url.path)
            return route.abort()
        route.fulfill(path=asset, headers={"Referrer-Policy": "no-referrer"})

    page.route("**/*", intercept)
    page.on("pageerror", lambda e: errors.append(str(e)))
    loc = page.locator
    try:
        page.goto(origin + "/replay-studio?sample=5840")
        loc("#ask-api").click()
        expect(loc("#ask-api-status")).to_contain_text("Demo AI is ready")
        loc("#replay-question").fill("Can I see the evidence?")
        loc("#ask-submit").click()
        expect(loc("#ask-api-history article")).to_contain_text("Test reference at 5840")
        page.goto(origin + "/organ-lab?view=continuity&inspect=R&fault=1")
        expect(loc("#ct-viewer")).to_have_attribute("data-ready", "yes", timeout=40000)
        loc("#mv-ask").click()
        loc("#mv-ai-source [data-mode=demo]").click()
        loc("#mv-ai-input").fill("Why did the wrong worker reply?")
        loc("#mv-ai-send").click()
        expect(loc("#mv-ai-result")).to_contain_text("OpenAI · gpt-test")
        expect(loc("#mv-ai-result")).to_contain_text("126.82")
        page.goto(origin + "/?view=simulation&panel=delivery&case=deadline&ask=1")
        expect(loc("#dv-bk-ra")).to_be_visible(timeout=30000)
        loc("#dv-bk-ra-modes [data-source=demo]").click()
        for question, text in [("What if the limit were 2 ms?", "Preview at 2 ms"),
                               ("test@example.org", "Check the question"),
                               ("Why is this reply late?", "OpenAI · gpt-test")]:
            loc("#dv-bk-ra-question").fill(question)
            loc("#dv-bk-ra-send").click()
            expect(loc("#dv-bk-ra-answer")).to_contain_text(text)
        expect(loc("#dv-bk-ra-answer")).to_contain_text("300.949 µs")
        require(received == ["studio", "motion", "reply"] and not errors, str(errors))
    finally:
        page.close()


def studio_check(browser, root):
    """Fulfil studio requests from a local build with all external access disabled."""
    root = root.resolve()
    require((root / "downloads" / "organ-replay.html").read_bytes() == LAB.read_bytes(),
            "The studio download and tested standalone lab differ")
    errors = []

    def route(request_route):
        request = request_route.request
        url = urlsplit(request.url)
        name = url.path.lstrip("/") or "index"
        asset = (root / (name if "." in name else name + ".html")).resolve()
        if (url.netloc != "replay.test" or request.method != "GET" or
                not asset.is_relative_to(root) or not asset.is_file()):
            errors.append(f"Unexpected {request.method} for {url.path}")
            request_route.abort()
            return
        request_route.fulfill(path=asset)

    assistant_check(browser, root)
    simulation_check(browser, route, errors)
    for control in (False, True):
        page = browser.new_page(offline=True, reduced_motion="reduce",
                                viewport={"width": 390 if control else 1440, "height": 844})
        page.route("**/*", route)
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        loc = page.locator
        path = "replay-studio/control" if control else ""
        page.goto("https://replay.test/" + path + "?tour=menu")
        expect(loc("#study-tour")).to_be_visible(timeout=20000)
        expect(loc("#theatre-section")).to_be_enabled(timeout=20000)
        expect(loc("#tour-race")).to_have_attribute("href", "/organ-lab?view=sensors&replay=watchdog&panel=race&tour=race")
        expect(loc("#tour-organs")).to_have_attribute("href", "/organ-lab?tour=organs")
        expect(loc("#tour-signals")).to_have_attribute("href", "/organ-lab?view=sensors&replay=sync&display=pairs")
        before = loc("#theatre-range").input_value()
        loc("#tour-study").click()
        for n in range(1, 9):
            expect(loc("#lab-guide")).to_have_attribute("data-step", str(n))
            expect(loc("#lab-guide")).to_have_attribute("data-visible", "true")
            if n == 4:
                if not control:
                    expect(loc("#theatre-time")).to_have_text("5840 ms")
                page.keyboard.press("Tab")
                slider = loc("#theatre-range")
                expect(slider).to_be_focused()
                previous = slider.input_value()
                page.keyboard.press("ArrowRight")
                require(slider.input_value() != previous, "The tour intercepted the slider key")
                expect(loc("#lab-guide")).to_have_attribute("data-step", "4")
            if n == 6 and not control:
                expect(loc("#theatre-time")).to_have_text("6160 ms")
            if n == 8:
                expect(loc("#tour-title")).to_have_text("All checks pass" if control else "A repeatable failure")
            loc("#theatre-ask" if n == 7 else "#tour-next").click()
        expect(loc("#lab-guide")).to_have_count(0)
        expect(loc("#theatre-range")).to_have_value(before)
        if control:
            expect(loc("#theatre-dock")).to_be_hidden()
        page.keyboard.press("?")
        expect(loc("#study-tour")).to_be_visible()
        page.keyboard.press("Escape")
        expect(loc("#study-tour")).to_be_hidden()
        page.close()
    require(not errors, str(errors))
    print("The regression and control studio tours passed against local files. No API calls.")


def motion_check(browser, folder, node):
    """The same receipts must fail and pass in the CLI and a disconnected browser."""
    html = folder / "Wrong-worker.html"
    failed = folder / "Wrong-worker.xml"
    finding = folder / "Wrong-worker.sarif"
    accepted = folder / "Route-checked.xml"
    command = [node, ROOT / "tools" / "check_motion.mjs"]
    reject = subprocess.run([*command, "--policy", "sequence", "--template", LAB,
                             "--html", html, "--junit", failed, "--sarif", finding], capture_output=True, timeout=35)
    require(reject.returncode == 1, reject.stderr or reject.stdout)
    subprocess.run([*command, "--policy", "route", "--junit", accepted], check=True,
                   capture_output=True, timeout=35)
    page = browser.new_page(offline=True, accept_downloads=True, viewport={"width": 1366, "height": 768},
                            reduced_motion="reduce")
    loc = page.locator
    errors = []
    page.set_default_timeout(30000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: errors.append(r.url[:120]) if r.url.startswith(("http:", "https:")) else None)
    try:
        page.goto(html.as_uri())
        expect(loc("#ct-viewer")).to_have_attribute("data-ready", "yes", timeout=30000)
        expect(loc("#ct-seq")).to_have_text("#300")
        expect(loc("#mv-dock")).to_have_attribute("data-verdict", "rejected")
        expect(loc("#mv-value")).to_have_text("213.34")
        loc("#mv-case-guide").click()
        expect(loc("#mv-guide")).to_have_attribute("data-step", "2")
        expect(loc("#mv-g-gap")).to_have_text("126.82 mL")
        expect(loc("#mv-g-first-pid")).to_have_text("Process 938012")
        expect(loc("#mv-g-retry-value")).to_have_text("340.16")
        loc("#mv-g-next").click()
        expect(loc("#mv-guide")).to_have_attribute("data-step", "3")
        expect(loc("#mv-g-time")).to_contain_text("1.726 µs")
        loc("#mv-g-next").click()
        expect(loc("#mv-lines mark")).to_contain_text("L16564")
        loc("#mv-close").click()
        loc("#mv-g-first").click()
        loc("#mv-full-trace").click()
        expect(loc("#mv-dock")).to_have_attribute("data-pid", "938012")
        expect(loc("#ct-seq")).to_have_text("#300")
        expect(loc("#mv-mm")).to_have_text("3.56 mm shift", timeout=30000)
        loc("#mv-profile").click()
        expect(loc("#mv-measure")).to_contain_text("3.56 model mm")
        loc("#mv-section-tx").click()
        expect(loc("#mv-lines")).to_contain_text("TX 300 R L")
        expect(loc("#mv-lines")).to_contain_text("TX 300 R R")
        loc('[data-mv-page="export"]').click()
        require(download(page, "#mv-junit") == failed.read_bytes(), "Sequence policy CLI and UI disagree")
        require(download(page, "#mv-sarif") == finding.read_bytes(), "Source findings differ")
        loc('[data-mv-page="step"]').click()
        expect(loc("#mv-snippet mark")).to_contain_text("inject ? LEFT : k")
        loc("#mv-hop button").filter(has_text="Receive").click()
        expect(loc("#mv-observation")).to_contain_text("pid:938012")
        loc("#mv-next-tx").click()
        expect(loc("#mv-observation")).to_contain_text("pid:938013")
        loc("#mv-evidence").click()
        expect(loc("#mv-lines mark")).to_contain_text("L16567")
        loc('[data-mv-page="step"]').click()
        loc("#mv-prior-tx").click()
        loc("#mv-hop button").filter(has_text="Check").click()
        expect(loc("#mv-why")).to_contain_text("126.82 mL")
        loc("#mv-next-step").click()
        expect(loc("#mv-snippet mark")).to_contain_text("retry")
        page.keyboard.press("ArrowLeft")
        expect(loc("#mv-stepper")).to_have_attribute("data-step", "Check")
        loc("#mv-close").click()
        loc("#mv-guard").click()
        expect(loc("#mv-dock")).to_have_attribute("data-verdict", "retried")
        expect(loc("#mv-value")).to_have_text("340.16")
        loc("#mv-export").click()
        require(download(page, "#mv-junit") == accepted.read_bytes(), "Route policy CLI and UI disagree")
        loc("#mv-close").click()
        loc("#mv-ask").click()
        expect(loc('#mv-ai-source [data-mode="demo"]')).to_be_hidden()
        loc("#mv-ai-input").fill("What went wrong?")
        loc("#mv-ai-send").click()
        expect(loc("#mv-ai-result")).to_contain_text("126.82 mL")
        loc(".mv-cites button").filter(has_text="Trace L16556").first.click()
        expect(loc("#mv-lines mark")).to_contain_text("16556")
        loc("#mv-close").click()
        loc('[data-mv-organ="B"]').click()
        expect(loc("#mv-dock")).to_have_attribute("data-organ", "B")
        loc("#ct-organs").click()
        expect(loc("#ct-waves")).to_be_visible()
        loc('[data-ct-camera="valve"]').click()
        loc("#ct-valve-test").click()
        expect(loc("#mv-v-pulse-state")).to_contain_text("42.34%")
        expect(loc("#mv-v-verdict")).to_have_text("FAIL")
        loc("#mv-v-limit").fill("239943")
        expect(loc("#mv-v-verdict")).to_have_text("FAIL")
        loc("#mv-v-limit").fill("239944")
        expect(loc("#mv-v-verdict")).to_have_text("PASS")
        target = folder / "Valve-check.json"
        subprocess.run([node, ROOT / "tools" / "check_valve_delivery.mjs", "--budget-us", "239944",
                        "--json", target], check=True, capture_output=True, timeout=35)
        require(download(page, "#mv-v-json") == target.read_bytes(), "Valve display CLI and UI disagree")
        loc("#mv-v-jump").click()
        expect(loc("#ct-idE")).to_have_text("#268")
        expect(loc("#ct-idP")).to_have_text("#252")
        require(not errors, "Offline QNX motion errors: " + str(errors[:2]))
    finally:
        page.close()
    print("Open `trace/continuity/Wrong-worker.html` to replay a rejected QNX reply and its retry offline.")


def signal_links_check(browser, folder, node):
    """Keep all comparisons offline and match CI output to browser downloads."""
    html, failed, success = (folder / name for name in
                             ("Signal-links.html", "Individual-checks.xml", "Linked-checks.xml"))
    command = [node, ROOT / "tools" / "check_signal_links.mjs"]
    fail = subprocess.run([*command, "--policy", "fields", "--display", "pairs", "--template", LAB,
                           "--html", html, "--junit", failed], capture_output=True, timeout=40)
    require(fail.returncode == 1, fail.stderr or fail.stdout)
    subprocess.run([*command, "--junit", success], check=True, capture_output=True, timeout=40)
    page = browser.new_page(offline=True, accept_downloads=True, viewport={"width": 1366, "height": 768},
                            reduced_motion="reduce")
    loc, errors = page.locator, []
    page.set_default_timeout(30000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: errors.append(r.url[:120]) if r.url.startswith(("http:", "https:")) else None)
    try:
        page.goto(html.as_uri())
        expect(loc("#sl-lab")).to_have_attribute("data-ms", "6720", timeout=30000)
        expect(loc("#sl-health")).to_have_text("7/7 packets · 4/5 links valid")
        expect(loc("#sl-a")).to_have_text("#490")
        expect(loc("#sl-b")).to_have_text("#560")
        expect(loc('[data-relation="4"]')).to_contain_text("840 ms too old")
        expect(loc('[data-relation="1"]')).to_contain_text("48 ms test delay")
        loc("#sl-a-btn").click()
        expect(loc("#sl-lab")).to_have_attribute("data-ms", "5880")
        loc("#sl-other").click()
        loc("#sl-proof").click()
        expect(loc("#sl-raw")).to_contain_text("L16513")
        loc('[data-proof="checks"]').click()
        expect(loc("#sl-count-fields")).to_have_text("294")
        require(download(page, "#sl-xml") == failed.read_bytes(), "Per-packet report differs")
        loc('[data-policy="linked"]').click()
        require(download(page, "#sl-xml") == success.read_bytes(), "Linked report differs")
        loc('[data-proof="delays"]').click()
        expect(loc("#sl-fits")).to_contain_text("48 ms or 888 ms")
        loc("#sl-cycle").click()
        expect(loc("#sl-lab")).to_have_attribute("data-ms", "3360")
        loc("#sl-timeline").click()
        loc("#sl-case").select_option("contact")
        expect(loc("#sl-row-6 .sl-read b")).to_have_text("—")
        expect(loc("#sl-a")).to_have_text("7.476 s")
        loc("#sl-clean").click()
        expect(loc("#sl-lab")).to_have_attribute("data-verdict", "ok")
        for index, ms in enumerate((1244, 1296, 1344, 1372, 1456)):
            loc(".sl-chain button").nth(index).click()
            expect(loc("#sl-lab")).to_have_attribute("data-ms", str(ms))
            expect(loc("#sl-lab")).to_have_attribute("data-verdict", "bad" if index < 4 else "ok")
        require(not errors, "Offline signal link errors: " + str(errors[:2]))
    finally:
        page.close()
    print("Open `trace/continuity/Signal-links.html` to inspect the wrong wrist ID and compare checks.")


def continuity_check(browser, out, node):
    """An offline CI failure should open at the same frame as the web evidence."""
    folder = out / "continuity"
    folder.mkdir()
    motion_check(browser, folder, node)
    signal_links_check(browser, folder, node)
    html = folder / "Frame-delay.html"
    result = folder / "delay.xml"
    check = ROOT / "tools" / "check_continuity.mjs"
    job = subprocess.run([node, check, "--recording", "B", "--template", LAB, "--html", html,
                          "--junit", result], capture_output=True, encoding="utf-8", timeout=60)
    require(job.returncode == 1, job.stderr or job.stdout)
    errors = []
    page = browser.new_page(offline=True, accept_downloads=True, viewport={"width": 1366, "height": 768},
                            reduced_motion="reduce")
    page.set_default_timeout(30000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: errors.append(r.url[:120]) if r.url.startswith(("http:", "https:")) else None)
    loc = page.locator
    page.goto(html.as_uri())
    expect(loc("#ct-viewer")).to_have_attribute("data-ready", "yes", timeout=30000)
    expect(loc("#ct-seq")).to_have_text("#279")
    expect(loc("#ct-delay")).to_contain_text("45.079")
    loc("#ct-message").click()
    expect(loc("#ct-packet")).to_contain_text("295")
    loc('[data-pane="gate"]').click()
    expect(loc("#ct-result")).to_contain_text("FAIL")
    require(download(page, "#ct-junit") == result.read_bytes(), "CLI and browser disagree about missing or late frames")
    loc('[data-locate="late"]').click()
    expect(loc("#ct-seq")).to_have_text("#031")
    loc("#ct-recording").select_option("A")
    loc("#ct-case").select_option("early")
    loc("#ct-gap").click()
    expect(loc("#ct-viewer")).to_have_attribute("data-pair", "true")
    expect(loc("#ct-idE")).to_have_text("#268")
    expect(loc("#ct-idP")).to_have_text("#252")
    expect(loc("#ct-typeE")).to_have_text("Valve open")
    expect(loc("#ct-typeP")).to_have_text("Valve closed")
    expect(loc("#ct-delta")).to_contain_text("320 ms")
    loc("#ct-delta").click()
    expect(loc("#ct-plots")).to_contain_text("293.56")
    impact = download(page, "#ct-impact-file")
    require(len(impact.splitlines()) == 50, "Expected 49 display intervals and a CSV header")
    loc('[data-peak="3"]').click()
    expect(loc("#ct-idE")).to_have_text("#300")
    expect(loc("#ct-viewer")).to_have_attribute("data-view", "lungs")
    loc('[data-ct-tree="lobes"]').click()
    loc('[data-ct-tree="veins"]').click()
    loc('[data-ct-tree="airways"]').click()
    expect(loc('[data-ct-tree="arteries"]')).to_be_disabled()

    # The offline lab and the headless gate must agree at the same receipt.
    projection = folder / "film"
    film = folder / "Film-gap.html"
    check_pixels = subprocess.run([node, ROOT / "tools/check_projection.mjs", "--at", "peak",
                                   "--max-pixel-delta", "0", "--out", projection, "--html", film, "--template", LAB],
                                  capture_output=True, encoding="utf-8", timeout=60)
    require(check_pixels.returncode == 1, check_pixels.stderr or check_pixels.stdout)
    loc('[data-ct-camera="film"]').click()
    expect(loc("#ct-film-E")).to_be_visible()
    expect(loc("#ct-film-P")).to_have_attribute("data-sequence", "252")
    loc("#ct-subtract").click()
    expect(loc("#ct-film-D")).to_have_attribute("data-peak", "94")
    loc("#ct-film-rejoin").click()
    expect(loc("#ct-idE")).to_have_text("#301")
    expect(loc("#ct-idP")).to_have_text("#301")
    expect(loc("#ct-film-D")).to_have_attribute("data-peak", "0")
    loc("#ct-film-rejoin").click()
    loc("#ct-render").click()
    expect(loc("#ct-probe-d")).to_have_text("Δ -94")
    require(download(page, "#ct-film-profile") == (projection / "profile.csv").read_bytes(),
            "The offline projection row differs from the CLI")
    loc("#ct-film-pixel").click()
    loc("#ct-film-zoom").click()
    expect(loc("#ct-film")).to_have_attribute("data-zoom", "2")
    expect(loc("#ct-film-readout")).to_contain_text("104, 367")
    loc('[data-ct-camera="lungs"]').click()
    loc("#ct-ipc").click()
    loc('[data-hop="3"]').click()
    expect(loc("#ct-shell")).to_have_attribute("data-stage", "confirmed")
    loc('[data-hop="3"]').press("ArrowUp")
    expect(loc("#ct-shell")).to_have_attribute("data-stage", "notice")
    loc("#ct-ipc-code").click()
    expect(loc("#ct-details")).to_contain_text("_PULSE_CODE_COIDDEATH")
    loc("#ct-locate").click()
    expect(loc("#ct-shell")).to_have_attribute("data-stage", "notice")
    loc("#ct-step").click()
    expect(loc("#ct-debug-time")).to_have_text("5.041181290 s")
    expect(loc("#ct-statement")).to_contain_text("MsgReceive")
    for _ in range(5):
        loc("#ct-next-step").click()
    expect(loc("#ct-stop-name")).to_have_text("Before sending #253")
    expect(loc("#ct-idE")).to_have_text("#252")
    loc("#ct-next-step").click()
    expect(loc("#ct-idE")).to_have_text("#253")
    loc("#ct-break-on").select_option("gap")
    loc("#ct-next-hit").click()
    expect(loc("#ct-idP")).to_have_text("#301")
    page.set_viewport_size({"width": 390, "height": 844})
    require(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "QNX controls overflow a phone")

    # The receipt check passes for T. Its independent SEND rule fails on the other path.
    traced = folder / "Send-block.html"
    xml = folder / "send.xml"
    result = subprocess.run([node, check, "--recording", "T", "--template", LAB, "--html", traced,
                             "--reject-queued", "--junit", xml], capture_output=True, encoding="utf-8", timeout=60)
    require(result.returncode == 1, result.stderr or result.stdout)
    page.goto(traced.as_uri())
    expect(loc("#ct-viewer")).to_have_attribute("data-ready", "yes", timeout=30000)
    expect(loc("#ct-recording")).to_have_value("T")
    expect(loc("#ct-seq")).to_have_text("#315")
    expect(loc("#ct-kexplain")).to_contain_text("11.219")
    loc("#ct-inspect").click()
    loc('[data-pane="gate"]').click()
    expect(loc("#ct-block")).to_be_checked()
    expect(loc("#ct-policy")).to_have_value("pulse")
    expect(loc("#ct-result")).to_contain_text("1 of 2")
    require(download(page, "#ct-junit") == xml.read_bytes(), "Browser and CLI disagree on QNX SEND waits")
    loc('[data-pane="phase"]').click()
    expect(loc("#ct-ph-result")).to_contain_text("Same count, different message")
    loc("#ct-ph-grid section").first.locator("button").first.click()
    expect(loc("#ct-seq")).to_have_text("#300")
    expect(loc("#ct-kexplain")).to_contain_text("3.629")
    loc("#ct-kcompare").click()
    expect(loc("#ct-seq")).to_have_text("#299")
    loc("#ct-kqueued").click()
    loc("#ct-kraw").click()
    expect(loc("#ct-krows")).to_contain_text("THSEND")
    loc("#ct-kraw").click()
    loc("#ct-kwake").click()
    expect(loc("#ct-kexplain")).to_contain_text("71.374")
    require(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Kernel rows overflow a phone")

    page.goto(film.as_uri())
    expect(loc("#ct-fresult")).to_have_attribute("data-check", "fail")
    expect(loc("#ct-probe-d")).to_have_text("Δ -94")
    require(download(page, "#ct-fxml") == (projection / "result.junit.xml").read_bytes(),
            "CLI and browser disagree on the held-frame pixel gate")
    loc("#ct-limit").fill("93")
    expect(loc("#ct-fresult")).to_have_attribute("data-check", "fail")
    loc("#ct-limit").fill("94")
    expect(loc("#ct-fresult")).to_have_attribute("data-check", "pass")
    loc("#ct-limit").fill("256")
    expect(loc("#ct-fxml")).to_be_disabled()
    loc("#ct-limit").fill("0")
    loc("#ct-film-jump").click()
    expect(loc("#ct-fresult")).to_have_text("PASS 0 ≤ 0")
    expect(loc("#ct-probe-d")).to_have_text("Δ 0")
    loc("#ct-film-jump").click()
    expect(loc("#ct-fresult")).to_have_attribute("data-check", "fail")
    loc("#ct-close").click()
    loc("#ct-film-rejoin").click()
    loc("#ct-render").click()
    expect(loc("#ct-fresult")).to_have_text("PASS 0 ≤ 0")

    # A matching final sample cannot erase the duration of earlier mismatches.
    scan = folder / "scan"
    scan_html = folder / "Duration.html"
    check_scan = subprocess.run([node, ROOT / "tools/check_projection.mjs", "--scan", "--max-pixel-delta", "8",
                                 "--max-duration-ms", "960", "--out", scan, "--html", scan_html, "--template", LAB],
                                capture_output=True, encoding="utf-8", timeout=75)
    require(check_scan.returncode == 1, check_scan.stderr or check_scan.stdout)
    loc("#ct-run-scan").click()
    expect(loc("#ct-scan-total")).to_have_text("963.002 ms", timeout=45000)
    expect(loc("#ct-scan-after")).to_have_text("2.997 ms")
    require(page.evaluate("document.querySelector('#ct-proof').scrollWidth <= document.querySelector('#ct-proof').clientWidth + 1"),
            "Duration results overflow the drawer")
    page.goto(scan_html.as_uri())
    expect(loc("#ct-scan-total")).to_have_text("960.129 ms", timeout=45000)
    expect(loc("#ct-scan-verdict")).to_have_attribute("data-check", "fail")
    for button, name in [("csv", "intervals.csv"), ("json", "result.json"), ("junit", "result.junit.xml")]:
        require(download(page, "#ct-scan-" + button) == (scan / name).read_bytes(),
                f"Browser and CLI disagree on scan {name}")
    compare_png = """async (map, data) => {
        const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], {type: "image/png"}));
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        image.close();
        const rgba = c => c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        const expected = rgba(canvas);
        return canvas.width === map.width && canvas.height === map.height &&
            rgba(map).every((v, i) => v === expected[i]);
    }"""
    same_map = loc("#ct-scan-map").evaluate(compare_png, base64.b64encode((scan / "duration.png").read_bytes()).decode("ascii"))
    require(same_map, "Browser duration pixels differ from the CLI PNG")
    loc("#ct-scan-ms").fill("960.129355")
    expect(loc("#ct-scan-verdict")).to_have_attribute("data-check", "fail")
    loc("#ct-scan-ms").fill("960.129356")
    expect(loc("#ct-scan-verdict")).to_have_attribute("data-check", "pass")
    loc("#ct-scan-ms").fill("invalid")
    expect(loc("#ct-scan-junit")).to_be_disabled()
    loc("#ct-scan-ms").fill("")
    loc("#ct-scan-hot").click()
    expect(loc("#ct-scan-point")).to_have_text("(230, 288)")
    loc("#ct-scan-later").click()
    expect(loc("#ct-scan-pair")).to_contain_text("Pulse #346")
    loc("#ct-scan-open").click()
    expect(loc("#ct-idP")).to_have_text("#347")
    expect(loc("#ct-film-readout")).to_contain_text("Δ -12")
    loc("#ct-film-return").click()
    expect(loc("#ct-scan-pair")).to_contain_text("Pulse #346")
    loc("#ct-scan-refresh").click()
    expect(loc("#ct-clock-share")).to_have_text("1.093056%")

    # The first incorrect pixel at a given refresh can depend on an exact
    # receipt boundary. Compare a pinned HTML result to its CLI file set.
    clock = folder / "refresh"
    clock_html = folder / "Refresh.html"
    check_clock = subprocess.run([node, ROOT / "tools/check_projection.mjs", "--scan", "--max-pixel-delta", "8",
                                  "--refresh-hz", "60", "--max-refresh-hits", "0", "--out", clock, "--html",
                                  clock_html, "--template", LAB], capture_output=True, encoding="utf-8", timeout=75)
    require(check_clock.returncode == 1, check_clock.stderr or check_clock.stdout)
    page.goto(clock_html.as_uri())
    expect(loc("#ct-clock-total")).to_have_text("1 / 143", timeout=45000)
    expect(loc("#ct-clock-verdict")).to_have_text("FAIL")
    expect(loc("#ct-clock-sample")).to_contain_text("9 pixels over")
    expect(loc("#ct-clock-summary")).to_contain_text("18.747 µs")
    expect(loc("#ct-clock-xy")).to_have_text("81, 458")
    same_tick = loc("#ct-clock-image").evaluate(compare_png, base64.b64encode((clock / "sample.png").read_bytes()).decode("ascii"))
    require(same_tick, "Browser refresh overlay differs from the CLI PNG")
    for button, name in [("csv", "ticks.csv"), ("phase", "phases.csv"), ("json", "result.json"), ("junit", "result.junit.xml")]:
        require(download(page, "#ct-clock-" + button) == (clock / name).read_bytes(),
                f"Browser and CLI disagree on refresh {name}")
    loc("#ct-clock-before").click()
    expect(loc("#ct-clock-sample")).to_contain_text("0 pixels over")
    expect(loc("#ct-clock-total")).to_have_text("0 / 143")
    expect(loc("#ct-clock-verdict")).to_have_text("FAIL")
    loc("#ct-clock-allowed").fill("1")
    expect(loc("#ct-clock-verdict")).to_have_text("PASS")
    loc("#ct-clock-hz").select_option("50")
    expect(loc("#ct-clock-worst")).to_have_text("2 ticks")
    expect(loc("#ct-clock-verdict")).to_have_text("FAIL")
    loc("#ct-clock-max").click()
    expect(loc("#ct-clock-total")).to_contain_text("2 / ")
    loc("#ct-clock-hz").select_option("60")
    loc("#ct-clock-open").click()
    expect(loc("#ct-film-readout")).to_contain_text("Δ -12")
    expect(loc("#ct-film-zoom")).to_have_text("3×")
    loc("#ct-film-return").click()
    expect(loc("#ct-clock-total")).to_have_text("1 / 143")
    expect(loc("#ct-clock-verdict")).to_have_text("PASS")
    loc("#ct-clock-back").click()
    expect(loc("#ct-scan-total")).to_have_text("960.129 ms")
    page.close()
    require(not errors, str(errors))


def guided_check(browser):
    """Drive the actual controls with a small viewport and all networking off."""
    errors = []
    page = browser.new_page(offline=True, viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    page.set_default_timeout(25000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: errors.append(r.url[:120]) if r.url.startswith(("http:", "https:")) else None)
    loc = page.locator

    def step(number, button):
        expect(loc("#lab-guide")).to_have_attribute("data-step", str(number), timeout=25000)
        expect(loc("#lab-guide")).to_have_attribute("data-visible", "true")
        if button != "#tour-next":
            expect(loc(button)).to_have_attribute("aria-describedby", "tour-note")
        loc(button).click()

    page.goto(LAB.as_uri() + "#tour=organs")
    for number in range(1, 5):
        step(number, "#tour-next")
    step(5, "#inject")
    expect(loc("#verdict")).to_have_text("FAIL · 4 ms stale")
    step(6, "#inject")
    expect(loc("#verdict")).to_have_text("PASS · Same sample")
    step(7, "#tour-next")
    expect(loc("#lab-guide")).to_have_count(0)
    expect(loc("#comparison")).to_be_hidden()
    page.goto(LAB.as_uri() + "#view=sensors&replay=watchdog&panel=race&tour=race")
    step(1, "#race-inside")
    step(2, "#race-debug")
    step(3, "#pd-break")
    step(4, "#pd-back")
    expect(loc("#pd-count")).to_have_text("3 / 7")
    step(5, "#pd-run")
    expect(loc("#race-pass")).to_have_text("13 / 22")
    step(6, "#race-fix")
    expect(loc("#race-result")).to_have_text("Pulse ignored")
    step(7, "#pd-run")
    expect(loc("#race-result")).to_have_text("Valid alert")
    step(8, "#race-debug")
    expect(loc("#race-pass")).to_have_text("22 / 22")
    expect(loc("#race-kept")).to_have_text("9 / 9")
    step(9, "#race-proof")
    expect(loc("#race-lines .race-highlight")).to_contain_text("STEP T 42 1 42")
    loc("#tour-back").click()
    step(9, "#tour-next")
    step(10, "#tour-next")
    expect(loc("#lab-guide")).to_have_count(0)
    expect(loc("#race-ide")).to_be_visible()
    loc("#race-help").click()
    expect(loc("#tour-count")).to_have_text("1 / 10")
    page.keyboard.press("Escape")
    expect(loc("#wt-tool")).to_be_visible()
    expect(loc("#race-pass")).to_have_text("22 / 22")
    page.close()
    require(not errors, str(errors))
    print("Both interactive tours replayed the original QNX cases offline. Exit restored the debugger.")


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
    reducer_check(page, out, node)
    cache_map_check(page, out, node)
    page.close()
    require(not errors, str(errors))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", required=True, type=Path)
    parser.add_argument("--studio-site", type=Path, help="Also check the locally built static site")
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
            keylab_check(browser, out, node)
            order_check(browser, out, node)
            anatomy_check(browser, out, node)
            guided_check(browser)
            continuity_check(browser, out, node)
            if args.studio_site:
                studio_check(browser, args.studio_site)
        finally:
            browser.close()
    print("\nOpen `trace/Trace-report.html` in the CI artifact to inspect the first mismatch.")
    print("Open `trace/continuity/Frame-delay.html` to examine QNX recording B at frame 279.")
    print("Open `trace/continuity/Film-gap.html` to reproduce the held-frame pixel failure offline.")
    print("Open `trace/continuity/Duration.html` to inspect the 960 ms failure. "
          "The browser and CLI agreed on every interval and every duration map pixel.")
    print("Open `trace/continuity/Refresh.html` to move a modeled refresh 1 ns across a QNX receipt. "
          "The 60 Hz check reproduces all 143 ticks at this offset and the worst count across all offsets.")
    print("Open `trace/continuity/Send-block.html` to compare QNX thread states before and after a timer change.")
    print("Open `trace/recovery/Recovery-report.html` to replay the QNX worker exit.")
    print("Open `trace/priority/Priority-report.html` to compare QNX priority inheritance under load.")
    print("Open `trace/priority/Budget-sweep-report.html` to inspect the exception in repeat run 11.")
    print("Open `trace/comparison/Build-comparison.html` to inspect the regression behind identical scores.")
    print("All expected failures and controls reproduced without HTTP requests from the page.")


if __name__ == "__main__":
    main()
