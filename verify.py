"""Verify the native monitor, full application, saved plan, and regression oracle."""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
PY = sys.executable
STATES = ["LIVE", "STALE DATA", "SIGNAL LOST", "LIVE"]


def run(*args, cwd=ROOT):
    subprocess.run([PY, *args], cwd=cwd, check=True)


def check(value, reason):
    if not value:
        raise AssertionError(reason)


def verify_web(project):
    env = {**os.environ, "ECG_AUTHOR_OFFLINE": "1"}
    proc = subprocess.Popen([PY, "-u", "app.py", "--port", "0"], cwd=project, env=env,
                            stdout=subprocess.PIPE, text=True)
    try:
        banner = proc.stdout.readline()
        match = re.search(r"http://127\.0\.0\.1:\d+", banner)
        check(match, "HTTP server failed to start")

        def api(path, payload=None):
            body = json.dumps(payload).encode() if payload is not None else None
            req = Request(match[0] + path, data=body, headers={"Content-Type": "application/json"})
            with urlopen(req, timeout=5) as response:
                return json.load(response)

        with urlopen(match[0]+"/anatomy", timeout=5) as response:
            key = re.search(rb'name="delivery-runner" content="host" data-token="([a-f0-9]{48})"', response.read())
        check(key, "Missing local C packet checker")
        headers = {"Content-Type": "application/octet-stream", "X-ECG-Test": key[1].decode(), "Origin": match[0]}
        sample = (project / "examples/packet-timing/safe.csv").read_bytes()
        payload = b"RUN 100000 display\n"+sample
        path = match[0]+"/api/delivery/run"
        for override in ({"X-ECG-Test": "invalid"}, {"Origin": "https://example.invalid"}):
            try:
                with urlopen(Request(path, data=payload, headers={**headers, **override}), timeout=5):
                    raise AssertionError("Invalid packet run accepted")
            except HTTPError as error:
                check(error.code == 403, "Unexpected packet access result")
        with urlopen(Request(path, data=payload, headers=headers), timeout=10) as response:
            check(response.read().endswith(b"END 4 1 0 0\n"), "Incorrect native packet check")

        # Validate the routes through the production HTTP server before starting a trial.
        for route in ("/anatomy", "/simulation-home.css", "/simulation-trial.css", "/delivery.css", "/simulation-entry.js", "/simulation-view.js",
                      "/simulation-ui.js", "/simulation-data.js", "/simulation-pairs.js", "/simulation-bench.js", "/simulation-plots.js", "/simulation-scene.js", "/simulation-materials.js",
                      "/simulation-vessel.js", "/simulation-debug.js", "/simulation-ipc.js",
                      "/simulation-trial.js", "/wrist-trial.js", "/delivery-data.js", "/delivery-kit.js", "/delivery-view.js", "/delivery-chart.js", "/delivery-compare.js", "/delivery-review.js", "/delivery-review-ui.js", "/delivery-isolation.js", "/delivery-isolation-ui.js",
                      "/delivery-validation.js", "/delivery-validation-example.js", "/delivery-validation-ui.js", "/delivery-ipc.js", "/delivery-ipc-ui.js", "/delivery-timing-ui.js",
                      "/reply-limit.js", "/reply-limit-ui.js", "/evidence-topics.js", "/reply-assistant.js", "/reply-assistant-ui.js",
                      "/qnx-watchdog.json", "/organ-watchdog.js", "/organ-watchdog-tour.js", "/organ-watchdog.css", "/organ-watchdog-plot.js",
                      "/organ-watchdog-tools.js", "/organ-flight.js", "/watchdog-data.js", "/watchdog-report.js",
                      "/signal-scan.js", "/signal-scan.bin", "/forearm.bin", "/lab-tour.css", "/lab-tour.js", "/replay-tour.js", "/organ-tour.js", "/organ-assets.js", "/organ-arrival.js", "/organ-timing.js", "/organ-race.js", "/pulse-race.js", "/pulse-debug.js", "/organ-race-dev.js", "/organ-race.css",
                      "/replay-intro.js", "/replay-intro.css", "/timer-check.js",
                      "/qnx-projection.json", "/qnx-motion.json", "/qnx-signal-links.json", "/qnx-wrist-trial.json", "/qnx-lung-pairs.json", "/qnx-wrist-patch.json", "/qnx-delivery.json", "/qnx-builds.json", "/qnx-isolation.json", "/qnx-fix-validation.json", "/qnx-receiver-ipc.json", "/qnx-continuity.json", "/qnx-continuity-repeat.json", "/qnx-continuity-traced.json", "/qnx-kernel.json", "/qnx-continuity-offset.json", "/qnx-kernel-offset.json", "/qnx-continuity-traced-repeat.json", "/qnx-continuity-offset-repeat.json", "/qnx-kernel-traced-repeat.json", "/qnx-kernel-offset-repeat.json", "/continuity.js", "/continuity-data.js", "/continuity-film.js", "/projection.js", "/projection-scan.js", "/projection-refresh.js", "/motion-data.js", "/motion-report.js", "/motion-loop.js", "/motion-valve.js", "/motion-scene.js", "/motion-inspector.js", "/motion-guide.js", "/signal-link-data.js", "/signal-link-report.js", "/signal-link-view.js", "/signal-link-plot.js", "/signal-link-pairs.js", "/signal-link-proof.js", "/motion-copilot.js", "/motion-assistant.js", "/continuity-refresh.js", "/continuity-scan.js", "/continuity-scene.js", "/continuity-valve.js", "/continuity-card.js", "/continuity-kernel.js", "/continuity-inspector.js", "/continuity-debug.js",
                      "/continuity-display.js", "/continuity-tools.js", "/continuity-report.js", "/continuity.css", "/motion.css", "/signal-link.css", "/thorax.bin", "/projection.bin", "/pulmonary.bin", "/heart-light.bin", "/studio-light.bin",
                      "/qnx-wrist.json", "/qnx-sensors-no-sequence.json", "/organ-monitor.js", "/organ-monitor-view.js", "/organ-wrist.css", "/organ-wrist-data.js", "/organ-wrist-view.js",
                      "/replay-dock.js", "/replay-dock.css", "/replay-scrub.js", "/replay-scrub.css",
                      "/origin-window.css", "/origin-window.js", "/brain-section-scene.js", "/brain-slice-geometry.js", "/brain-section-plate.js", "/paired-gate-inspector.js", "/paired-brain.js", "/comparison-workspace.js", "/comparison-view.js", "/replay-comparison.js", "/comparison-view.css",
                      "/sweep-study.js", "/window-workspace.js", "/window-view.js",
                      "/api/origin-window/change-case", "/api/origin-window/robust-case", "/api/origin-window/archive", "/api/origin-window/status", "/origins", "/origins.js", "/origin-model.js", "/origin-view.js", "/origin-proof.js", "/origins.css",
                      "/api/origins/archive", "/api/origins/opposing", "/api/origins/status", "/transit", "/transit.js", "/transit-data.js", "/transit-view.js", "/transit-scene.js", "/transit.css",
                      "/transit-atlas.webp", "/transit-credits", "/api/transit/archive", "/api/transit/status", "/lungs", "/lungs.js", "/lungs.css", "/lung-scene.js", "/lung-plots.js", "/lung-atlas.webp", "/lung-paths.js", "/lung-credits",
                      "/api/ventilation/archive", "/api/ventilation/status", "/echo", "/echo.css", "/echo-app.js", "/echo-data.js", "/echo-view.js",
                      "/echo-imaging.js", "/echo-atlas.js", "/echo-dicom.js", "/receipt-race.js", "/receipt-race.css", "/receipt-race-data.js", "/receipt-race-proof.js",
                      "/race-pressure-view.js", "/race-pressure-data.js", "/race-exposure.js", "/race-exposure-view.js", "/race-exposure.css", "/api/frame-budget/race/archive", "/queue-microscope.js", "/queue-microscope-data.js", "/queue-microscope.css", "/queue-probe-proof.js", "/queue-ipc-trace.js",
                      "/api/frame-budget/probe/archive", "/frame-budget", "/frame-budget.css", "/frame-budget.js", "/frame-budget-data.js",
                      "/api/frame-budget/status", "/api/frame-budget/archive", "/paint-queue", "/paint-queue.css", "/paint-queue.js", "/paint-queue-data.js", "/paint-queue-trace.js",
                      "/api/paint-queue/status", "/api/paint-queue/archive", "/receiver-clock", "/receiver-clock.js", "/receiver-clock.css", "/receiver-clock-data.js",
                      "/receiver-anatomy.css", "/receiver-anatomy.js", "/api/display-clock/archive", "/api/display-clock/status",
                      "/display-refresh", "/display-refresh.js", "/display-refresh.css", "/refresh-lab.js", "/refresh-lab.css", "/refresh-data.js",
                      "/api/refresh/archive", "/api/refresh/status", "/rule-delta.js", "/rule-delta.css", "/rule-delta-data.js", "/rule-delta-proof.js", "/twin-replay.js", "/twin-replay.css",
                      "/api/regression-case/mixed", "/api/regression-case/nominal-pair", "/regression-case", "/regression-case.js", "/regression-case-data.js", "/regression-case.css",
                      "/api/regression-case/example", "/rule-sweep", "/rule-sweep.js", "/rule-sweep-data.js", "/rule-sweep-budget.js", "/rule-sweep-control.js", "/rule-sweep-witness.js", "/rule-sweep-witness-data.js", "/api/rule-sweep/witness", "/rule-sweep.css", "/rule-sweep-control.css",
                      "/api/rule-sweep/absolute", "/api/rule-sweep/above", "/api/rule-sweep/below", "/load-map", "/load-map.js", "/load-map-data.js", "/load-map.css", "/load-map-proof.js", "/load-map-evidence.js", "/load-map-proof.css", "/studio-load-link.js", "/studio", "/studio.js", "/studio-scene.js", "/studio-data.js", "/studio-eeg.js", "/studio-plots.js", "/studio.css", "/studio-pair.css", "/studio-breakpoint.css", "/studio-native-breakpoint.css", "/studio-native-breakpoint.js", "/studio-native-check.js", "/studio-trigger-scope.js", "/studio-trigger-scope-data.js", "/studio-trigger-scope.css", "/api/breakpoint/archive", "/api/breakpoint/status", "/studio-breakpoint-data.js", "/studio-breakpoint-report.js", "/studio-breakpoint-view.js", "/studio-pair-data.js", "/studio-pair-view.js", "/studio-pair-point.js", "/studio-trace.css", "/studio-trace.js", "/bci-data.js",
                      "/bci", "/bci.css", "/bci.js", "/bci-credits", "/api/bci/archive", "/api/brain/section-archive",
                      "/api/timing/profile", "/qnx-profile.js", "/qnx-profile-data.js", "/qnx-profile-control.js", "/qnx-profile.css", "/api/timing/reference", "/api/timing/repeat", "/qnx-compare.js", "/qnx-compare.css", "/qnx-compare-data.js", "/qnx-timing-data.js", "/qnx-timeline.js", "/qnx-timeline.css", "/host-waveforms.js", "/host-waveforms.css", "/circulation-diff.js", "/circulation-diff.css", "/circulation-caps.js", "/circulation-deep.json", "/circulation-contours.js", "/circulation-section.js", "/circulation-section.css",
                      "/circulation", "/circulation.css", "/circulation.js", "/circulation-plots.js", "/circulation-data.js",
                      "/circulation-control.js", "/circulation-scene.js", "/circulation-raster.js", "/circulation-context.json", "/circulation-preview.webp", "/circulation-preview.mp4",
                      "/brain", "/brain.js", "/brain.css", "/brain-scene.js", "/brain-anatomy.json", "/brain-credits",
                      "/brain-control.js", "/brain-pair.js", "/brain-plots.js", "/native-pair.js", "/api/brain/archive", "/api/brain/status",
                      "/valves", "/valves.css", "/valves-control.css", "/valves.js", "/valve-timing.js", "/valve-pair.js", "/valves-control.js",
                      "/loadstep", "/loadstep.js", "/loadstep-tracer.js", "/loadstep-plots.js", "/loadstep-scene.js", "/loadstep.css", "/loadstep-scene.css", "/api/loadstep/archive", "/api/loadstep/status",
                      "/rounds", "/rounds.css", "/rounds.js", "/rounds-controls.js", "/rounds-controls.css",
                      "/rounds-report.js", "/rounds-decision.js", "/rounds-session.js", "/decision-sheet.js", "/api/rounds/recording", "/doppler/pulses", "/doppler-pulse.js", "/doppler-pulse.css", "/doppler-pulse-core.js",
                      "/doppler-pulse-source.js", "/doppler-pulse-source.css", "/api/doppler/paired-example", "/doppler/blind", "/doppler-blind.js", "/doppler-blind.css", "/doppler-blind-core.js",
                      "/doppler-blind-repeat.js", "/doppler-blind-repeat.css", "/api/doppler/control", "/doppler", "/doppler.js", "/doppler.css", "/doppler-spectrum.js", "/doppler-probe.js", "/doppler-probe.css", "/doppler-review.js", "/doppler-review.css", "/api/doppler/archive",
                      "/freshness", "/freshness.js", "/freshness-clock.js", "/freshness-files.js", "/freshness-files.css", "/freshness.css", "/freshness-inspect.js", "/freshness-inspect.css", "/api/freshness/archive",
                      "/pump", "/pump.css", "/pump-heart.css", "/pump-proof.css", "/pump.js", "/pump-heart.js",
                      "/pump-repeat.js", "/pump-sounds.js", "/pump-report.js", "/api/pump/archive",
                      "/stack-caliper.js", "/caliper-geometry.js", "/caliper-check.js", "/stack-caliper.css", "/api/sections/caliper/proof",
                      "/stack", "/stack.css", "/stack.js", "/stack-view.js", "/stack-review.js", "/stack-review.css", "/stack-check.js",
                      "/physiology", "/physiology.js", "/physiology.css", "/cardiac-scene.js",
                      "/electrode-scene.js", "/cardiac-model.js", "/blind-spot.js", "/blind-spot.css",
                      "/cardiac-section.js", "/section-view.js", "/section-input.js", "/section-qnx.js", "/section-qnx.css", "/section-image.js", "/reference-cine.js", "/reference-cine.css",
                      "/cine-credits", "/cine-four.mp4", "/cine-short.mp4",
                      "/heart-credits", "/policy", "/policy.js", "/policy.css", "/policy-bench.js"):
            with urlopen(match[0] + route, timeout=5) as response:
                check(response.status == 200 and response.read(1), "Missing app asset " + route)
        case = (project / "evidence/qnx-tolerance-change.json").read_bytes()
        req = Request(match[0] + "/api/origin-window/comparison-junit", data=case,
                      headers={"Content-Type":"application/json"})
        with urlopen(req, timeout=15) as response:
            expected = (project / "evidence/paired-ci.junit.xml").read_bytes()
            check(response.headers.get_content_type() == "application/xml" and response.read() == expected,
                  "The paired CI download disagrees with the expected QNX report")
        bundle_path = project / "evidence/no-worse-5840.replay.zip"
        with urlopen(match[0] + "/api/origin-window/ci-bundle-example", timeout=5) as example:
            reference = example.read()
            check(example.headers.get_content_type() == "application/zip" and reference == bundle_path.read_bytes(),
                  "The Dashboard serves a different CI replay artifact")
        req = Request(match[0] + "/api/origin-window/ci-bundle",
                      data=json.dumps({"case": json.loads(case), "check": "no_worse@5840ms"}).encode(),
                      headers={"Content-Type": "application/json"})
        with urlopen(req, timeout=15) as response:
            check(response.read() == reference, "The host export differs from the CLI replay artifact")
        req = Request(match[0] + "/api/origin-window/open-ci-bundle", data=reference,
                      headers={"Content-Type": "application/zip"})
        with urlopen(req, timeout=15) as response:
            restored = json.load(response)
            check(restored["check"] == "no_worse@5840ms" and restored["readout_ms"] == 5840
                  and restored["passed"] is False and restored["failures"] == 24 and restored["tests"] == 82,
                  "The CI replay artifact opened at a different assertion")
        candidate = api("/api/origin-window/repeat-example")
        req = Request(match[0] + "/api/origin-window/compare-captures",
                      data=json.dumps({"reference":json.loads(case), "candidate":candidate}).encode(),
                      headers={"Content-Type":"application/json"})
        with urlopen(req, timeout=15) as response:
            expected = (project / "evidence/qnx-repeat-comparison.json").read_bytes()
            check(response.read() == expected, "QNX repeat comparison differs from the CLI report")
        sample_review = (project / "evidence/replay-ci-job.html").read_bytes()
        ai = api("/api/replay-ai/status")
        check(set(ai) == {"configured", "model"} and isinstance(ai["configured"], bool) and ai["model"],
              "API status should contain only model and key availability")
        check(b'data-replay-study="' not in sample_review, "Offline downloads must stay local")
        with urlopen(match[0] + "/replay-api-transport.js", timeout=5) as response:
            check(b"replayAIRequest" in response.read(), "Missing API AI transport")
        with urlopen(match[0] + "/ci-job", timeout=5) as response:
            hosted = response.read()
            check(b'data-replay-study="regression"' in hosted and b"connect-src 'self'" in hosted,
                  "The host must enable same-origin API AI for the example")
            check(b'id="ask-replay"' in hosted and b'id="replay-question"' in hosted,
                  "The shared report is missing its local question interface")
            check(b'id="ci-job-dashboard"' in hosted and b'href="/api/origin-window/ci-bundle-example"' in hosted,
                  "Hosted report lacks navigation or the native replay download")
        for route, verdict, bundle_name in (
                ("/replay-studio", "FAIL", "ci-bundle-example"),
                ("/replay-studio/control", "PASS", "ci-bundle-control")):
            with urlopen(match[0] + route, timeout=15) as response:
                studio = response.read()
                study = b"control" if verdict == "PASS" else b"regression"
                check(b'data-replay-study="' + study + b'"' in studio,
                      "API AI would inspect the wrong recorded study")
                check(all(item in studio for item in (b'id="theatre-dock"', b'href="/replay-scrub.css"',
                             b'href="/replay-dock.css"', b'id="brief-jump"', b'id="tour-start"', b'id="study-tour"')),
                      "Studio must include the linked assistant, guided review and trace controls")
                check(b'id="replay-theatre"' in studio and b'src="/replay-theatre.js"' in studio and
                      b'id="job-verdict">' + verdict.encode() + b"</b>" in studio and
                      b'/api/origin-window/' + bundle_name.encode() in studio,
                      f"{route} did not open its registered anatomy, verdict and replay")
        with urlopen(match[0] + "/api/origin-window/ci-job-example", timeout=5) as response:
            check(response.read() == sample_review and response.headers.get_filename() == "replay-ci-job.html",
                  "Saved offline report differs from the job artifact")
        req = Request(match[0] + "/api/origin-window/ci-job-review",
                      data=json.dumps({"case": json.loads(case), "candidate": candidate}).encode(),
                      headers={"Content-Type": "application/json"})
        with urlopen(req, timeout=20) as response:
            check(response.headers.get_content_type() == "text/html" and response.read() == sample_review,
                  "CI job review differs from the standalone CLI artifact")
        anatomy = api("/heart-anatomy.json")
        check(any(p["region"] == "vessel" for p in anatomy["parts"]), "Reference vessels are missing")
        proof = api("/api/policy/target-proof")
        check(proof["timeout_settings"] == 1521 and proof["guest_output_sha256"] == proof["host_output_sha256"],
              "Policy target proof is missing or disagrees with host output")
        stack = api("/api/sections/stack")
        check(len(stack["cases"]) == 18 and stack["ipc_messages"] == 774, "Incomplete QNX slice-stack capture")
        preset = api("/api/preset")
        started = api("/api/run", preset)
        deadline = time.monotonic() + 28
        while time.monotonic() < deadline:
            snapshot = api("/api/state")
            if not snapshot["running"]:
                break
            time.sleep(.2)
        data = api("/api/evidence")
        check(data["verdict"] == "PASS", data["checks"])
        check([t["state"] for t in data["transitions"]] == STATES, "Fixed regression states differ")
        check([s["trigger_seq"] for s in data["transitions"]] == [1, 51, None, 126], "Trigger differs")
        check(500 <= data["metrics"]["loss_ms"] <= 700, "Loss timing outside fixture")
        rows = data["ledger"]
        check(len(rows) == 375 and rows[125][2] == 51 and rows[125][4] == rows[50][4], "Wrong traffic")
        captured = api("/api/recorder/current")
        check(captured["run_id"] == started["run_id"] and captured["waveform_available"], "Current receipt lost samples")
        imported = api("/api/recorder/inspect", data)
        check(imported == captured, "Imported export and frozen preset snapshot differ")
        first = imported["packets"][imported["first_replay_index"]]
        check(first["seq"] == "51" and first["original_index"] == 50, "Recorder linked wrong original")
        check(api("/api/recorder/demo/pass")["verdict"] == "PASS", "Demo receipt unavailable")
        check(api("/api/recorder/demo/fail")["verdict"] == "FAIL", "Failed receipt unavailable")
        check(api("/api/state")["run_id"] == started["run_id"], "Evidence playback restarted acquisition")
        reset = api("/api/control", {"action": "reset"})
        check(reset["run_id"] != started["run_id"] and reset["history_ms"] < 3000, "Reset kept history")
        check(not reset["replay_ready"] and reset["metrics"]["loss_ms"] is None, "Reset kept old metrics")
        print("PASS full 17 s preset through HTTP, 375 deliveries, explicit transitions and reset", flush=True)
    finally:
        proc.terminate()
        proc.wait(timeout=5)
        proc.stdout.close()


