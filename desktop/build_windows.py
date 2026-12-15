"""Build the portable x64 Windows application from the project root."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "build"
APP = BUILD / "desktop"
PACK = BUILD / "desktop-pack"


def run(*args):
    subprocess.run(args, cwd=ROOT, check=True)


def build_backend():
    native_dir = PACK / "native"
    run(sys.executable, "native/build.py", "host", "--output-dir", str(native_dir))
    # Include the same self-contained report template used by the host CLI in CI.
    run(sys.executable, "tools/build_organ_offline.py")
    run(sys.executable, "-m", "PyInstaller", "--noconfirm", "--onedir", "--console",
        "--name", "ecg-backend", "--distpath", str(PACK / "dist"), "--workpath", str(PACK / "cache"),
        "--specpath", str(PACK), "--icon", str(ROOT / "desktop/app.ico"),
        "--add-data", str(ROOT / "web") + ":web", "--add-data", str(ROOT / "scenarios") + ":scenarios",
        "--add-data", str(ROOT / "evidence/qnx-flight-recorder.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-instrumented-cadence-fail.json") + ":evidence",
        *(item for name in ("qnx-policy-atlas", "qnx-policy-trace", "qnx-policy-receipt", "qnx-policy-target-proof")
          for item in ("--add-data", str(ROOT / "evidence" / (name + ".json")) + ":evidence")),
        "--add-data", str(ROOT / "evidence/qnx-policy-target-output.gz") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-slice-stack-transcript.json.gz") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-rounds.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-freshness.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-doppler-pair-live.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-doppler-control.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-doppler.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-circulation-live.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-timing-profile.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-timing-repeat.json") + ":evidence",
        "--add-data", str(ROOT / "tools/verify-regression-case.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/policy_window.mjs") + ":tools",
        "--add-data", str(ROOT / "evidence/policy-window.json") + ":evidence",
        "--add-data", str(ROOT / "tools/policy_trial.mjs") + ":tools",
        "--add-data", str(ROOT / "evidence/policy-trial-case.json") + ":evidence",
        "--add-data", str(ROOT / "tools/receipt_race.mjs") + ":tools",
        "--add-data", str(ROOT / "evidence/receipt-race-target.json") + ":evidence",
        "--add-data", str(ROOT / "native/origin_window.awk") + ":native",
        "--add-data", str(ROOT / "evidence/qnx-tolerance-change.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/no-worse-5840.replay.zip") + ":evidence",
        "--add-data", str(ROOT / "evidence/budget-2480.replay.zip") + ":evidence",
        "--add-data", str(ROOT / "evidence/replay-ci-job.html") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-repeat-candidate.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-robust-window.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-origin-window.json") + ":evidence",
        "--add-data", str(ROOT / "native/origin.awk") + ":native",
        "--add-data", str(ROOT / "evidence/qnx-origin-opposing.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-origin.json") + ":evidence",
        "--add-data", str(ROOT / "native/transit.awk") + ":native",
        "--add-data", str(ROOT / "evidence/qnx-transit.json") + ":evidence",
        "--add-data", str(ROOT / "native/ventilation.awk") + ":native",
        "--add-data", str(ROOT / "evidence/qnx-ventilation.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-one-bit.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-cache-map.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-cache-brain.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-order.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-order-repeat.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-renderers.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-frame-diff.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-patch.json") + ":evidence",
        "--add-data", str(ROOT / "tools/check_order.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/compare_frames.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_rollover.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_clocks.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_motion.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_signal_links.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_valve_delivery.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_continuity.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_isolation.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_fix.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_receiver_ipc.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/validation_files.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_projection.mjs") + ":tools",
        "--add-data", str(BUILD / "ECG-Organ-Replay.html") + ":build",
        "--add-data", str(ROOT / "tools/check_watchdog.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_race.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_timer.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/watchdog_io.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_sensors.mjs") + ":tools",
        "--add-data", str(ROOT / "evidence/qnx-rollover.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-clocks.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-sensor-tests.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-projection.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-motion.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-signal-links.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-wrist-trial.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-wrist-patch.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-delivery.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-builds.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-isolation.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-fix-validation.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-receiver-ipc.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/receiver-ctest.zip") + ":evidence",
        "--add-data", str(ROOT / "evidence/receiver-zero.zip") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-continuity.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-continuity-repeat.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-continuity-traced.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-kernel.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-kernel-offset.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-continuity-traced-repeat.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-continuity-offset-repeat.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-kernel-traced-repeat.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-kernel-offset-repeat.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-continuity-offset.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-wrist.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/watchdog-a.txt") + ":evidence",
        "--add-data", str(ROOT / "evidence/watchdog-b.txt") + ":evidence",
        "--add-data", str(ROOT / "evidence/watchdog-c.txt") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-timer-linux.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-timer-layout.json") + ":evidence",
        "--add-data", str(ROOT / "native/timer_layout.c") + ":native",
        "--add-data", str(ROOT / "native/watchdog.c") + ":native",
        "--add-data", str(ROOT / "native/motion.c") + ":native",
        "--add-data", str(ROOT / "native/signal_links.c") + ":native",
        "--add-data", str(ROOT / "native/continuity.c") + ":native",
        "--add-data", str(ROOT / "native/projection.c") + ":native",
        "--add-data", str(ROOT / "native/pulse_race.c") + ":native",
        "--add-data", str(ROOT / "LICENSE") + ":.",
        *[item for name in ("package.json", "README.md", "extension.cjs", "adapter.mjs")
          for item in ("--add-data", str(ROOT / "tools/pulse-debug" / name) + ":tools/pulse-debug")],
        "--add-data", str(ROOT / "evidence/pulse-race-1.txt") + ":evidence",
        "--add-data", str(ROOT / "evidence/pulse-race-2.txt") + ":evidence",
        "--add-data", str(ROOT / "evidence/pulse-race-host.txt") + ":evidence",
        "--add-data", str(ROOT / "evidence/pulse-race-builds.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-sensors-no-sequence.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-sensors.json") + ":evidence",
        "--add-data", str(ROOT / "native/sensor_guard.c") + ":native",
        "--add-data", str(ROOT / "native/clock_replay.c") + ":native",
        "--add-data", str(ROOT / "evidence/qnx-keylab.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-keylab-repeat.json") + ":evidence",
        "--add-data", str(ROOT / "tools/check_keylab.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_cache_map.mjs") + ":tools",
        "--add-data", str(ROOT / "evidence/qnx-cache.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-cache-10k.json") + ":evidence",
        "--add-data", str(ROOT / "tools/probe_files.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/check_organ_replay.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/replay_cache.mjs") + ":tools",
        "--add-data", str(ROOT / "evidence/qnx-priority-repeat.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-priority.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-recovery.json") + ":evidence",
        "--add-data", str(ROOT / "native/queue_probe.c") + ":native",
        "--add-data", str(ROOT / "tools/queue_microscope.mjs") + ":tools",
        "--add-data", str(ROOT / "evidence/queue-probe-target.json") + ":evidence",
        "--add-data", str(ROOT / "native/frame_budget.awk") + ":native",
        "--add-data", str(ROOT / "tools/frame_budget.mjs") + ":tools",
        "--add-data", str(ROOT / "evidence/frame-budget-target.json") + ":evidence",
        "--add-data", str(ROOT / "native/paint_queue.awk") + ":native",
        "--add-data", str(ROOT / "tools/paint_queue.mjs") + ":tools",
        "--add-data", str(ROOT / "evidence/paint-queue-target.json") + ":evidence",
        "--add-data", str(ROOT / "native/display_clock.c") + ":native",
        "--add-data", str(ROOT / "evidence/display-clock.json") + ":evidence",
        "--add-data", str(ROOT / "tools/receiver_clock.mjs") + ":tools",
        "--add-data", str(ROOT / "tools/refresh_audit.mjs") + ":tools",
        "--add-data", str(ROOT / "native/refresh_phase.awk") + ":native",
        "--add-data", str(ROOT / "evidence/refresh-target.json") + ":evidence",
        *(item for name in ("regression-case.json", "regression-case-mixed.json", "rule-delta-nominal.json")
          for item in ("--add-data", str(ROOT / "evidence" / name) + ":evidence")),
        *(item for direction in ("absolute", "above", "below", "witness")
          for item in ("--add-data", str(ROOT / "evidence" / f"rule-sweep-{direction}.json") + ":evidence")),
        "--add-data", str(ROOT / "evidence/qnx-breakpoint-worker.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-brain-sections.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-bci-study.json") + ":evidence",
        # The portable diff tool verifies the upstream native sources and reproduces both transcripts.
        *(item for name in ("cerebral_model.h", "cerebral_model.c", "cerebral_target.c", "loadstep.h",
                            "loadstep_model.c", "loadstep_target.c", "pump_model.c", "pump_model.h")
          for item in ("--add-data", str(ROOT / "native" / name) + ":native")),
        "--add-data", str(ROOT / "evidence/qnx-cerebral-transcripts.json.gz") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-loadstep-transcripts.json.gz") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-cerebral.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-loadstep.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-pump.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-pump-transcripts.json.gz") + ":evidence",
        "--add-data", str(ROOT / "evidence/caliper-planes.bin.gz") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-caliper-checks.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-slice-stack.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-heart-sections.json") + ":evidence",
        "--add-data", str(ROOT / "evidence/qnx-heart-sections.ndjson.gz") + ":evidence",
        "--add-binary", str(native_dir / "ecg-delivery-host.exe") + ":build",
        "--add-binary", str(native_dir / "ecg-host.exe") + ":build", str(ROOT / "app.py"))
    shutil.copytree(PACK / "dist/ecg-backend", APP / "backend", dirs_exist_ok=True)
    notice = APP / "notices"
    notice.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "LICENSE", notice / "ECG-Replay-Lab-MIT.txt")
    shutil.copyfile(ROOT / "web/CINE-CREDITS.txt", notice / "Cardiac-MRI-media.txt")
    shutil.copyfile(ROOT / "web/THREE-LICENSE.txt", notice / "Three-MIT.txt")
    shutil.copyfile(ROOT / "web/BCI-CREDITS.txt", notice / "EEG-attribution.txt")
    shutil.copyfile(ROOT / "web/BRAIN-CREDITS.txt", notice / "Brain-anatomy-attribution.txt")
    shutil.copyfile(ROOT / "web/HEART-CREDITS.txt", notice / "Heart-anatomy-CC-BY-4.0.txt")
    shutil.copyfile(ROOT / "web/LUNG-CREDITS.txt", notice / "Lung-anatomy-attribution.txt")
    shutil.copyfile(Path(sys.base_prefix) / "LICENSE.txt", notice / "Python.txt")
    from importlib.metadata import distribution
    pkg = distribution("pyinstaller")
    for item in pkg.files or ():
        if str(item).endswith("licenses/COPYING.txt"):
            shutil.copyfile(pkg.locate_file(item), notice / "PyInstaller.txt")
            break


def bundle():
    # Explicit distribution list excludes machine-specific SSH credentials and the SDK.
    files = [APP / name for name in ("ECG Replay Lab.exe", "Microsoft.Web.WebView2.Core.dll",
             "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll",
             "WebView2-SDK-LICENSE.txt", "WebView2-SDK-NOTICE.txt")]
    files += sorted(p for folder in ("backend","notices") for p in (APP/folder).rglob("*") if p.is_file())
    for script in ("check_isolation.mjs", "check_fix.mjs", "check_receiver_ipc.mjs", "check_motion.mjs", "check_signal_links.mjs", "check_valve_delivery.mjs", "check_continuity.mjs", "check_projection.mjs", "check_watchdog.mjs", "check_race.mjs", "check_timer.mjs", "check_sensors.mjs", "check_clocks.mjs", "check_rollover.mjs",
                   "check_order.mjs", "compare_frames.mjs", "check_keylab.mjs", "check_cache_map.mjs", "replay_cache.mjs", "check_organ_replay.mjs", "verify-regression-case.mjs", "refresh_audit.mjs", "receiver_clock.mjs", "paint_queue.mjs", "frame_budget.mjs", "queue_microscope.mjs", "receipt_race.mjs", "policy_trial.mjs", "policy_window.mjs"):
        launcher = APP / "tools" / script
        launcher.parent.mkdir(exist_ok=True)
        launcher.write_text(f'import "../backend/_internal/tools/{script}";\n', encoding="utf-8")
        files.append(launcher)
    for name in ("valve_timeline.sql", "qnx_recovery.sql", "qnx_priority.sql", "qnx_cache.sql", "qnx_keylab.sql", "qnx_order.sql"):
        query = APP / "tools" / name
        shutil.copyfile(ROOT / "tools" / name, query)
        files.append(query)
    examples = APP / "examples"
    examples.mkdir(exist_ok=True)
    for name in ("qnx-cache-map.json", "qnx-cache-brain.json", "qnx-order.json", "qnx-order-repeat.json", "qnx-renderers.json", "qnx-frame-diff.json", "qnx-patch.json", "qnx-rollover.json", "qnx-clocks.json", "qnx-sensors.json", "qnx-sensor-tests.json", "qnx-projection.json", "qnx-motion.json", "qnx-signal-links.json", "qnx-wrist-trial.json", "qnx-wrist-patch.json", "qnx-delivery.json", "qnx-builds.json", "qnx-isolation.json", "qnx-fix-validation.json", "qnx-receiver-ipc.json", "qnx-continuity.json", "qnx-continuity-repeat.json", "qnx-continuity-traced.json", "qnx-kernel.json", "qnx-continuity-offset.json", "qnx-kernel-offset.json", "qnx-continuity-traced-repeat.json", "qnx-continuity-offset-repeat.json", "qnx-kernel-traced-repeat.json", "qnx-kernel-offset-repeat.json", "qnx-wrist.json", "watchdog-a.txt", "watchdog-b.txt", "watchdog-c.txt",
                 "pulse-race-1.txt", "pulse-race-2.txt", "pulse-race-host.txt", "pulse-race-builds.json", "qnx-timer-linux.json", "qnx-timer-layout.json", "qnx-sensors-no-sequence.json", "qnx-keylab.json", "qnx-keylab-repeat.json", "qnx-cache.json", "qnx-cache-10k.json", "qnx-priority.json", "qnx-priority-repeat.json", "qnx-recovery.json", "qnx-one-bit.json", "replay-ci-job.html", "qnx-repeat-comparison.json", "qnx-repeat-candidate.json", "budget-2480.replay.zip", "no-worse-5840.replay.zip", "paired-ci.junit.xml", "qnx-tolerance-change.json", "qnx-cadence-repeat.json", "qnx-freshness-filmed.json", "qnx-doppler-pulse-live.json", "qnx-cerebral-filmed.json", "qnx-valve-pair-live.json", "qnx-circulation-live.json", "circulation-stale-report.json", "qnx-timing.trace.json", "qnx-timing-repeat.json", "qnx-timing-comparison.json", "qnx-timing-limit.json", "qnx-timing-profile.json", "qnx-profile-report.json", "qnx-profile-stdout.json.gz", "studio-pair-point.json", "studio-breakpoints.json", "studio-native-breakpoint-proof.json", "load-map-proof.json", "rule-sweep-absolute.json", "rule-sweep-above.json", "rule-sweep-below.json", "rule-sweep-witness.json", "regression-case.json", "regression-case-mixed.json", "rule-delta-nominal.json", "refresh-target.json", "display-clock.json", "paint-queue-target.json", "frame-budget-target.json", "frame-budget-window.csv", "queue-probe-target.json", "queue-probe-ipc.trace.json", "receipt-race-target.json", "receipt-race-pressure.csv", "frame-lineage.json", "beat-scan.json", "beat-scan.junit.xml", "pressure-residual.json", "policy-trial-case.json", "policy-window.json", "valve-timeline.trace.json", "valve-timeline-perfetto.csv"):
        example = examples / name
        shutil.copyfile(ROOT / "evidence" / name, example)
        files.append(example)
    instructions = APP / "Start here.txt"
    instructions.write_text("""ECG Replay Lab

