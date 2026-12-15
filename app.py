"""Run the offline ECG test bench on localhost or execute a saved plan."""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import threading
import time
from collections import deque
from functools import lru_cache
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from bench import ROOT, Bench, Bridge
from plans import PRESET, generate_plan, validate_plan
from run_library import RunLibrary
from stack_notes import SliceNotes, NoteConflict
from recorder import build_recording

ASSETS = {"/": ("index.html", "text/html"), "/index.html": ("index.html", "text/html"),
          "/style.css": ("style.css", "text/css"), "/app.js": ("app.js", "text/javascript"),
          "/simulation": ("simulation.html", "text/html"), "/simulation.css": ("simulation.css", "text/css"),
          "/simulation.js": ("simulation.js", "text/javascript")}
ASSETS.update({"/anatomy": ("simulation-home.html", "text/html"),
               "/simulation-home.css": ("simulation-home.css", "text/css"),
               "/simulation-trial.css": ("simulation-trial.css", "text/css"),
               "/delivery.css": ("delivery.css", "text/css"),
               "/organ-lab": ("organ-lab.html", "text/html"),
               "/organ-lab.css": ("organ-lab.css", "text/css"),
               "/organ-bit.css": ("organ-bit.css", "text/css"),
               "/organ-recovery.css": ("organ-recovery.css", "text/css"),
               "/organ-priority.css": ("organ-priority.css", "text/css"),
               "/organ-compare.css": ("organ-compare.css", "text/css"),
               "/organ-cache-view.css": ("organ-cache-view.css", "text/css"),
               "/organ-order.css": ("organ-order.css", "text/css"),
               "/organ-sensors.css": ("organ-sensors.css", "text/css"),
               "/replay-intro.css": ("replay-intro.css", "text/css"),
               "/organ-watchdog.css": ("organ-watchdog.css", "text/css"),
               "/thorax.bin": ("thorax.bin", "application/octet-stream"),
                "/projection.bin": ("projection.bin", "application/octet-stream"),
               "/pulmonary.bin": ("pulmonary.bin", "application/octet-stream"),
               "/heart-light.bin": ("heart-light.bin", "application/octet-stream"),
               "/studio-light.bin": ("studio-light.bin", "application/octet-stream"),
               "/signal-link.css": ("signal-link.css", "text/css"),
               "/motion.css": ("motion.css", "text/css"),
               "/continuity.css": ("continuity.css", "text/css"),
               "/organ-race.css": ("organ-race.css", "text/css"),
               "/lab-tour.css": ("lab-tour.css", "text/css"),
               "/organ-wrist.css": ("organ-wrist.css", "text/css"),
               "/organ-body.css": ("organ-body.css", "text/css"),
               "/organ-order-wrap.css": ("organ-order-wrap.css", "text/css"),
               "/organ-key-view.css": ("organ-key-view.css", "text/css"),
               "/organ-reducer.css": ("organ-reducer.css", "text/css"),
               "/body-atlas.bin": ("body-atlas.bin", "application/octet-stream"),
               "/forearm.bin": ("forearm.bin", "application/octet-stream"),
               "/signal-scan.bin": ("signal-scan.bin", "application/octet-stream"),
               "/lung-surfaces.bin": ("lung-surfaces.bin", "application/octet-stream")})
for asset in ("simulation-entry.js", "simulation-view.js", "simulation-data.js", "simulation-pairs.js", "simulation-bench.js", "simulation-ui.js",
              "simulation-plots.js", "simulation-scene.js", "simulation-materials.js", "simulation-vessel.js", "simulation-ipc.js", "simulation-debug.js", "frame-assistant.js", "frame-assistant-ui.js",
              "simulation-trial.js", "wrist-trial.js", "delivery-data.js", "delivery-kit.js", "delivery-view.js", "delivery-chart.js", "delivery-compare.js", "delivery-review.js", "delivery-review-ui.js", "delivery-isolation.js", "delivery-isolation-ui.js",
              "delivery-validation.js", "delivery-validation-example.js", "delivery-validation-ui.js", "delivery-ipc.js", "delivery-ipc-ui.js", "delivery-timing-ui.js",
              "reply-limit.js", "reply-limit-ui.js", "evidence-topics.js", "reply-assistant.js", "reply-assistant-ui.js",
              "organ-circuit.js", "organ-scan.js", "organ-routing.js", "organ-bit.js", "organ-bit-data.js",
              "organ-recovery.js", "organ-recovery-data.js",
              "organ-guest.js", "organ-priority.js", "organ-priority-data.js", "organ-priority-sweep.js", "organ-experiment.js", "organ-trace.js", "organ-inspector.js", "organ-compare.js", "organ-compare-data.js", "organ-compare-plot.js",
              "organ-cache-guest.js", "organ-cache-view.js", "organ-cache-map.js", "organ-order.js", "organ-order-tools.js", "organ-order-c.js", "organ-order-reference.js", "organ-order-case.js", "organ-order-diff.js", "organ-order-patch.js", "organ-order-kit.js", "organ-order-patch-view.js", "organ-order-wrap.js", "organ-order-wrap-c.js", "organ-order-wrap-proof.js", "organ-order-wrap-tools.js", "organ-order-wrap-view.js", "organ-body.js", "organ-body-data.js", "organ-body-tools.js", "organ-body-layers.js", "organ-body-plots.js", "organ-body-image.js", "organ-body-template.js", "organ-sensors.js", "organ-sensor-data.js", "organ-sensor-tools.js", "organ-sensor-policy.js", "organ-sensor-guard.js", "organ-wrist-data.js", "organ-wrist-view.js",
              "organ-flight.js", "organ-watchdog.js", "organ-watchdog-tour.js", "organ-watchdog-plot.js", "organ-watchdog-tools.js", "watchdog-data.js", "watchdog-report.js", "timer-check.js", "organ-monitor.js", "organ-monitor-view.js", "organ-sensor-diagnostics.js", "organ-sensor-trace.js", "organ-sensor-template.js", "organ-sensor-plot.js", "organ-sensor-image.js", "organ-manikin.js", "organ-order-report.js", "organ-order-plots.js", "organ-order-view.js", "organ-keylab.js", "organ-key-timing.js", "organ-key-compare.js", "organ-key-view.js", "organ-reducer-data.js", "organ-reducer.js", "organ-lab.js", "organ-location.js", "organ-data.js", "organ-lungs.js", "organ-proof.js", "organ-panel.js",
              "replay-api-transport.js", "replay-question-dialog.js", "replay-intro.js", "signal-scan.js", "organ-assets.js", "organ-arrival.js", "organ-timing.js", "continuity.js", "continuity-film.js", "projection.js", "projection-scan.js", "projection-refresh.js", "motion-data.js", "motion-report.js", "motion-loop.js", "motion-valve.js", "motion-scene.js", "motion-inspector.js", "motion-guide.js", "signal-link-data.js", "signal-link-report.js", "signal-link-view.js", "signal-link-plot.js", "signal-link-pairs.js", "signal-link-proof.js", "motion-copilot.js", "motion-assistant.js", "continuity-refresh.js", "continuity-scan.js", "continuity-scene.js", "continuity-valve.js", "continuity-card.js", "continuity-kernel.js", "continuity-inspector.js", "continuity-debug.js", "continuity-data.js", "continuity-display.js",
              "continuity-tools.js", "continuity-report.js", "organ-race.js", "pulse-race.js", "pulse-debug.js", "organ-race-dev.js", "lab-tour.js", "organ-tour.js", "replay-tour.js", "replay-theatre.js", "replay-scrub.js", "replay-dock.js", "replay-theatre-brain.js", "three.module.js", "OrbitControls.js", "scene-room.js", "scene-rig.js", "physiology.js",
              "refresh-data.js", "refresh-lab.js", "display-refresh.js",
              "receiver-clock.js", "receiver-clock-data.js", "receiver-anatomy.js",
              "origins.js", "brain-section-scene.js", "brain-slice-geometry.js", "brain-section-plate.js", "paired-gate-inspector.js", "paired-brain.js", "comparison-workspace.js", "comparison-view.js", "replay-comparison.js", "sweep-study.js", "window-workspace.js", "window-view.js", "origin-window.js", "origin-view.js", "origin-model.js", "origin-proof.js",
              "transit.js", "transit-view.js", "transit-data.js", "transit-scene.js",
              "lungs.js", "lung-scene.js", "lung-paths.js", "lung-plots.js",
              "echo-app.js", "echo-view.js", "echo-data.js", "echo-imaging.js", "echo-atlas.js", "echo-dicom.js",
              "policy-intervals.js", "policy-perfetto.js", "policy-interval-view.js", "policy-trace-import.js",
              "policy-window-app.js", "policy-window.js", "policy-window-data.js", "policy-window-anatomy.js",
              "policy-trial.js", "policy-trial-data.js", "policy-trial-app.js",
              "pressure-residual.js", "pressure-residual-data.js",
              "beat-scan.js", "beat-scan-data.js",
              "race-lineage-view.js", "race-lineage-data.js", "race-lineage-proof.js",
              "race-pressure-view.js", "race-pressure-data.js", "race-exposure.js", "race-exposure-view.js", "receipt-race.js", "receipt-race-data.js", "receipt-race-proof.js",
              "frame-budget.js", "frame-budget-data.js", "queue-microscope.js", "queue-microscope-data.js", "queue-probe-proof.js", "queue-ipc-trace.js",
              "paint-queue.js", "paint-queue-data.js", "paint-queue-trace.js",
              "rule-delta.js", "rule-delta-data.js", "rule-delta-proof.js", "twin-replay.js",
              "regression-case.js", "regression-case-data.js",
              "rule-sweep.js", "rule-sweep-data.js", "rule-sweep-budget.js", "rule-sweep-control.js", "rule-sweep-witness.js", "rule-sweep-witness-data.js",
              "load-map.js", "load-map-data.js", "load-map-evidence.js", "load-map-proof.js", "studio-load-link.js",
              "studio.js", "studio-data.js", "studio-scene.js", "studio-plots.js", "studio-eeg.js", "studio-trace.js", "studio-pair-data.js", "studio-pair-view.js", "studio-pair-point.js", "studio-breakpoint-data.js", "studio-breakpoint-view.js", "studio-breakpoint-report.js", "studio-native-breakpoint.js", "studio-native-check.js", "studio-trigger-scope.js", "studio-trigger-scope-data.js", "bci-data.js", "bci.js", "qnx-profile.js", "qnx-profile-control.js", "qnx-profile-data.js", "qnx-compare.js", "qnx-compare-data.js", "qnx-timeline.js", "qnx-timing-data.js", "host-waveforms.js", "circulation-diff.js", "circulation-caps.js", "circulation-contours.js", "circulation-section.js",
              "circulation.js", "circulation-data.js", "circulation-control.js", "circulation-plots.js",
              "circulation-scene.js", "circulation-raster.js",
              "native-pair.js", "brain-plots.js", "brain.js", "brain-scene.js", "brain-control.js", "brain-pair.js",
              "valves.js", "valve-timing.js", "valves-control.js", "valve-pair.js",
              "loadstep.js", "loadstep-plots.js", "loadstep-tracer.js", "loadstep-scene.js",
              "rounds.js", "rounds-controls.js", "rounds-report.js", "rounds-decision.js", "rounds-session.js", "decision-sheet.js",
              "doppler-pulse.js", "doppler-pulse-core.js", "doppler-pulse-source.js",
              "doppler-blind.js", "doppler-blind-core.js", "doppler-blind-repeat.js",
              "doppler.js", "doppler-spectrum.js", "doppler-probe.js", "doppler-review.js",
              "freshness.js", "freshness-clock.js", "freshness-files.js", "freshness-inspect.js", "pump.js", "pump-heart.js", "pump-sounds.js", "pump-repeat.js", "pump-report.js",
              "stack-caliper.js", "caliper-geometry.js", "caliper-check.js", "stack.js", "stack-view.js", "stack-check.js", "stack-review.js",
              "cardiac-scene.js", "cardiac-section.js", "section-view.js", "section-image.js", "section-input.js", "section-qnx.js", "reference-cine.js",
              "electrode-scene.js", "cardiac-model.js", "blind-spot.js"):
    ASSETS["/" + asset] = (asset, "text/javascript")