def verify_mutation(project):
    """Compile the broken detector in an isolated project and run the real CLI against it."""
    plan = {"steps": [{"mode":m, "duration_ms":ms, "replay_window_ms":win} for m,ms,win in
                      [("LIVE", 240, None), ("REPLAY", 240, 120),
                       ("DISCONNECT", 800, None), ("LIVE", 200, None)]]}
    with tempfile.TemporaryDirectory(prefix="ecg-oracle-") as temp:
        sandbox = Path(temp)
        plan_file = sandbox / "plan.json"
        out = sandbox / "receipt.json"
        plan_file.write_text(json.dumps(plan), encoding="utf-8")
        args = ["app.py", "--run", str(plan_file), "--evidence", str(out)]
        run(*args, cwd=project)
        check(json.loads(out.read_text())["verdict"] == "PASS", "Saved plan baseline failed")
        for name in ("app.py", "bench.py", "plans.py", "run_library.py", "recorder.py", "stack_notes.py"):
            shutil.copyfile(ROOT / name, sandbox / name)
        for name in ("native", "scenarios"):
            shutil.copytree(ROOT / name, sandbox / name, ignore=shutil.ignore_patterns("__pycache__"))
        source = sandbox / "native" / "monitor.c"
        code = source.read_text(encoding="utf-8")
        original = "enum stream_state next = STALE_DATA;"
        check(code.count(original) == 1, "Update the mutation point for the current source.")
        source.write_text(code.replace(original, "enum stream_state next = LIVE;"), encoding="utf-8")
        run("native/build.py", "host", cwd=sandbox)
        result = subprocess.run([PY, *args], cwd=sandbox)
        receipt = json.loads(out.read_text())
        states = [t["state"] for t in receipt["transitions"]]
        check(result.returncode == 1 and receipt["verdict"] == "FAIL", "Broken detector escaped")
        check(states == ["LIVE", "SIGNAL LOST", "LIVE"] and receipt["metrics"]["replay_ms"] is None,
              "Mutation did not specifically suppress stale detection")
        print("PASS mutation caught: broken native detector returned FAIL, replay latency missing", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comparison", nargs=3, type=Path, metavar=("REPORT", "SUBJECT", "REFERENCE"),
                        help="Recalculate a complete exported stage comparison from two source receipts.")
    options = parser.parse_args()
    if options.comparison:
        from comparison_verifier import verify_stage_difference
        try:
            number, a, b = verify_stage_difference(*(json.loads(path.read_bytes()) for path in options.comparison))
        except (ValueError, OSError, RecursionError) as exc:
            parser.exit(1, f"Comparison verification failed: {exc}\n")
        print(f"PASS stage {number}: {a} subject and {b} reference intervals matched both source ledgers.")
        sys.exit(0)
    # Judges can verify the source while an existing Windows demo holds its EXE open.
    with tempfile.TemporaryDirectory(prefix="ecg-source-check-") as directory:
        project = Path(directory)
        (project / "docs").mkdir()
        (project / "cloudflare").mkdir()
        for name in ("LICENSE", "cloudflare/policy.mjs", "docs/PACKET-DEBUGGER.md", "docs/WATCHDOG.md", "action.yml", "app.py", "bench.py", "plans.py", "delivery_target.py",
                     "run_library.py", "recorder.py", "stack_notes.py"):
            shutil.copyfile(ROOT / name, project / name)
        for name in ("comparison_verifier.py", "policy_lab.py", "verify_policy_target.py", "section_live.py", "section_proof.py", "caliper_target.py", "pump_target.py", "window_target.py", "replay_repeat.py", "replay_ci_job.py", "replay_ci_review.py", "replay_ai.py", "paired_ci_bundle.py", "origin_target.py", "transit_target.py", "ventilation_target.py", "loadstep_target.py", "cerebral_target.py", "brain_section_target.py", "breakpoint_target.py", "challenge_target.py", "receipt_json.py", "doppler_target.py", "rounds_proof.py"):
            shutil.copyfile(ROOT / name, project / name)
        for name in ("native", "scenarios", "tests", "web", "tools", "examples", "cmake"):
            shutil.copytree(ROOT / name, project / name, ignore=shutil.ignore_patterns("__pycache__"))
        (project / "evidence").mkdir()
        shutil.copytree(ROOT / "evidence/qnx-ctest", project / "evidence/qnx-ctest")
        for name in ("receiver-ctest.zip", "receiver-zero.zip", "watchdog-a.txt", "watchdog-b.txt", "watchdog-c.txt",
                     "pulse-race-1.txt", "pulse-race-2.txt", "pulse-race-host.txt", "pulse-race-builds.json", "qnx-timer-layout.json", "qnx-timer-linux.json",
                     "qnx-cache-map.json", "qnx-cache-brain.json", "qnx-order.json", "qnx-order-repeat.json", "qnx-renderers.json", "qnx-frame-diff.json", "qnx-patch.json", "qnx-rollover.json", "qnx-clocks.json", "qnx-sensors.json", "qnx-sensor-tests.json", "qnx-projection.json", "qnx-motion.json", "qnx-signal-links.json", "qnx-wrist-trial.json", "qnx-lung-pairs.json", "qnx-wrist-patch.json", "qnx-delivery.json", "qnx-builds.json", "qnx-isolation.json", "qnx-fix-validation.json", "qnx-receiver-ipc.json", "qnx-receiver-limit.json", "qnx-continuity.json", "qnx-continuity-repeat.json", "qnx-continuity-traced.json", "qnx-kernel.json", "qnx-continuity-offset.json", "qnx-kernel-offset.json", "qnx-continuity-traced-repeat.json", "qnx-continuity-offset-repeat.json", "qnx-kernel-traced-repeat.json", "qnx-kernel-offset-repeat.json", "qnx-wrist.json", "qnx-sensors-no-sequence.json", "qnx-keylab.json", "qnx-keylab-repeat.json", "qnx-cache.json", "qnx-cache-10k.json", "organ-readouts.json", "organ-patch-a.json", "organ-patch-b.json",
                     "qnx-flight-recorder.json", "qnx-instrumented-cadence-fail.json", "qnx-stage-1-comparison.json",
                     "valve-timeline.trace.json", "policy-window.json", "policy-trial-case.json", "receipt-race-pressure.csv", "receipt-race-target.json", "queue-probe-ipc.trace.json", "queue-probe-target.json", "frame-budget-window.csv", "frame-budget-target.json", "paint-queue-target.json", "paint-queue.trace.json", "display-clock.json", "receiver-clock.trace.json", "refresh-target.json", "regression-case-mixed.json", "rule-delta-nominal.json", "regression-case.json", "regression-case-below.json", "rule-sweep-witness.json", "rule-sweep-absolute.json", "rule-sweep-above.json", "rule-sweep-below.json", "load-map-proof.json", "studio-pair-point.json", "studio-breakpoints.json", "qnx-breakpoint-worker.json", "studio-native-breakpoint-proof.json", "qnx-cerebral.json", "qnx-cerebral-transcripts.json.gz", "qnx-cerebral-filmed.json", "qnx-valve-pair-live.json", "qnx-circulation-live.json", "circulation-stale-report.json", "circulation-stale-figure.svg", "qnx-timing.trace.json", "qnx-timing-repeat.json", "qnx-timing-comparison.json", "qnx-timing-limit.json", "qnx-timing-profile.json", "qnx-profile-report.json", "qnx-profile-stdout.json.gz", "qnx-brain-sections.json",
                     "qnx-brain-section-transcripts.json.gz", "qnx-brain-section-filmed.json", "qnx-bci-study.json", "qnx-bci-transcripts.json.gz",
                     "qnx-policy-atlas.json", "qnx-policy-receipt.json", "qnx-policy-trace.json",
                     "qnx-policy-target-proof.json", "qnx-policy-target-output.gz",
                     "qnx-heart-sections.json", "qnx-heart-sections.ndjson.gz", "qnx-slice-stack.json", "qnx-slice-stack-transcript.json.gz", "caliper-planes.bin.gz", "qnx-caliper-checks.json", "qnx-origin.json", "qnx-origin-window.json", "qnx-tolerance-change.json", "replay-ci-job.html", "no-worse-5840.replay.zip", "qnx-repeat-comparison.json", "qnx-repeat-candidate.json", "budget-2480.replay.zip", "paired-ci.junit.xml", "qnx-robust-window.json", "qnx-origin-opposing.json", "qnx-transit.json", "qnx-ventilation.json", "qnx-one-bit.json", "qnx-recovery.json", "qnx-priority.json", "qnx-priority-repeat.json", "qnx-loadstep.json", "qnx-loadstep-filmed.json", "qnx-loadstep-transcripts.json.gz", "qnx-pump.json", "qnx-pump-transcripts.json.gz", "qnx-pump-repeat.json", "qnx-freshness.json", "qnx-freshness-live.json", "qnx-doppler.json", "qnx-doppler-transcripts.json.gz", "qnx-doppler-live.json",
                     "qnx-doppler-control.json", "qnx-doppler-pair-live.json", "qnx-doppler-pulse-live.json", "qnx-rounds.json", "qnx-rounds-repeat.json"):
            shutil.copyfile(ROOT / "evidence" / name, project / "evidence" / name)
        run("tools/build_receiver_example.py", cwd=project)
        for args in (["native/build.py", "host"], ["native/build.py", "test"], ["native/build.py", "caliper-host"], ["native/build.py", "pump-host"], ["native/build.py", "doppler-host"], ["native/build.py", "loadstep-host"], ["native/build.py", "cerebral-host"], ["native/build.py", "bci-host"],
                     ["-m", "unittest", "discover", "-s", "tests", "-v"], ["native/check_transport.py"],
                     ["app.py", "--verify-origin-window", "evidence/qnx-tolerance-change.json", "--tolerance-sweep", "--compare-replays"],
                     ["app.py", "--verify-origin-window", "evidence/qnx-robust-window.json", "--tolerance-sweep", "--require-native-pass"],
                     ["app.py", "--verify-origin-window", "evidence/qnx-origin-window.json", "--require-native-pass"],
                     ["policy_lab.py", "verify"], ["verify_policy_target.py"], ["section_proof.py", "verify"], ["tools/stack_proof.py", "verify"], ["tools/caliper_audit.py", "verify"], ["tools/pump_audit.py", "verify"],
                     ["tools/pump_audit.py", "verify-repeat", "evidence/qnx-pump-repeat.json"], ["tools/challenge_audit.py","verify"],
                     ["tools/challenge_audit.py","verify","evidence/qnx-freshness-live.json"], ["tools/doppler_audit.py", "verify"],
                     ["tools/doppler_audit.py", "verify", "evidence/qnx-doppler-live.json"],
                     ["tools/doppler_pair_audit.py", "evidence/qnx-doppler-pair-live.json"],
                     ["tools/doppler_pulse_audit.py", "evidence/qnx-doppler-pulse-live.json"],
                     ["tools/brain_section_audit.py", "verify"], ["tools/brain_section_audit.py", "verify", "evidence/qnx-brain-section-filmed.json"],
                     ["tools/breakpoint_audit.py"], ["tools/breakpoint_audit.py","evidence/studio-native-breakpoint-proof.json"],
                     ["tools/bci_audit.py", "verify"], ["tools/circulation_audit.py", "evidence/qnx-circulation-live.json"],
                     ["tools/circulation_diff.py", "evidence/qnx-circulation-live.json"],
                     ["tools/qnx_profile.py", "evidence/qnx-timing-profile.json"],
                     ["tools/qnx_timing_audit.py", "evidence/qnx-circulation-live.json", "evidence/qnx-timing.trace.json"],
                     ["tools/qnx_compare.py", "evidence/qnx-circulation-live.json", "evidence/qnx-timing-repeat.json", "--report", "evidence/qnx-timing-comparison.json"],
                     ["tools/cerebral_audit.py"], ["tools/paired_study_audit.py", "evidence/qnx-cerebral-filmed.json"],
                     ["tools/paired_study_audit.py", "evidence/qnx-valve-pair-live.json"],
                     ["tools/receipt_race_target.py"], ["tools/queue_probe_target.py"], ["tools/frame_budget_target.py"], ["tools/paint_queue_target.py"], ["tools/display_clock.py"], ["tools/loadstep_audit.py"], ["tools/loadstep_audit.py", "evidence/qnx-loadstep-filmed.json"],
                     ["tools/rounds_audit.py", "evidence/qnx-rounds.json"], ["tools/rounds_audit.py", "evidence/qnx-rounds-repeat.json"]):
            run(*args, cwd=project)
        replay = subprocess.run([PY, "tools/circulation_diff.py", "evidence/qnx-circulation-live.json",
                                 "--report", "evidence/circulation-stale-report.json", "--svg", "replayed.svg"],
                                cwd=project, capture_output=True, text=True)
        check(replay.returncode == 1 and "5486 inlet rows, 1 differing rows" in replay.stdout and
              json.loads(replay.stdout.splitlines()[-1])["age_ms"] == 4,
              "Expected the filmed four-millisecond stale candidate to fail the offline checker.")
        check((project / "replayed.svg").read_text(encoding="utf-8") ==
              (project / "evidence/circulation-stale-figure.svg").read_text(encoding="utf-8"),
              "Replaying the regression changed its pressure plot.")
        print("PASS offline CLI reproduced the saved four-millisecond regression and figure.", flush=True)
        budget = subprocess.run([PY, "tools/qnx_compare.py", "evidence/qnx-timing-repeat.json",
                                 "evidence/qnx-circulation-live.json", "--report", "evidence/qnx-timing-limit.json",
                                 "--svg", "timing-limit.svg"], cwd=project, capture_output=True, text=True)
        check(budget.returncode == 1 and (project / "timing-limit.svg").read_text(encoding="utf-8") ==
              (ROOT / "evidence/qnx-timing-limit.svg").read_text(encoding="utf-8"), "Timing budget or rendered CI figure changed.")
        print("PASS offline comparison reproduced the measured budget exceedance and figure.", flush=True)
        profile_gate = subprocess.run([PY, "tools/qnx_profile.py", "evidence/qnx-timing-profile.json",
                                       "--report", "evidence/qnx-profile-report.json", "--stdout",
                                       "evidence/qnx-profile-stdout.json.gz"], cwd=project, capture_output=True, text=True)
        check(profile_gate.returncode == 1 and "1/36 round trips exceeded 9800 us" in profile_gate.stdout,
              "The measured 12-run profile or its native recording changed.")
        print("PASS reproduced the 12-run timing profile from all 36 native stdout responses.", flush=True)
        node = shutil.which("node")
        if node:
            for args, status, marker in (
                (["check_wrist.mjs", "--guard", "fitted+channel+pid"], 1, "7/8 missed row"),
                (["check_wrist.mjs", "--guard", "strict"], 0, "strict 8/8"),
                (["check_wrist.mjs", "--ipc-kit", "monitor-check.zip"], 1, "230/157500 changed masks"),
                (["check_sensors.mjs"], 0, "0/157500 failed checks"),
                (["check_sensors.mjs", "--faults"], 1, "535/157500 failed checks"),
                (["check_sensors.mjs", "--faults", "--guard", "replay"], 1, "472500 mutation misses"),
                (["check_sensors.mjs", "--faults", "--guard", "strict"], 0, "8/8 packet tests passed"),
                (["check_clocks.mjs", "--locked"], 1, "25000/26250"),
                (["check_clocks.mjs"], 0, "0/26250 wrong frames"),
                (["check_rollover.mjs", "--rule", "plain"], 1, "720/184320 orders failed"),
                (["check_rollover.mjs", "--rule", "half"], 0, "0/65536 decisions wrong"),
            ):
                gate = subprocess.run([node, "tools/" + args[0], *args[1:]], cwd=project,
                                      capture_output=True, text=True, encoding="utf-8")
                check(gate.returncode == status and marker in gate.stdout,
                      f"Unexpected result for {' '.join(args)}. {gate.stderr or gate.stdout}")
            print("PASS QNX packet, clock and counter cases failed and recovered as expected.", flush=True)
            subprocess.run([node, "tools/queue_microscope.mjs", "--probe", "evidence/queue-probe-target.json"],
                           cwd=project, check=True, stdout=subprocess.DEVNULL)
            pressure_csv = subprocess.check_output([node, "tools/receipt_race.mjs", "--proof", "evidence/receipt-race-target.json",
                                                    "--pressure-csv", "--load", "75", "--window", "event"], cwd=project)
            check(pressure_csv.splitlines() == (project / "evidence/receipt-race-pressure.csv").read_bytes().splitlines(),
                  "Retimed heart and brain pressure rows differ from the archived event window.")
            race_gate = [node, "tools/receipt_race.mjs", "--require-flip"]
            subprocess.run([*race_gate, "--proof", "evidence/receipt-race-target.json"], cwd=project, stdout=subprocess.DEVNULL, check=True)
            check(subprocess.run([*race_gate, "--at-ns", "500959088"], cwd=project, stdout=subprocess.DEVNULL).returncode == 1,
                  "The frame must still be replaced one nanosecond before promotion.")
            queue_trace = subprocess.check_output([node, "tools/queue_microscope.mjs", "--trace", "--probe", "evidence/queue-probe-target.json"], cwd=project)
            check(json.loads(queue_trace) == json.loads((project / "evidence/queue-probe-ipc.trace.json").read_bytes()),
                  "IPC trace differs from the verified QNX worker reply.")
            budget_gate = [node, "tools/frame_budget.mjs", "--run", "reference", "--policy", "latest", "--beat", "4",
                           "--min-us", "18750", "--require-all-visible", "--max-us"]
            subprocess.run([*budget_gate, "18750"], cwd=project, check=True, stdout=subprocess.DEVNULL)
            check(subprocess.run([*budget_gate, "19250"], cwd=project, stdout=subprocess.DEVNULL).returncode == 1,
                  "The 19 ms loss between two visible settings must fail the sampled-range gate.")
            budget_csv = subprocess.check_output([node, "tools/frame_budget.mjs", "--run", "reference", "--policy", "latest",
                                                  "--beat", "4", "--min-us", "18750", "--max-us", "19250", "--csv"], cwd=project)
            check(budget_csv.splitlines() == (project / "evidence/frame-budget-window.csv").read_bytes().splitlines(),
                  "The three-cost frame budget CSV differs from the archived example.")
            paint_trace = subprocess.check_output([node, "tools/paint_queue.mjs", "--trace"], cwd=project)
            check(json.loads(paint_trace) == json.loads((project / "evidence/paint-queue.trace.json").read_bytes()),
                  "The renderer replay trace differs from the checked example.")
            paint_gate = [node, "tools/paint_queue.mjs", "--run", "stall", "--cost", "8", "--beat", "4", "--require-gap", "--policy"]
            subprocess.run([*paint_gate, "fifo"], cwd=project, check=True)
            check(subprocess.run([*paint_gate, "latest"], cwd=project).returncode == 1,
                  "Keep latest must replace the only tagged payload in the archived closing gap.")
            clock_trace = subprocess.check_output([node, "tools/receiver_clock.mjs", "--trace"], cwd=project)
            check(json.loads(clock_trace) == json.loads((project / "evidence/receiver-clock.trace.json").read_bytes()),
                  "The reproduced display receiver trace differs from the shipped trace.")
            clock_gate = [node, "tools/receiver_clock.mjs", "--max-gap-ms", "32", "--run"]
            subprocess.run([*clock_gate, "reference"], cwd=project, check=True)
            check(subprocess.run([*clock_gate, "stall"], cwd=project).returncode == 1,
                  "The recorded receiver pause must exceed the 32 ms budget.")
            refresh_args = [node, "tools/refresh_audit.mjs", "--beat", "4", "--period", "16", "--require-visible", "--phase"]
            check(subprocess.run([*refresh_args, "0"], cwd=project).returncode == 1, "Expected the phase-zero display to miss the closing gap.")
            subprocess.run([*refresh_args, "4"], cwd=project, check=True)
            case_args = [node, "tools/verify-regression-case.mjs", "evidence/regression-case.json"]
            subprocess.run(case_args, cwd=project, check=True)
            subprocess.run([node, "tools/verify-regression-case.mjs", "evidence/regression-case-below.json"],
                           cwd=project, check=True)
            subprocess.run([node, "tools/verify-regression-case.mjs", "evidence/regression-case-mixed.json",
                            "--nominal-proof", "evidence/rule-delta-nominal.json"], cwd=project, check=True)
            gate = subprocess.run([*case_args, "--gate"], cwd=project)
            check(gate.returncode == 1, "The recorded case must exceed its neighborhood budget.")
            subprocess.run([node, "tools/rule_sweep.mjs", "--witness", "evidence/rule-sweep-witness.json"], cwd=project, check=True)
            subprocess.run([node, "tools/load_map.mjs", "--proof", "evidence/load-map-proof.json",
                            "--max-unequal", "625"], cwd=project, check=True)
            subprocess.run([node, "--test", "tests/test_cadence_compare.js", "tests/test_cardiac_model.mjs",
                            "tests/test_cardiac_section.mjs", "tests/test_caliper.mjs", "tests/test_pump_client.mjs", "tests/test_loadstep_tracer.mjs", "tests/test_valve_timing.mjs", "tests/test_valve_pair.mjs", "tests/test_circulation.mjs", "tests/test_studio.mjs", "tests/test_studio_pair.mjs", "tests/test_studio_pair_point.mjs", "tests/test_studio_pair_cli.mjs", "tests/test_studio_breakpoint.mjs", "tests/test_studio_breakpoint_report.mjs", "tests/test_studio_native_breakpoint.mjs", "tests/test_studio_native_check.mjs", "tests/test_studio_trigger_scope.mjs", "tests/test_load_map.mjs", "tests/test_load_map_proof.mjs", "tests/test_rule_sweep.mjs", "tests/test_rule_sweep_budget.mjs", "tests/test_regression_case.mjs", "tests/test_rule_delta.mjs", "tests/test_policy_trial.mjs", "tests/test_policy_window.mjs", "tests/test_policy_intervals.mjs", "tests/test_policy_trace_cli.mjs", "tests/test_brain_slice_geometry.mjs", "tests/test_replay_comparison.mjs", "tests/test_replay_question_model.mjs", "tests/test_replay_question_view.mjs", "tests/test_simulation_alerts.mjs", "tests/test_organ_replay.mjs", "tests/test_organ_compare.mjs", "tests/test_cache_reducer.mjs", "tests/test_keylab.mjs", "tests/test_order.mjs", "tests/test_qnx_bit.mjs", "tests/test_recovery.mjs", "tests/test_priority.mjs", "tests/test_window_frontier.mjs", "tests/test_robust_window.mjs", "tests/test_tracer_timing.mjs", "tests/test_origin_window.mjs", "tests/test_origin_model.mjs", "tests/test_origin_proof.mjs", "tests/test_transit_data.mjs", "tests/test_echo_data.mjs", "tests/test_echo_imaging.mjs", "tests/test_echo_dicom.mjs", "tests/test_pressure_residual.mjs", "tests/test_beat_scan.mjs", "tests/test_race_lineage.mjs", "tests/test_race_lineage_proof.mjs", "tests/test_race_pressure.mjs", "tests/test_race_exposure.mjs", "tests/test_receipt_race.mjs", "tests/test_queue_ipc_trace.mjs", "tests/test_queue_microscope.mjs", "tests/test_frame_budget.mjs", "tests/test_paint_queue_trace.mjs", "tests/test_paint_queue.mjs", "tests/test_receiver_clock.mjs", "tests/test_refresh_audit.mjs", "tests/test_qnx_profile.mjs", "tests/test_qnx_compare.mjs", "tests/test_qnx_timing.mjs", "tests/test_host_waveforms.mjs", "tests/test_circulation_diff.mjs", "tests/test_circulation_sections.mjs", "tests/test_freshness_inspect.mjs", "tests/test_freshness_clock.mjs", "tests/test_rounds_session.mjs",
                            "tests/test_doppler_spectrum.mjs", "tests/test_doppler_review.mjs",
                            "tests/test_doppler_blind.mjs", "tests/test_doppler_pulse.mjs",
                            "tests/test_continuity.mjs", "tests/test_motion.mjs", "tests/test_signal_links.mjs", "tests/test_wrist_trial.mjs", "tests/test_delivery.mjs", "tests/test_delivery_review.mjs", "tests/test_delivery_isolation.mjs", "tests/test_delivery_validation.mjs", "tests/test_delivery_ipc.mjs", "tests/test_delivery_timing.mjs", "tests/test_delivery_action.mjs", "tests/test_review_action.mjs", "tests/test_simulation_home.mjs", "tests/test_projection.mjs", "tests/test_watchdog.mjs", "tests/test_race.mjs", "tests/test_pulse_debug.mjs", "tests/test_guided_lab.mjs", "tests/test_timer_check.mjs"], cwd=project, check=True)
        else:
            print("Skipping JavaScript cadence tests (Node.js is unavailable).", flush=True)
        verify_web(project)
        verify_mutation(project)