Extract the entire folder, then open ECG Replay Lab.exe.

On the Dashboard select 3D replay, then Take a tour. Choose Auto-play for the walkthrough.
Use Replay fault to stop at 6.720 s. Select Replay IPC and Optical to inspect the timing.
All tools > Dashboard returns to the console. The 3D replay uses saved QNX recordings.
Open Organ replay on the Dashboard to inspect the other recorded QNX experiments.

In Build check > 20K packets, select Isolate failure. Remove packet #19998,
restore all three, then show the corrected build. These are saved C results.
With Node.js 22.12 or newer, verify all 28 results and export the three-packet test.

node tools/check_isolation.mjs --zip receiver.zip

In Test a fix, compare the 3-packet test with all 20,000 updates.
Use Next error to see the QNX app skip slot zero. Show corrected build
keeps the same packet selected. The trial command exits 1 by design.
node tools/check_fix.mjs --example trial --html Trial.html
node tools/check_fix.mjs --example guard --html Corrected.html

Choose Trace QNX to follow a message between two QNX processes.
Use Run 2 to see the same request on a second execution.
node tools/check_receiver_ipc.mjs --example trial --html Trace.html
node tools/check_receiver_ipc.mjs --example guard --perfetto fixed.perfetto.json

In QNX monitor, choose Organ inspector and Trace a fault. Open Base detail at frame 300, then Check & retry.
Select an organ to see its QNX worker. Debug Copilot uses local evidence and works offline.
With Node, run node tools/check_motion.mjs --policy sequence --html Wrong-worker.html to save the expected failure.
Run node tools/check_motion.mjs --policy route to verify the retry.
In Signal alignment, select Pairs to see which wrist ID the simulated oxygen packet references.
Follow a frozen sample, then compare the individual and linked checks. Open QNX trace to see both publishers.
Run node tools/check_signal_links.mjs --policy fields --display pairs --html Signal-links.html for the expected failure.
Run node tools/check_signal_links.mjs --policy linked to verify the linked checks.
Run node tools/check_signal_links.mjs --trace signals.trace.json to inspect the fault run in Perfetto.
Open Valve in the QNX monitor and select Valve check to compare both displays.
The same check runs with node tools/check_valve_delivery.mjs --budget-us 239944.
Choose QNX recovery, then Mark missing and Retry request. Compare Worker exit with Timeout.
Trace JSON exports a single run. In Perfetto, open the exported trace and run tools/qnx_recovery.sql.
One-bit test compares four QNX lung models. Select Restore source to replay the control.
Priority lab compares Fixed with Inherit on CPU 0. Select Zoom to first reply to see which server answered first.
Export a Perfetto trace and run tools/qnx_priority.sql. Change the budget and export JUnit for each policy.
Reduce 10k requests isolates the two inputs behind a wrong lung binding. Compare First only,
Second only and Both, then choose Try sample identity. Save the two requests to requests.json.
Use Open test for a QNX run from examples. Use Perfetto with tools/qnx_cache.sql for the IPC intervals.