ASSETS.update({"/replay-theatre.css": ("replay-theatre.css", "text/css"),
               "/replay-scrub.css": ("replay-scrub.css", "text/css"),
               "/replay-dock.css": ("replay-dock.css", "text/css"),
               "/THREE-LICENSE.txt": ("THREE-LICENSE.txt", "text/plain"),
               "/app-icon.png": ("app-icon.png", "image/png"), "/runs": ("runs.html", "text/html"),
               "/runs.css": ("runs.css", "text/css"), "/runs.js": ("runs.js", "text/javascript"),
               "/telemetry.css": ("telemetry.css", "text/css"), "/telemetry.js": ("telemetry.js", "text/javascript")})


ASSETS.update({"/recorder": ("recorder.html", "text/html"), "/recorder.css": ("recorder.css", "text/css"),
               "/recorder.js": ("recorder.js", "text/javascript")})
ASSETS.update({"/policy": ("policy.html", "text/html"), "/policy.css": ("policy.css", "text/css"),
               "/policy.js": ("policy.js", "text/javascript"),
               "/policy-bench.js": ("policy-bench.js", "text/javascript")})
ASSETS.update({"/physiology": ("physiology.html", "text/html"), "/physiology.css": ("physiology.css", "text/css"),
               "/heart-anatomy.json": ("heart-anatomy.json", "application/json"),
               "/reference-cine.css": ("reference-cine.css", "text/css"), "/section-qnx.css": ("section-qnx.css", "text/css"),
               "/cine-four.mp4": ("cine-four.mp4", "video/mp4"), "/cine-short.mp4": ("cine-short.mp4", "video/mp4"),
               "/cine-credits": ("CINE-CREDITS.txt", "text/plain"),
               "/blind-spot.css": ("blind-spot.css", "text/css"), "/heart-credits": ("HEART-CREDITS.txt", "text/plain")})
ASSETS.update({"/stack": ("stack.html", "text/html"), "/stack.css": ("stack.css", "text/css"),
               "/stack-caliper.css": ("stack-caliper.css", "text/css"),
               "/stack-review.css": ("stack-review.css", "text/css")})
ASSETS.update({"/bci": ("bci.html", "text/html"), "/bci.css": ("bci.css", "text/css"),
               "/bci-credits": ("BCI-CREDITS.txt", "text/plain"),
               "/circulation-deep.json": ("circulation-deep.json", "application/json")})
ASSETS.update({"/lung-atlas.webp": ("lung-atlas.webp", "image/webp"), "/lung-credits": ("LUNG-CREDITS.txt", "text/plain")})
ASSETS["/comparison-view.css"] = ("comparison-view.css", "text/css")
ASSETS["/origin-window.css"] = ("origin-window.css", "text/css")
ASSETS.update({"/origins": ("origins.html", "text/html"), "/origins.css": ("origins.css", "text/css")})
ASSETS.update({"/transit": ("transit.html", "text/html"), "/transit.css": ("transit.css", "text/css"),
               "/transit-atlas.webp": ("transit-atlas.webp", "image/webp"), "/transit-credits": ("TRANSIT-CREDITS.txt", "text/plain")})
ASSETS.update({"/lungs": ("lungs.html", "text/html"), "/lungs.css": ("lungs.css", "text/css")})
ASSETS.update({"/echo": ("echo.html", "text/html"), "/echo.css": ("echo.css", "text/css")})
ASSETS["/policy-window"] = ("policy-window.html", "text/html")
ASSETS["/policy-window.css"] = ("policy-window.css", "text/css")
ASSETS["/policy-trial"] = ("policy-trial.html", "text/html")
ASSETS["/policy-trial.css"] = ("policy-trial.css", "text/css")
ASSETS["/pressure-residual.css"] = ("pressure-residual.css", "text/css")
ASSETS["/beat-scan.css"] = ("beat-scan.css", "text/css")
ASSETS["/receipt-race.css"] = ("receipt-race.css", "text/css")
ASSETS["/race-exposure.css"] = ("race-exposure.css", "text/css")
ASSETS["/queue-microscope.css"] = ("queue-microscope.css", "text/css")
ASSETS.update({"/frame-budget": ("frame-budget.html", "text/html"), "/frame-budget.css": ("frame-budget.css", "text/css")})
ASSETS.update({"/paint-queue": ("paint-queue.html", "text/html"), "/paint-queue.css": ("paint-queue.css", "text/css")})
ASSETS.update({"/receiver-clock": ("receiver-clock.html", "text/html"),
               "/receiver-clock.css": ("receiver-clock.css", "text/css"), "/receiver-anatomy.css": ("receiver-anatomy.css", "text/css")})