Choose Pair map to explore 474,609 ordered transitions. The four orange points in Brain with Text + time
show two clock positions in both directions. Select a point and choose Replay pair to test it in isolation.

Open Key lab and choose Add Waveform to fix 1,848 wrong pairs in the two-worker replay.
Use Timing to inspect QNX replies. Export Perfetto and run tools/qnx_keylab.sql for the three intervals.
Evidence offers a full Node suite with an editable cacheKey function. Choose 7-bit example to see a counter wrap.

In QNX monitor, choose Replay incident or Compare gap. Recording B has delayed frames, even when the pulse path receives all 420.
From this folder, run node tools/check_continuity.mjs --recording B to reproduce the timing failure. Add --max-delay-ms off to check loss alone.
Select Kernel in the monitor to inspect a real QNX SEND wait and compare the timer experiment.
Open X-ray, select Subtract and then First match to compare two synthetic screens at the same recorded instant.
Run node tools/check_projection.mjs --at peak --max-pixel-delta 0 --html Film-gap.html to save the expected failure. With --at rejoin and a new output name, the exact-pixel check passes.
In Run scan, choose Screen refresh to replay synchronized display ticks. Run node tools/check_projection.mjs --scan --max-pixel-delta 8 --refresh-hz 60 --max-refresh-hits 0 --html Refresh.html to inspect the first common backup sequence and the later mismatch.
Run node tools/check_projection.mjs --scan --max-pixel-delta 8 --max-duration-ms 960 --html Duration.html to review all receipt intervals. The example exceeds its budget by 129.356 microseconds.
Add --html delay.html to open a new offline report at the slowest frame of the early run. The template is bundled.
In Wrist replay, choose Follow signal for the QNX display watchdog. Compare receivers, tune on A, test on B and try the one-vCPU repeat C.
In Pulse race, open Debug C to step through a recorded retry or save a VS Code case. Reproduce with node tools/check_race.mjs --guard pending (expected exit 1), then --guard both (exit 0).
Run node tools/check_watchdog.mjs --auto for the first two recordings. Add --capture C --proof witness.json to reproduce the expected repeat failure.
Open Sensor lab in Organ replay. At the left wrist the value is identical for
two different packets. Test a guard shows which packet checks catch the replay
and which also catch isolated field changes. Use QNX evidence for the source
and Trace + SARIF for the exact positions of the broken packet fields.