ASSETS.update({"/display-refresh": ("display-refresh.html", "text/html"),
               "/display-refresh.css": ("display-refresh.css", "text/css"), "/refresh-lab.css": ("refresh-lab.css", "text/css")})
ASSETS.update({"/regression-case": ("regression-case.html", "text/html"),
               "/rule-delta.css": ("rule-delta.css", "text/css"), "/twin-replay.css": ("twin-replay.css", "text/css"),
               "/regression-case.css": ("regression-case.css", "text/css")})
ASSETS.update({"/rule-sweep": ("rule-sweep.html", "text/html"), "/rule-sweep.css": ("rule-sweep.css", "text/css"),
               "/rule-sweep-control.css": ("rule-sweep-control.css", "text/css")})
ASSETS.update({"/load-map": ("load-map.html", "text/html"), "/load-map.css": ("load-map.css", "text/css"),
               "/load-map-proof.css": ("load-map-proof.css", "text/css")})
ASSETS.update({"/studio": ("studio.html", "text/html"), "/studio.css": ("studio.css", "text/css"),
               "/studio-trace.css": ("studio-trace.css", "text/css"), "/studio-pair.css": ("studio-pair.css", "text/css"),
               "/studio-breakpoint.css": ("studio-breakpoint.css", "text/css"),
               "/studio-native-breakpoint.css": ("studio-native-breakpoint.css", "text/css"),
               "/studio-trigger-scope.css": ("studio-trigger-scope.css", "text/css")})
ASSETS["/qnx-profile.css"] = ("qnx-profile.css", "text/css")
ASSETS["/qnx-compare.css"] = ("qnx-compare.css", "text/css")
ASSETS["/qnx-timeline.css"] = ("qnx-timeline.css", "text/css")
ASSETS["/host-waveforms.css"] = ("host-waveforms.css", "text/css")
ASSETS["/circulation-diff.css"] = ("circulation-diff.css", "text/css")
ASSETS["/circulation-section.css"] = ("circulation-section.css", "text/css")
ASSETS.update({"/circulation": ("circulation.html", "text/html"), "/circulation.css": ("circulation.css", "text/css"),
               "/circulation-context.json": ("circulation-context.json", "application/json"),
               "/circulation-preview.webp": ("circulation-preview.webp", "image/webp"),
               "/circulation-preview.mp4": ("circulation-preview.mp4", "video/mp4")})
ASSETS.update({"/brain": ("brain.html", "text/html"), "/brain.css": ("brain.css", "text/css"),
               "/brain-anatomy.json": ("brain-anatomy.json", "application/json"),
               "/brain-credits": ("BRAIN-CREDITS.txt", "text/plain")})
ASSETS.update({"/valves": ("valves.html","text/html"), "/valves.css": ("valves.css","text/css"),
               "/valves-control.css": ("valves-control.css","text/css")})
ASSETS.update({"/loadstep": ("loadstep.html", "text/html"), "/loadstep.css": ("loadstep.css", "text/css"),
               "/loadstep-scene.css": ("loadstep-scene.css", "text/css")})
ASSETS.update({"/pump": ("pump.html", "text/html"), "/pump.css": ("pump.css", "text/css"),
               "/pump-heart.css": ("pump-heart.css", "text/css"), "/pump-proof.css": ("pump-proof.css", "text/css")})
ASSETS.update({"/freshness": ("freshness.html", "text/html"), "/freshness.css": ("freshness.css", "text/css"),
               "/freshness-inspect.css": ("freshness-inspect.css", "text/css"), "/freshness-files.css": ("freshness-files.css", "text/css")})
ASSETS.update({"/rounds": ("rounds.html", "text/html"), "/rounds.css": ("rounds.css", "text/css"),
               "/rounds-controls.css": ("rounds-controls.css", "text/css"),
               "/doppler/pulses": ("doppler-pulse.html", "text/html"),
               "/doppler-pulse.css": ("doppler-pulse.css", "text/css"),
               "/doppler-pulse-source.css": ("doppler-pulse-source.css", "text/css"),
               "/doppler/blind": ("doppler-blind.html", "text/html"),
               "/doppler-blind.css": ("doppler-blind.css", "text/css"),
               "/doppler-blind-repeat.css": ("doppler-blind-repeat.css", "text/css"),
               "/doppler": ("doppler.html", "text/html"), "/doppler.css": ("doppler.css", "text/css"),
               "/doppler-probe.css": ("doppler-probe.css", "text/css"), "/doppler-review.css": ("doppler-review.css", "text/css")})
POLICY_FILES = {
    "/api/policy-window/archive": "policy-window.json",
    "/api/policy-trial/archive": "policy-trial-case.json",
    "/api/frame-budget/race/archive": "receipt-race-target.json",
    "/api/frame-budget/probe/archive": "queue-probe-target.json",
    "/api/timing/profile": "qnx-timing-profile.json",
    "/api/timing/reference": "qnx-circulation-live.json",
    "/api/timing/repeat": "qnx-timing-repeat.json",
    "/api/rounds/recording": "qnx-rounds.json",
    "/api/doppler/paired-example": "qnx-doppler-pair-live.json",
    "/api/doppler/control": "qnx-doppler-control.json",
    "/api/doppler/archive": "qnx-doppler.json",
    "/api/freshness/archive": "qnx-freshness.json",
    "/api/bci/archive": "qnx-bci-study.json",
    "/api/display-clock/archive": "display-clock.json",
    "/api/refresh/archive": "refresh-target.json",
    "/api/regression-case/mixed": "regression-case-mixed.json",
    "/api/regression-case/nominal-pair": "rule-delta-nominal.json",
    "/api/regression-case/example": "regression-case.json",
    "/api/rule-sweep/witness": "rule-sweep-witness.json",
    "/api/rule-sweep/absolute": "rule-sweep-absolute.json",
    "/api/rule-sweep/above": "rule-sweep-above.json",
    "/api/rule-sweep/below": "rule-sweep-below.json",
    "/api/breakpoint/archive": "qnx-breakpoint-worker.json",
    "/api/brain/section-archive": "qnx-brain-sections.json",
    "/api/brain/archive": "qnx-cerebral.json",
    "/api/origin-window/change-case": "qnx-tolerance-change.json",
    "/api/origin-window/repeat-example": "qnx-repeat-candidate.json",
    "/api/origin-window/robust-case": "qnx-robust-window.json",
    "/api/origin-window/archive": "qnx-origin-window.json",
    "/api/origins/opposing": "qnx-origin-opposing.json",
    "/api/origins/archive": "qnx-origin.json",
    "/api/transit/archive": "qnx-transit.json",
    "/api/ventilation/archive": "qnx-ventilation.json",
    "/api/loadstep/archive": "qnx-loadstep.json",
    "/api/pump/archive": "qnx-pump.json",
    "/api/pump/transcripts": "qnx-pump-transcripts.json.gz",
    "/api/sections/stack": "qnx-slice-stack.json",
    "/api/sections/caliper/proof": "qnx-caliper-checks.json",
    "/api/sections/stack/transcript": "qnx-slice-stack-transcript.json.gz",
    "/api/sections/archive": "qnx-heart-sections.json",
    "/api/sections/transcript": "qnx-heart-sections.ndjson.gz",
    "/api/policy/atlas": "qnx-policy-atlas.json",
    "/api/policy/trace": "qnx-policy-trace.json",
    "/api/policy/receipt": "qnx-policy-receipt.json",
    "/api/policy/target-proof": "qnx-policy-target-proof.json",
    "/api/policy/target-output": "qnx-policy-target-output.gz",
}
DEMO_RECEIPTS = {"pass": "qnx-flight-recorder.json", "fail": "qnx-instrumented-cadence-fail.json"}
MAX_RECEIPT_BYTES = 4 * 1024 * 1024


def renderer_study(station, clock, audit):
    return {"schema": f"ecg-{station}-study/v1", "clock": clock, "audit": audit}


@lru_cache(maxsize=1)
def passing_studio_report():
    from replay_ci_job import build_review
    from window_target import load_capture
    case = load_capture(ROOT / "evidence" / "budget-2480.replay.zip")[0]
    _, files = build_review(case)
    return files["review.html"]


def hosted_ci_report(route):
    control = route in ("/replay-studio/control", "/api/origin-window/ci-job-control")
    studio = route in ("/replay-studio", "/replay-studio/control")
    report = passing_studio_report() if control else (ROOT / "evidence/replay-ci-job.html").read_bytes()
    if route.startswith("/api/"):
        return report, "text/html", "replay-ci-control.html" if control else "replay-ci-job.html"
    study = b"control" if control else b"regression"
    report = report.replace(b'<html lang="en">', b'<html lang="en" data-replay-study="' + study + b'">', 1)
    report = report.replace(b"default-src 'none';", b"default-src 'none'; connect-src 'self';", 1)
    # Keep downloads local to the Windows shell and keep the archived HTML portable.
    bundle = b"/api/origin-window/ci-bundle-control" if control else b"/api/origin-window/ci-bundle-example"
    report = re.sub(b'href="data:application/zip;base64,[^"]+"', b'href="' + bundle + b'"', report, count=1)
    offline = b"/api/origin-window/ci-job-control" if control else b"/api/origin-window/ci-job-example"
    nav = (b'<a id="ci-job-dashboard" href="/">Dashboard</a>'
           b'<a id="ci-job-offline" href="' + offline + b'" download>Save offline report</a>')
    if studio:
        report = report.replace(b'<span class="brand-name">', b'<a id="open-simulation" class="brand-name" href="/anatomy" title="Back to simulation">', 1)
        report = report.replace(b'<span>ECG Replay <b>Lab</b></span></span>',
                                b'<span>ECG Replay <b>Lab</b><small>&larr; Simulation</small></span></a>', 1)
        nav = (b'<a id="open-continuity" href="/organ-lab?view=continuity&amp;walk=1" title="Watch one misrouted message and inspect the QNX trace">QNX inspector</a>'
               b'<a id="open-signal-flight" href="/organ-lab?view=sensors&amp;replay=watchdog">Signal flight</a>'
               b'<button type="button" id="play-opening" hidden>Play intro</button>'
               b'<a id="open-pulse-race" href="/organ-lab?view=sensors&amp;replay=watchdog&amp;panel=race&amp;demo=1" title="Watch the 20-second fix">Pulse race</a>'
               b'<a id="open-sensor-lab" href="/organ-lab?view=sensors">Sensor lab</a>'
               b'<a id="open-body-replay" href="/organ-lab?view=body">Body replay</a>'
               b'<a id="open-organ-lab" href="/organ-lab">Organ replay</a>'
               b'<a id="open-patch-lab" href="/organ-lab?test=order&amp;tab=patch">Patch lab</a>') + nav
        nav += (b'<a id="theatre-case-switch" href="/replay-studio">Open regression case</a>' if control else
                b'<a id="theatre-case-switch" href="/replay-studio/control">Open passing control</a>')
        # Only this hosted view loads atlas geometry, shaders and UI modules from this host.
        report = report.replace(b"style-src 'unsafe-inline'; script-src ", b"style-src 'self' 'unsafe-inline'; "
                                b"img-src 'self' data: blob:; script-src 'self' ", 1)
        report = report.replace(b"</head>", b'<link rel="stylesheet" href="/replay-theatre.css">'
                                b'<link rel="stylesheet" href="/replay-scrub.css">'
                                b'<link rel="stylesheet" href="/replay-dock.css">'
                                b'<link rel="stylesheet" href="/replay-intro.css">'
                                b'<link rel="stylesheet" href="/lab-tour.css">'
                                b'<script type="module" src="/replay-intro.js"></script>'
                                b'<script type="module" src="/replay-theatre.js"></script></head>', 1)
        report = report.replace(b'Offline \xc2\xb7 intent classifier', b'Offline \xc2\xb7 No key needed', 1)
        main = b'<main class="wrap">'
        report = report.replace(main, main + (ROOT / "web/replay-theatre.html").read_bytes(), 1)
        report = report.replace(b"<title>Paired replay CI report", b"<title>Cerebral replay studio", 1)
    else:
        nav += (b'<a id="ci-job-replay" href="/origins?workspace=window&amp;artifact=example#paired-ci">Open in 3D replay</a>'
                b'<a href="/replay-studio">Cerebral replay studio</a>')
    return report.replace(b"<!--ci-job-workbench-->", nav, 1), "text/html", None