Optional commands for Node.js 22+ in this extracted directory
node tools/check_sensors.mjs
node tools/check_sensors.mjs --faults --diagnostics --diagnostic-kit packet-issues.zip
node tools/check_sensors.mjs --faults --guard strict --unit packet.c --junit strict.xml
node tools/check_clocks.mjs
node tools/check_rollover.mjs --rule half

The deliberate --faults example exits 1. With --guard, the exit code grades
the guard. Pick unused output filenames each time.

node tools/check_order.mjs --list
node tools/check_order.mjs --policy versioned --test renderer.test.mjs --c-test renderer.c
node renderer.test.mjs --save frames.json
node tools/check_order.mjs --observed frames.json --against versioned

Open Patch lab in Organ replay. Play both runs the same replies through the original
and patched renderers. Apply guard keeps newer frames visible in all 720 orders.
Select Same score to find a new failure even when the total number stays unchanged.
The shift example deliberately exits 1. Choose new paths for the ZIP files.

node tools/compare_frames.mjs --kit guard.zip
node tools/compare_frames.mjs --scenario shift --kit shift.zip
node tools/compare_frames.mjs --before before.json --after after.json --junit after.xml

node tools/check_keylab.mjs --list
node tools/check_keylab.mjs --fields pid,waveform,index --test key.test.mjs --full-test key.all.test.mjs
node --test key.test.mjs key.all.test.mjs
node tools/check_cache_map.mjs --key time --widget brain --first-failure brain.json
node tools/check_cache_map.mjs --key identity --junit map.xml
node tools/replay_cache.mjs --verify examples/qnx-cache-10k.json --key text --readouts original.json
node tools/replay_cache.mjs --suite original.json --key text --out cases
node tools/replay_cache.mjs --replay cases/02-lungs.json --key time --junit failing.xml
node tools/replay_cache.mjs --replay cases/02-lungs.json --key identity --junit fixed.xml
Both time-key tests should exit 1. Both identity checks should exit 0. Choose new output paths for each run.

Open Replay CI inspector on the Dashboard. The host verifies the bundled QNX transcripts and opens the failed no_worse@5840ms check. Select Budget at the same instant to inspect the passing assertion. Use Save replay bundle to hand the selected check, case and JUnit report to another developer. Use Open case to reopen the ZIP offline. From the extracted folder, enforce both gates with:
.\\backend\\ecg-backend.exe --verify-origin-window .\\examples\\no-worse-5840.replay.zip --comparison-junit result.xml --require-native-pass --require-no-worse-in-band
Choose Compare captures and then Compare recorded rerun. The four original worker streams have 32032 measured values and match a separately acquired QNX run. To enforce distinct receipts and exact agreement in CI:
.\\backend\\ecg-backend.exe --verify-origin-window .\\examples\\no-worse-5840.replay.zip --compare-capture .\\examples\\qnx-repeat-candidate.json --require-independent-repeat --repeat-json repeat.json

The JUnit example above writes 82 checks and exits 1. Run the same command on examples/budget-2480.replay.zip for a separate passing study with 22 checks and exit 0.
In Tracer source map, choose Minimize input to find the shortest passing tag omission. Paired replay aligns the two QNX brain simulations. Drag either brain to rotate both. Choose Section, select a plane and adjust its offset in millimetres to cut the registered mesh in both views. Use --compare-replays and --comparison-csv on a saved change to reproduce the crossover. Tolerance sweep compares 26 settings. Inspect a change, rerun both input choices on QNX and save the paired comparison. Use --tolerance-sweep with --verify-origin-window to replay it offline. Choose a readout tolerance to search the entire band. Export investigation saves the tolerance with the QNX transcripts. Timing margin follows that fixed omission across the recorded readouts. Add --require-margin-ms 80 to verify 80 ms on each side of the saved target. Verify an exported case with .\\backend\\ecg-backend.exe --verify-origin-window case.json.
In Cerebral tracer transit, select Trace source intervals to isolate a 20 ms input. Verify an exported point with .\\backend\\ecg-backend.exe --verify-origin point.json.
Open Lung mechanics and select Follow tracer to brain. Use .\\backend\\ecg-backend.exe --verify-transit recording.json --at-ms 6000 to inspect an exported sample.
Select Lung mechanics on the Dashboard to replay two verified QNX airway resistance cases. To check an exported breath offline, run .\\backend\\ecg-backend.exe --verify-ventilation recording.json. Select Virtual echo to inspect synchronized B-mode, M-mode and valve flow, or export a synthetic DICOM cine.
Requires 64-bit Windows with Microsoft Edge WebView2 Runtime and .NET Framework 4.8.
Run the host regression CLI in PowerShell from this folder:
.\\backend\\ecg-backend.exe --diff .\\examples\\qnx-circulation-live.json
.\\backend\\ecg-backend.exe --diff .\\examples\\qnx-circulation-live.json --report .\\examples\\circulation-stale-report.json
Exit codes are 0 for a match, 1 for a detected regression, and 2 for invalid inputs. Use --diff --help for the candidate and report options.
In Rule sensitivity, choose Review regression case under Neighborhood budget. Open examples/regression-case.json to inspect the recorded failure, its guest replies and its source beat offline.
Choose the threshold + hold example in Regression case to see the added and removed samples, then open Two-load replay for synchronized anatomy. Export the interval table with --delta-csv. Use --nominal-proof examples/rule-delta-nominal.json with examples/regression-case-mixed.json to verify the direct A/B check.
Open Paint cost sweep and scroll to Adjacent paint costs. Select an interval to inspect both valves. Export the Perfetto trace or open examples/valve-timeline.trace.json in the sweep to restore its cursor. To check this trace against QNX evidence, run:\nnode tools/policy_window.mjs examples/policy-window.json --verify-trace examples/valve-timeline.trace.json\nUse tools/valve_timeline.sql in Perfetto to inspect the disagreement intervals.\nSelect Event review, then Paint cost sweep, to test one policy across every sampled render cost. From the extracted folder run:\nnode tools/policy_window.mjs examples/policy-window.json --channel brain --max-delta-mmhg 0.33 --max-age-ns 60000000\nSelect Event review, then Queue policy trial, to compare FIFO and Keep latest using the same QNX reads. Test a cerebral pressure and freshness allowance together:\nnode tools/policy_trial.mjs examples/policy-trial-case.json --channel brain --max-delta-mmhg 0.33 --max-age-ns 60000000\nSelect Event review, then Pressure residuals, to find pressure differences while the two valves agree. Print the archived audit:\nnode tools/receipt_race.mjs --pressure-residual --proof examples/receipt-race-target.json\nOpen Event review on the Dashboard, then select 13-beat valve scan in Run evidence. Reproduce the 26 beat and resistance combinations and apply a 19 ms per-cell budget:\nnode tools/receipt_race.mjs --beat-scan --max-disagreement-ns 19000000 --proof examples/receipt-race-target.json\nSelect Trace displayed frames on the Dashboard to inspect the original and retimed frame at the same cursor. To print its verified native rows offline:\nnode tools/receipt_race.mjs --lineage --cursor-ns 519959089 --proof examples/receipt-race-target.json\nOpen Receipt race in Frame budget and step one nanosecond across the promotion boundary. Verify its native evidence using Node.js:\nnode tools/receipt_race.mjs --proof examples/receipt-race-target.json --require-flip\nChoose Queue microscope in Frame budget to step through the tagged pulse and compare the two paint queues. Verify the archived QNX IPC proof with Node.js:\nnode tools/queue_microscope.mjs --probe examples/queue-probe-target.json\nOpen Frame budget on the Dashboard. On reference beat 4, step from 18.75 to 19.00 to 19.25 ms to see a split-valve frame disappear and return. Test this range from the extracted folder:\nnode tools/frame_budget.mjs --run reference --policy latest --beat 4 --min-us 18750 --max-us 19250 --require-all-visible\nOpen Renderer queue on the Dashboard to test FIFO and Keep latest on the same measured QNX trace. Reproduce beat 4 with Node.js:\nnode tools/paint_queue.mjs --run stall --beat 4 --cost 8 --policy fifo --time 520 --require-gap\nOpen Receiver clock on the Dashboard to replay an actual QNX receiver pause against the valve cutaway and brain section. Replay the measured timing gate with Node.js:\nnode tools/receiver_clock.mjs --run stall --max-gap-ms 32\nOpen Display refresh under Dashboard > Run evidence. In beat 4, compare 16 ms frames at phase 0 and phase 4. Check the same policy offline with Node.js:\nnode tools/refresh_audit.mjs --beat 4 --period 16 --phase 4 --require-visible\nThe case verifier also runs offline with Node.js (tested on version 24). From this extracted folder run:
node tools/verify-regression-case.mjs examples/regression-case.json --gate
A verified failing case exits 1 with --gate, or 0 in verification mode. An invalid file exits 2.
In Afterload map, open Rule sensitivity to inspect 99 threshold and hold settings for each direction. Select a cell, then open its map. The examples folder includes the three QNX sweeps for offline verification.
From Simulation studio select Load map to compare recorded 75% and 145% resistance protocols. Open examples/load-map-proof.json under QNX cross-check to verify both scanner replies and the full sampled map offline.
In Simulation studio, Trigger scope aligns the confirmed events for sample-by-sample comparison. Choose Rule & receipt to inspect the trigger, then Export CSV to save the aligned pressure samples.
In the Breakpoints window, QNX cross-check compares a native worker against Studio. Use Open proof to inspect examples/studio-native-breakpoint-proof.json. The Windows backend option --check-breakpoint-receipt verifies the native receipt offline.
In Simulation studio, select Compare > Breakpoints. Open examples/studio-breakpoints.json to restore a captured pressure breakpoint and its native trigger list. Continue runs the model clock to the next matching sample.
Simulation studio > Compare overlays the two native cerebral pressure responses. Select Open point and choose examples/studio-pair-point.json to restore the filmed pressure difference and its QNX receipts.
Timing profile on the Dashboard plots 12 recorded runs. Inspect the slowest observed call or collect a new batch on a connected guest. Use --profile-timing to replay the CI report and check the packed native stdout in examples.
Compare two captures in QNX IPC timing and select Open measured pair to try the offline example. The --compare-timing command replays the same per-call timing budget in CI.
Open QNX IPC timing from the Dashboard to inspect each acquisition and export a Perfetto trace. In an extracted bundle, examples/qnx-timing.trace.json contains the timing from examples/qnx-circulation-live.json.
Open Heart–brain simulation on the Dashboard to see both organs on one beat clock. Select beat 8 and replay the interval from the aortic valve opening to the cerebral bed pressure peak. Examples/qnx-circulation-live.json restores the filmed three-run study. Choose Brain section to cut through the named internal structures. The EEG communication switch in this station replays a separate public motor-imagery recording.
Open Heart to brain on the Dashboard to compare cerebral pressure and flow at two arterial compliances with the same aortic input. Host mode opens the archived QNX studies. In connected mode, Run pair on QNX collects two fresh native receipts.
Open Valve timing on the Dashboard to compare both afterload settings at the same instant. Choose Replay opening gap to watch both valves, or Run both on QNX to acquire two new native records.
Open Afterload challenge on the Dashboard to watch 13 continuous beats respond to a resistance change. Choose the 75% or 145% experiment, then play, scrub or run it on a connected QNX target. Save run exports the active guest result.
Choose Bench rounds on the Dashboard to open the bundled three-station study. Run on QNX collects three new guest receipts. Save session keeps the full JSON and Export case sheet saves a printable offline report. Under Pressure replay, use Inspect decision for the original packet, timer counters and raw QNX reply. Save decision sheet exports the selected observation. Open this slot in pressure lab carries the same case and slot into incident review.
Open Cerebral replay studio on the Dashboard and select Ask this replay. Local AI starts offline. API AI uses OpenAI GPT-5.4 mini with an internet connection and a key. Enter a key for the current page, or configure OPENAI_API_KEY in the environment before starting the app. API questions send selected replay measurements and up to four recent exchanges to OpenAI. Switching to Local AI clears the API chat and any entered key.
Open examples/replay-ci-job.html directly to inspect the first failed assertion and download its replay. To generate the same CI artifacts from the Windows command line, run
.\\backend\\ecg-backend.exe --run-replay-ci .\\examples\\no-worse-5840.replay.zip --compare-capture .\\examples\\qnx-repeat-candidate.json --out-dir job-results
This example returns exit code 1 and writes its artifacts to a new or empty job-results folder.
The default software test bench runs offline on a local host monitor. Use the QNX connection instructions in the project README to connect the target monitor.
Open Flight recorder and choose First replay to inspect the bundled QNX capture. The recorder also includes a target trial that failed its cadence check.
Use Compare runs to inspect delivery intervals. Import examples/qnx-cadence-repeat.json to compare a third QNX trial.
Open Physiology for the interactive anatomical heart and electrode field. Use Inside heart to inspect linked sections and open Reference MRI to play recorded examples. Open Slice stack to review the two archived QNX scans, pin annotated sections and export a printable review. Open Cardiac pump to follow the flow, pressure and ventricular volume from a recorded QNX beat or request another resistance on your connected target. Open Pressure replay to inspect an archived monitor incident or capture a fresh run on the connected target. In Pressure replay, expand Inspect silent interval to see the native packet and timer counters. Choose Compare captures > Open saved JSON and open examples/qnx-freshness-filmed.json to compare a second QNX receiver run. These recorded cases work offline.
Open Virtual Doppler to measure the modeled outflow, change the probe angle or pulse rate, and trace stroke distance from a QNX I/Q capture. In Blind comparison, identify four changes from paired spectra and check your answers against each guest receipt. A connected guest can reacquire the disclosed pair. In Pulse microscope, inspect the four 8 kHz phase steps inside one 2 kHz interval, open a saved rate pair or export the selected pulse. Choose Open pair JSON and select examples/qnx-doppler-pulse-live.json to restore the marked interval from the filmed demonstration.
Open Policy Lab to inspect how a one-millisecond change in the silence timeout changes the decision on a captured QNX timer pulse.
The cardiovascular experiments use synthetic signals. The optional EEG switch uses a public PhysioNet research recording. Explicitly saved runs are stored in your local application data folder.
""", encoding="utf-8")
    files.append(instructions)
    output = BUILD / "ECG-Replay-Lab-Windows-x64.zip"
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for p in files:
            archive.write(p, Path("ECG Replay Lab") / p.relative_to(APP))
    print(output)


if __name__ == "__main__":
    if os.name != "nt" or sys.maxsize <= 2**32:
        sys.exit("Build this desktop bundle with 64-bit Python on Windows.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backend-only", action="store_true")
    parser.add_argument("--zip-only", action="store_true")
    args = parser.parse_args()
    if not args.zip_only:
        build_backend()
    if not args.backend_only:
        if not args.zip_only:
            shell = shutil.which("pwsh") or "powershell"
            run(shell, "-NoProfile", "-File", str(ROOT / "desktop/build_shell.ps1"))
        bundle()