def public_asset(route):
    """Serve registered workbench assets and their archived target evidence."""
    if route in ("/ci-job", "/replay-studio", "/replay-studio/control",
                 "/api/origin-window/ci-job-example", "/api/origin-window/ci-job-control"):
        return hosted_ci_report(route)
    if route in ("/downloads/receiver-ctest.zip", "/downloads/receiver-zero.zip"):
        name = route.rsplit("/", 1)[1]
        return (ROOT / "evidence" / name).read_bytes(), "application/zip", name
    if route == "/api/origin-window/ci-bundle-control":
        name = "budget-2480.replay.zip"
        return (ROOT / "evidence" / name).read_bytes(), "application/zip", name
    if route == "/api/origin-window/ci-bundle-example":
        name = "no-worse-5840.replay.zip"
        return (ROOT / "evidence" / name).read_bytes(), "application/zip", name
    if route in ("/api/paint-queue/archive", "/api/frame-budget/archive"):
        station = route.split("/")[2]
        directory = ROOT / "evidence"
        clock = json.loads((directory / "display-clock.json").read_bytes())
        audit = json.loads((directory / f"{station}-target.json").read_bytes())
        name = "renderer-queue" if station == "paint-queue" else station
        return renderer_study(station, clock, audit), "application/json", f"{name}-study.json"
    if route == "/qnx-watchdog.json":
        from tools.watchdog_resources import watchdog_resources
        return watchdog_resources(ROOT), "application/json", None
    if route == "/sensor-guard.txt":
        return (ROOT / "native/sensor_guard.c").read_bytes(), "text/plain", None
    if route == "/clock-replay.txt":
        return (ROOT / "native/clock_replay.c").read_bytes(), "text/plain", None
    if route in ("/qnx-circulation-live.json", "/qnx-ventilation.json", "/qnx-one-bit.json", "/qnx-recovery.json", "/qnx-priority.json", "/qnx-priority-repeat.json", "/qnx-cache.json", "/qnx-cache-10k.json", "/qnx-cache-map.json", "/qnx-cache-brain.json", "/qnx-order.json", "/qnx-order-repeat.json", "/qnx-renderers.json", "/qnx-frame-diff.json", "/qnx-patch.json", "/qnx-rollover.json", "/qnx-clocks.json", "/qnx-sensors.json", "/qnx-sensor-tests.json", "/qnx-projection.json", "/qnx-motion.json", "/qnx-signal-links.json", "/qnx-wrist-trial.json", "/qnx-lung-pairs.json", "/qnx-wrist-patch.json", "/qnx-delivery.json", "/qnx-builds.json", "/qnx-isolation.json", "/qnx-fix-validation.json", "/qnx-receiver-ipc.json", "/qnx-continuity.json", "/qnx-continuity-repeat.json", "/qnx-continuity-traced.json", "/qnx-kernel.json", "/qnx-continuity-offset.json", "/qnx-kernel-offset.json", "/qnx-continuity-traced-repeat.json", "/qnx-continuity-offset-repeat.json", "/qnx-kernel-traced-repeat.json", "/qnx-kernel-offset-repeat.json", "/qnx-wrist.json", "/qnx-sensors-no-sequence.json", "/qnx-keylab.json", "/qnx-keylab-repeat.json"):
        return (ROOT / "evidence" / route[1:]).read_bytes(), "application/json", None
    if route in POLICY_FILES:
        name = POLICY_FILES[route]
        mime = "application/gzip" if name.endswith(".gz") else "application/json"
        return (ROOT / "evidence" / name).read_bytes(), mime, name
    if route in ASSETS:
        name, mime = ASSETS[route]
        body = (ROOT / "web" / name).read_bytes()
        if mime == "text/html":
            if name == "organ-lab.html":
                body = body.replace(b"<!--local-nav-->", b'<a href="/">Dashboard</a>')
            body = body.replace(b"<!--policy-nav-->", b'<a href="/physiology">Physiology</a><a href="/policy">Policy Lab</a>')
            if name == "origins.html":
                body = body.replace(b"<!--window-capability-->", b'<meta name="minimum-window" content="1"><meta name="robust-window" content="1"><meta name="tolerance-sweep" content="1"><meta name="paired-replay" content="1"><meta name="anatomical-section" content="1"><meta name="paired-ci" content="1"><meta name="paired-ci-bundle" content="1"><meta name="paired-repeat" content="1"><meta name="replay-ci-job" content="1"><meta name="replay-questions" content="1"><link rel="stylesheet" href="/comparison-view.css"><link rel="stylesheet" href="/origin-window.css">')
            if name == "transit.html":
                body = body.replace(b"<!--origin-link-->", b'<a class="origin-link" id="transit-origins" href="/origins">Trace source intervals &#8599;</a>')
            if name == "lungs.html":
                body = body.replace(b"<!--tracer-transit-->", b'<a class="tracer-link" id="lung-transit" href="/transit">Follow tracer to brain &#8599;</a>')
            if name == "studio.html":
                body = body.replace(b"<!--echo-station-->", b'<a id="studio-echo" href="/echo" title="Open this cardiac waveform in Virtual echo">Virtual echo</a>')
            if name == "index.html":
                body = body.replace(b"<!--bmeg-imaging-->", b'<a class="rounds-shortcut" href="/lungs">Lung mechanics &#8599;</a><a class="rounds-shortcut" href="/echo">Virtual echo &#8599;</a>')
            if name == "policy-window.html":
                body = body.replace(b'id="pw-pair"', b'id="pw-pair" data-interval-timeline')
            if name in ("index.html", "policy-trial.html"):
                body = body.replace(b"<!--policy-window-->", b'<a id="policy-window-link" class="text-button" href="/policy-window">Paint cost sweep</a>')
            if name in ("frame-budget.html","index.html"):
                body = body.replace(b"<!--policy-trial-->", b'<a class="text-button" href="/policy-trial">Queue policy trial</a>')
            if name == "frame-budget.html":
                body = body.replace(b"<!--pressure-residual-->", b'<section id="fb-pressure-residual" class="fb-panel" aria-label="Pressure residuals"></section>')
                body = body.replace(b"</head>", b'<link rel="stylesheet" href="/pressure-residual.css"></head>')
                body = body.replace(b"<!--beat-scan-->", b'<section id="fb-beat-scan" class="fb-panel" aria-label="13-beat valve scan"></section>')
                body = body.replace(b"</head>", b'<link rel="stylesheet" href="/beat-scan.css"></head>')
                body = body.replace(b"<!--receipt-race-->", b'<section id="fb-race" data-frame-lineage class="fb-panel" aria-label="Receipt race"></section>')
                body = body.replace(b"</head>", b'<link rel="stylesheet" href="/receipt-race.css"><link rel="stylesheet" href="/race-exposure.css"></head>')
                body = body.replace(b"<!--queue-microscope-->", b'<section id="fb-microscope" class="fb-panel" aria-label="Queue microscope"></section>')
                body = body.replace(b"</head>", b'<link rel="stylesheet" href="/queue-microscope.css"></head>')
            if name == "regression-case.html":
                body = body.replace(b"<!--case-analysis-->", b'<link rel="stylesheet" href="/rule-delta.css" data-case-analysis>'
                                    b'<link rel="stylesheet" href="/twin-replay.css" data-refresh-station>')
            if name in ("index.html", "paint-queue.html"):
                body = body.replace(b"<!--frame-budget-->", b'<a class="text-button" href="/frame-budget">Frame budget</a>')
            if name == "receiver-clock.html":
                body = body.replace(b"<!--renderer-queue-->", b'<a href="/paint-queue">Renderer queue</a>')
            if name == "display-refresh.html":
                body = body.replace(b"<!--receiver-clock-->", b'<a href="/receiver-clock">Receiver clock</a>')
            if name == "index.html":
                body = body.replace(b"<!--replay-studio-->", b'<a id="qnx-monitor-link" class="station-tool" href="/organ-lab?view=continuity">'
                                    b'<span><strong>QNX monitor</strong><small>Frame delay and stream failover</small></span>'
                                    b'<b aria-hidden="true">&#8599;</b></a><a class="station-tool" href="/organ-lab"><span><strong>Organ replay</strong><small>Heart, lungs and brain</small></span><b aria-hidden="true">&#8599;</b></a>'
                                    b'<a id="replay-studio-link" class="station-tool" href="/replay-studio">'
                                    b'<span><strong>Cerebral replay studio</strong><small>3D &middot; QNX evidence &middot; Take a tour</small></span>'
                                    b'<b aria-hidden="true">&#8599;</b></a>')
                body = body.replace(b"<!--pressure-residual-->", b'<a class="text-button" href="/frame-budget?raceCost=19000&amp;raceAt=500959089#fb-pressure-residual">Pressure residuals</a>')
                body = body.replace(b"<!--beat-scan-->", b'<a class="text-button" href="/frame-budget?raceCost=19000&amp;raceAt=500959089#fb-beat-scan">13-beat valve scan</a>')
                body = body.replace(b"<!--paired-ci-->", b'<a class="qnx-compare-shortcut" href="/origins?workspace=window&amp;ms=5900&amp;side=left&amp;budget=0.03&amp;margin=400&amp;section=coronal&amp;depth=15&amp;readout=5840&amp;artifact=example#paired-ci">Replay CI inspector <span aria-hidden="true">&#8599;</span></a><a id="ci-job-link" class="qnx-compare-shortcut" href="/ci-job">CI job report <span aria-hidden="true">&#8599;</span></a><a id="ask-replay-link" class="qnx-compare-shortcut" href="/ci-job#ask-replay">Ask this replay <small>Local / API</small></a>')
                body = body.replace(b"<!--frame-lineage-->", b'<a class="qnx-compare-shortcut" href="/frame-budget?raceCost=19000&amp;raceAt=500959089&amp;traceNs=519959089&amp;load=75#fb-lineage">Trace displayed frames <span aria-hidden="true">&#8599;</span></a>')
                body = body.replace(b"<!--renderer-queue-->", b'<a class="text-button" href="/paint-queue">Renderer queue</a>')
                body = body.replace(b"<!--receiver-clock-->", b'<a class="text-button" href="/receiver-clock">Receiver clock</a>')
                body = body.replace(b"<!--refresh-station-->", b'<a class="text-button" href="/display-refresh">Display refresh</a>')
                body = body.replace(b"<!--physiology-shortcuts-->",
                    b'<nav class="studio-links" aria-label="Physiology simulations">'
                    b'<a class="pump-shortcut" href="/origins?workspace=window&amp;ms=5900&amp;side=left&amp;budget=0.03&amp;margin=400&amp;section=coronal&amp;depth=15#paired-replay">Paired cerebral replay <small>Explore two QNX runs in 3D</small><span aria-hidden="true">&#8599;</span></a>'
                    b'<a class="pump-shortcut" href="/origins">Tracer source map <small>Trace a cerebral sample</small><span aria-hidden="true">&#8599;</span></a>'
                    b'<a class="pump-shortcut" href="/transit">Cerebral tracer transit <small>Lung to cerebral vessels</small><span aria-hidden="true">&#8599;</span></a>'
                    b'<a class="pump-shortcut" href="/brain">Heart to brain <small>Cerebral pressure &amp; flow</small><span aria-hidden="true">&#8599;</span></a>'
                    b'<a href="/freshness">Pressure replay <small>QNX incident review</small><span aria-hidden="true">&#8599;</span></a>'
                    b'<a href="/doppler">Virtual Doppler <small>LV outflow probe</small><span aria-hidden="true">&#8599;</span></a>'
                    b'<a class="pump-shortcut" href="/valves">Valve timing <small>Compare two hearts</small><span aria-hidden="true">&#8599;</span></a>'
                    b'<a class="pump-shortcut" href="/loadstep">Afterload challenge <small>13-beat heart simulation</small><span aria-hidden="true">&#8599;</span></a>'
                    b'<a class="pump-shortcut" href="/pump">Cardiac pump <small>Pressure &amp; flow</small><span aria-hidden="true">&#8599;</span></a>'
                    b'<a href="/physiology?scene=heart&amp;play=1&amp;map=0">Cardiac activation <span aria-hidden="true">&#8599;</span></a>'
                    b'<a href="/stack">Slice stack <span aria-hidden="true">&#8599;</span></a>'
                    b'<a href="/physiology?scene=heart&amp;view=section">Inside heart <span aria-hidden="true">&#8599;</span></a>'
                    b'<a href="/physiology?scene=field">Electrode field <span aria-hidden="true">&#8599;</span></a></nav>')
        return body, mime, None
    return None


def serve(bench, port, desktop_stdin=False, library_dir=None, delivery_ssh=None):
    from delivery_target import DeliveryTarget, MAX_BYTES as MAX_DELIVERY_BYTES
    from section_live import SectionWorker, MAX_SECTION_BYTES
    from caliper_target import CaliperTarget
    from brain_section_target import BrainSectionTarget
    from breakpoint_target import BreakpointTarget
    from cerebral_target import CerebralTarget
    from window_target import WindowTarget, verify_document as verify_window_document
    from origin_target import OriginTarget, verify_document as verify_origin_document
    from transit_target import TransitTarget
    from ventilation_target import VentilationTarget
    from loadstep_target import LoadStepTarget
    from pump_target import PumpTarget
    from doppler_target import DopplerTarget
    from challenge_target import FreshnessTarget, inspect_export
    from rounds_proof import inspect_rounds
    freshness = FreshnessTarget(bench.bridge.section_ssh, guest_path=bench.bridge.guest_path)
    pump = PumpTarget(bench.bridge.section_ssh)
    brain_section = BrainSectionTarget(bench.bridge.section_ssh)
    breakpoint_worker = BreakpointTarget(bench.bridge.section_ssh)
    cerebral = CerebralTarget(bench.bridge.section_ssh)
    windows = WindowTarget(bench.bridge.section_ssh)
    origins = OriginTarget(bench.bridge.section_ssh)
    transit = TransitTarget(bench.bridge.section_ssh)
    ventilation = VentilationTarget(bench.bridge.section_ssh)
    loadstep = LoadStepTarget(bench.bridge.section_ssh)
    doppler = DopplerTarget(bench.bridge.section_ssh)
    section_worker = SectionWorker(bench.bridge.section_ssh)
    caliper_target = CaliperTarget(bench.bridge.section_ssh)
    library = RunLibrary(library_dir)
    notes = SliceNotes(library.path)
    previews = deque(maxlen=32)
    preview_lock = threading.Lock()
    ai_slots = threading.BoundedSemaphore(3)
    packets = DeliveryTarget(delivery_ssh or bench.bridge.section_ssh)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def send_body(self, code, body, mime="application/json", attachment=None):
            if not isinstance(body, bytes):
                body = json.dumps(body, separators=(",", ":"), allow_nan=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", mime + "; charset=utf-8" if mime.startswith("text/") or mime == "application/json" else mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            if mime == "text/html" and not attachment:
                self.send_header("Content-Security-Policy", "frame-ancestors 'self'")
            if attachment:
                self.send_header("Content-Disposition", f'attachment; filename="{attachment}"')
            self.end_headers()
            try:
                self.wfile.write(body)
            except (ConnectionError, OSError):
                pass

        def local(self):
            hosts = [f"{h}:{self.server.server_port}" for h in ("localhost", "127.0.0.1")]
            host = self.headers.get("Host")
            return host in hosts and self.headers.get("Origin", "http://" + str(host)) == "http://" + str(host)

        def ask_replay(self, payload):
            import replay_ai

            authorization = self.headers.get("Authorization")
            key = None
            if authorization is not None:
                match = re.fullmatch(r"Bearer ([!-~]{1,512})", authorization)
                if not match:
                    return self.send_body(400, {"error": "Check the format of your API key."})
                key = match[1]
            if not ai_slots.acquire(blocking=False):
                return self.send_body(429, {"error": "Other replay questions are running. Try again shortly."})
            try:
                answer = replay_ai.ask(payload, api_key=key)
            except replay_ai.ReplayAIError as exc:
                return self.send_body(exc.status, {"error": str(exc)})
            except (ValueError, TypeError, KeyError, RecursionError):
                return self.send_body(400, {"error": "Check the question and the selected replay sample."})
            except (OSError, RuntimeError):
                return self.send_body(503, {"error": "The replay service is unavailable. Try Local AI."})
            finally:
                ai_slots.release()
            return self.send_body(200, answer)

        def send_recording(self, route):
            try:
                if route == "/api/recorder/current":
                    receipt = bench.view(export=True)
                elif match := re.fullmatch(r"/api/recorder/saved/([0-9a-f]{32})", route):
                    receipt = library.get(match[1])
                elif match := re.fullmatch(r"/api/recorder/demo/(pass|fail)", route):
                    path = ROOT / "evidence" / DEMO_RECEIPTS[match[1]]
                    receipt = json.loads(path.read_bytes())
                else:
                    return self.send_body(404, {"error": "Recording not found."})
                self.send_body(200, build_recording(receipt))
            except FileNotFoundError:
                self.send_body(404, {"error": "Recording not found."})
            except (ValueError, RecursionError) as exc:
                self.send_body(400, {"error": str(exc)})
            except OSError as exc:
                self.send_body(503, {"error": str(exc)})

        def do_GET(self):
            if not self.local():
                return self.send_body(403, {"error": "Use the localhost address printed at startup."})
            route = urlsplit(self.path).path
            try:
                asset = public_asset(route)
            except (OSError, ValueError):
                return self.send_body(503, {"error": "This packaged asset is unavailable."})
            if asset:
                if route == "/anatomy":
                    asset = (packets.page(asset[0]), *asset[1:])
                self.send_body(200, *asset)
            elif route in ("/api/origin-window/status", "/api/origins/status", "/api/transit/status", "/api/ventilation/status", "/api/frame-budget/status", "/api/paint-queue/status", "/api/display-clock/status", "/api/refresh/status", "/api/loadstep/status", "/api/brain/status", "/api/breakpoint/status"):
                self.send_body(200, {"live_configured": bool(bench.bridge.section_ssh)})
            elif route == "/api/replay-ai/status":
                import replay_ai
                self.send_body(200, replay_ai.status())
            elif route == "/api/sections/status":
                self.send_body(200, section_worker.status())
            elif route.startswith("/api/recorder/"):
                self.send_recording(route)
            elif route == "/api/sections/notes":
                try:
                    self.send_body(200, notes.list())
                except (OSError, RuntimeError) as exc:
                    self.send_body(503, {"error": str(exc)})
            elif route == "/api/library":
                try:
                    self.send_body(200, {"runs": library.list()})
                except OSError as exc:
                    self.send_body(503, {"error": str(exc)})
            elif match := re.fullmatch(r"/api/library/([0-9a-f]{32})(/export)?", route):
                try:
                    saved = library.get(match[1])
                    name = f"ecg-run-{match[1][:8]}.json" if match[2] else None
                    self.send_body(200, saved, attachment=name)
                except (ValueError, FileNotFoundError):
                    self.send_body(404, {"error": "Saved run not found."})
                except OSError as exc:
                    self.send_body(503, {"error": str(exc)})
            elif route == "/api/state":
                self.send_body(200, bench.view())
            elif route == "/api/preset":
                self.send_body(200, {"plan": PRESET, "origin": "Preset"})
            elif route == "/api/evidence":
                snapshot = bench.view(export=True)
                self.send_body(200, snapshot, attachment=f"ecg-evidence-{snapshot['run_id'][:8]}.json")
            else:
                self.send_body(404, {"error": "Unknown path"})

        def do_POST(self):
            if not self.local():
                return self.send_body(403, {"error": "Use local same-origin controls."})
            try:
                size = int(self.headers.get("Content-Length", "-1"))
                route = urlsplit(self.path).path
                if route == "/api/delivery/run":
                    if (not self.headers.get("Origin") or self.headers.get("X-ECG-Test") != packets.token
                            or self.headers.get_content_type() != "application/octet-stream"):
                        return self.send_body(403, {"error": "Start the test from the local simulation."})
                    if not 0 < size <= MAX_DELIVERY_BYTES:
                        return self.send_body(413, {"error": "Expected a packet test up to 3 MiB."})
                    body = self.rfile.read(size)
                    if len(body) != size:
                        raise ValueError("Incomplete packet test.")
                    return self.send_body(200, packets.execute(body), "text/plain")
                if route == "/api/origin-window/open-ci-bundle":
                    from paired_ci_bundle import MAX_BUNDLE_BYTES, inspect_bundle
                    if not 0 < size <= MAX_BUNDLE_BYTES:
                        return self.send_body(413, {"error": "Choose a replay bundle of at most 3 MiB."})
                    if self.headers.get_content_type() != "application/zip":
                        raise ValueError("Open a replay bundle as application/zip.")
                    return self.send_body(200, inspect_bundle(self.rfile.read(size)))
                if route == "/api/sections/live":
                    if not 0 < size <= MAX_SECTION_BYTES:
                        return self.send_body(413, {"error": "Expected a section frame of at most 4 MiB."})
                    if self.headers.get_content_type() != "application/octet-stream":
                        raise ValueError("Expected an encoded anatomical section.")
                    return self.send_body(200, section_worker.execute(self.rfile.read(size)))
                limit = MAX_RECEIPT_BYTES if route in ("/api/recorder/inspect", "/api/freshness/inspect", "/api/rounds/inspect") else 32768
                if route in ("/api/frame-budget/race", "/api/frame-budget/probe", "/api/frame-budget/audit", "/api/paint-queue/audit"):
                    limit = 128 * 1024
                if route in ("/api/origins/verify", "/api/origin-window/verify", "/api/origin-window/comparison-junit"):
                    limit = 2 * 1024 * 1024
                if route in ("/api/origin-window/compare-captures", "/api/origin-window/ci-job-review"):
                    limit = 4 * 1024 * 1024 + 1024  # Two case documents and their wrapper.
                if route == "/api/replay-ai/ask":
                    limit = 4 * 1024 * 1024 + 64 * 1024  # Two verified case documents plus the conversation.
                if route == "/api/origin-window/ci-bundle":
                    limit = 2 * 1024 * 1024 + 1024  # Case plus its selected assertion.
                if size > limit:
                    return self.send_body(413, {"error": f"Request exceeds {limit // 1024} KiB."})
                if size <= 0 or self.headers.get_content_type() != "application/json":
                    raise ValueError("Send a nonempty JSON request.")
                payload = json.loads(self.rfile.read(size))
                if not isinstance(payload, dict):
                    raise ValueError("Expected a JSON object.")
                if route == "/api/replay-ai/ask":
                    return self.ask_replay(payload)
                if route == "/api/frame-budget/race":
                    from tools import receipt_race_target
                    if set(payload) != {"clock", "run", "policy", "cost_us", "at_ns"}:
                        raise ValueError("Send the receiver clock, run, policy, paint cost and candidate read time.")
                    result = receipt_race_target.capture(bench.bridge.section_ssh, payload["clock"], payload["run"],
                                                         payload["policy"], payload["cost_us"], payload["at_ns"])
                elif route == "/api/frame-budget/probe":
                    from tools import queue_probe_target
                    if set(payload) != {"clock", "run", "policy", "lower_us", "upper_us"}:
                        raise ValueError("Send the receiver clock, run, queue policy and two selected paint costs.")
                    result = queue_probe_target.capture(bench.bridge.section_ssh, payload["clock"], payload["run"],
                                                        payload["policy"], payload["lower_us"], payload["upper_us"])
                elif route in ("/api/frame-budget/run", "/api/frame-budget/audit", "/api/paint-queue/run", "/api/paint-queue/audit"):
                    from tools import display_clock, frame_budget_target, paint_queue_target
                    station = route.split("/")[2]
                    if route.endswith("/run") and payload:
                        raise ValueError("Send an empty object to acquire a new timer pair.")
                    clock = display_clock.verify(payload) if route.endswith("/audit") else None
                    ssh = bench.bridge.section_ssh
                    if not ssh:
                        raise RuntimeError("Connect a QNX guest to audit renderer decisions.")
                    if clock is None:
                        clock = display_clock.capture(ssh)
                    target = frame_budget_target if station == "frame-budget" else paint_queue_target
                    result = renderer_study(station, clock, target.capture(ssh, clock))
                elif route == "/api/display-clock/run":
                    if payload:
                        raise ValueError("Run the two fixed timer schedules with an empty JSON object.")
                    if not bench.bridge.section_ssh:
                        raise RuntimeError("Connect a QNX guest to measure its receiver clock.")
                    from tools.display_clock import capture as capture_clock
                    result = capture_clock(bench.bridge.section_ssh)
                elif route == "/api/refresh/run":
                    if payload:
                        raise ValueError("This acquisition takes an empty JSON object.")
                    if not bench.bridge.section_ssh:
                        raise RuntimeError("Connect a QNX guest to repeat the display refresh audit.")
                    from tools.refresh_target import capture
                    result = capture(bench.bridge.section_ssh)
                elif route == "/api/rounds/inspect":
                    result = inspect_rounds(payload)
                elif route == "/api/freshness/inspect":
                    result = inspect_export(payload)
                elif route == "/api/freshness/run":
                    if payload:
                        raise ValueError("This fixed acquisition accepts an empty JSON object.")
                    result = freshness.execute()
                elif route == "/api/doppler/run":
                    result = doppler.execute(payload)
                elif route == "/api/breakpoint/run":
                    result = breakpoint_worker.execute(payload)
                elif route == "/api/brain/section":
                    result = brain_section.execute(payload)
                elif route == "/api/brain/run":
                    result = cerebral.execute(payload)
                elif route == "/api/origin-window/ci-job-review":
                    from replay_ci_job import build_review
                    if set(payload) not in ({"case"}, {"case", "candidate"}) or not all(
                            isinstance(doc, dict) for doc in payload.values()):
                        raise ValueError("Send a paired case and an optional second capture.")
                    _, files = build_review(payload["case"], payload.get("candidate"))
                    return self.send_body(200, files["review.html"], "text/html", "replay-ci-review.html")
                elif route == "/api/origin-window/compare-captures":
                    from replay_repeat import compare_captures, report_bytes
                    from window_target import CHANGE
                    if set(payload) != {"reference", "candidate"} or not all(
                            isinstance(doc, dict) and doc.get("schema") == CHANGE for doc in payload.values()):
                        raise ValueError("Compare two saved QNX tolerance-change cases.")
                    reference = verify_window_document(payload["reference"])
                    candidate = verify_window_document(payload["candidate"])
                    return self.send_body(200, report_bytes(compare_captures(reference, candidate)))
                elif route == "/api/origin-window/ci-bundle":
                    from paired_ci_bundle import make_bundle
                    from window_target import CHANGE
                    case = payload.get("case")
                    if set(payload) - {"case", "check"} or not isinstance(case, dict) or case.get("schema") != CHANGE:
                        raise ValueError("Choose a paired tolerance-change case and its assertion.")
                    data = make_bundle(verify_window_document(case), payload.get("check"))
                    return self.send_body(200, data, "application/zip", "qnx-ci-replay.zip")
                elif route == "/api/origin-window/comparison-junit":
                    from window_target import CHANGE, comparison_for_change, comparison_junit_bytes
                    if payload.get("schema") != CHANGE:
                        raise ValueError("JUnit export requires a saved two-window tolerance change.")
                    saved = verify_window_document(payload)
                    xml = comparison_junit_bytes(saved, comparison_for_change(saved))
                    return self.send_body(200, xml, "application/xml", "qnx-paired-replay.junit.xml")
                elif route == "/api/origin-window/verify":
                    result = verify_window_document(payload)
                elif route == "/api/origin-window/run":
                    result = windows.execute(payload)
                elif route == "/api/origins/verify":
                    result = verify_origin_document(payload)
                elif route == "/api/origins/run":
                    result = origins.execute(payload)
                elif route == "/api/transit/run":
                    result = transit.execute(payload)
                elif route == "/api/ventilation/run":
                    result = ventilation.execute(payload)
                elif route == "/api/loadstep/run":
                    result = loadstep.execute(payload)
                elif route == "/api/pump/run":
                    result = pump.execute(payload)
                elif route == "/api/sections/caliper":
                    result = caliper_target.execute(payload)
                elif route == "/api/sections/notes":
                    result = notes.change(payload)
                elif route == "/api/recorder/inspect":
                    result = build_recording(payload)
                elif route == "/api/library/save":
                    result = {"run": library.save(bench.view(export=True))}
                elif match := re.fullmatch(r"/api/library/([0-9a-f]{32})/rerun", route):
                    try:
                        saved = library.get(match[1])
                    except FileNotFoundError:
                        return self.send_body(404, {"error": "Saved run not found."})
                    if not saved.get("plan"):
                        raise ValueError("This manual snapshot has no timed plan.")
                    bench.run_plan(saved["plan"], "Saved run")
                    result = bench.view()
                elif route == "/api/control":
                    bench.control(payload.get("action"))
                    result = bench.view()
                elif route == "/api/validate":
                    result = {"plan": validate_plan(payload.get("plan"))}
                elif route == "/api/generate":
                    result = generate_plan(payload.get("text"))
                    with preview_lock:
                        previews.append((result["plan"], result["origin"]))
                elif route == "/api/run":
                    plan = validate_plan(payload.get("plan"))
                    label = payload.get("origin")
                    if label == "Preset" and plan == PRESET:
                        origin = "Preset"
                    else:
                        with preview_lock:
                            origin = next((o for p,o in reversed(previews) if p == plan and o == label),
                                          "Validated JSON")
                    bench.run_plan(plan, origin)
                    result = bench.view()
                else:
                    return self.send_body(404, {"error": "Unknown path"})
                self.send_body(200, result)
            except NoteConflict as exc:
                self.send_body(HTTPStatus.CONFLICT, {"error": str(exc)})
            except (ValueError, TypeError, KeyError, RecursionError) as exc:
                self.send_body(400, {"error": str(exc)})
            except (RuntimeError, OSError) as exc:
                self.send_body(HTTPStatus.SERVICE_UNAVAILABLE, {"error": str(exc)})

    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as http:
        print(f"ECG Replay Lab | {bench.backend} | http://127.0.0.1:{http.server_port}/", flush=True)
        if desktop_stdin:
            def watch_window():
                sys.stdin.buffer.read()
                http.shutdown()
            threading.Thread(target=watch_window, daemon=True).start()
        http.serve_forever()


def main():
    if sys.argv[1:2] == ["--run-replay-ci"]:
        from replay_ci_job import main as run_replay_ci
        return run_replay_ci(sys.argv[2:])
    if sys.argv[1:2] == ["--verify-origin-window"]:
        from window_target import main as verify_window
        return verify_window(["--verify", *sys.argv[2:]])
    if sys.argv[1:2] == ["--verify-origin"]:
        from origin_target import main as verify_origin
        return verify_origin(["--verify", *sys.argv[2:]])
    if sys.argv[1:2] == ["--verify-transit"]:
        from transit_target import main as verify_transit
        return verify_transit(["--verify", *sys.argv[2:]])
    if sys.argv[1:2] == ["--verify-ventilation"]:
        from ventilation_target import main as verify_ventilation
        return verify_ventilation(["--verify", *sys.argv[2:]])
    if sys.argv[1:2] == ["--check-breakpoint-receipt"]:
        from tools.breakpoint_audit import main as check_native_receipt
        return check_native_receipt(sys.argv[2:])
    if sys.argv[1:2] == ["--diff"]:
        from tools.circulation_diff import main as replay_diff
        return replay_diff(sys.argv[2:], prog=Path(sys.argv[0]).name + " --diff")
    if sys.argv[1:2] == ["--check-trace"]:
        from tools.qnx_timing_audit import main as check_timing
        return check_timing(sys.argv[2:], prog=Path(sys.argv[0]).name + " --check-trace")
    if sys.argv[1:2] == ["--compare-timing"]:
        from tools.qnx_compare import main as compare_timing
        return compare_timing(sys.argv[2:], prog=Path(sys.argv[0]).name + " --compare-timing")
    if sys.argv[1:2] == ["--profile-timing"]:
        from tools.qnx_profile import main as profile_timing
        return profile_timing(sys.argv[2:], prog=Path(sys.argv[0]).name + " --profile-timing")
    parser = argparse.ArgumentParser(description=__doc__, epilog="Check saved evidence with --diff, --check-trace, --compare-timing or --profile-timing.")
    parser.add_argument("--desktop-stdin", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--library-dir", type=Path, help="Location for explicitly saved run evidence")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--timeout-ms", type=int, default=500)
    parser.add_argument("--qnx-ssh", metavar="USER@HOST", help="SSH destination or config alias for a QNX guest")
    parser.add_argument("--delivery-ssh", metavar="ALIAS", help="Use a configured QNX 8 guest only for packet timing")
    parser.add_argument("--ssh-port", type=int)
    parser.add_argument("--ssh-config", default=os.getenv("ECG_SSH_CONFIG"))
    parser.add_argument("--guest-path", default="/tmp/ecg-qnx")
    parser.add_argument("--run", type=Path, metavar="PLAN.json", help="Run a saved plan once, then exit")
    parser.add_argument("--evidence", type=Path, metavar="OUT.json", help="Write evidence from --run")
    args = parser.parse_args()
    if not 80 <= args.timeout_ms <= 10000:
        parser.error("Choose a timeout between 80 and 10000 ms.")
    if args.evidence and not args.run:
        parser.error("--evidence requires --run")
    try:
        delivery_ssh = None
        if args.delivery_ssh:
            from tools.guest_probe import ssh_command
            if args.qnx_ssh or args.run or args.ssh_port:
                parser.error("Use --delivery-ssh on its own with an SSH alias. Configure the port in --ssh-config.")
            if not (ROOT / "build/ecg-delivery-qnx").is_file():
                parser.error("Build the packet executable first with python native/build.py delivery-qnx.")
            delivery_ssh = ssh_command(args.delivery_ssh, Path(args.ssh_config) if args.ssh_config else None)
        plan = validate_plan(json.loads(args.run.read_text(encoding="utf-8"))) if args.run else None
        bridge = Bridge(args.timeout_ms, args.qnx_ssh, args.guest_path, args.ssh_port, args.ssh_config)
        try:
            bench = Bench(bridge, args.timeout_ms)
        except BaseException:
            bridge.close()
            raise
    except (OSError, ValueError, RuntimeError) as exc:
        parser.exit(2, f"Startup failed: {exc}\n")
    try:
        if plan:
            bench.run_plan(plan, "Saved JSON")
        bench.start()
        if plan:
            while not bench.finished:
                time.sleep(.04)
            evidence = bench.view(export=True)
            if args.evidence:
                args.evidence.parent.mkdir(parents=True, exist_ok=True)
                args.evidence.write_text(json.dumps(evidence, separators=(",", ":")) + "\n", encoding="utf-8")
            print(json.dumps({k:evidence[k] for k in ("backend", "verdict", "metrics", "error")}))
            return 0 if evidence["verdict"] == "PASS" else 1
        serve(bench, args.port, args.desktop_stdin, args.library_dir, delivery_ssh)
    except KeyboardInterrupt:
        pass
    finally:
        bench.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
