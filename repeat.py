"""Run a validated scenario repeatedly and save every independent trial for CI."""
import argparse
import json
import os
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

from plans import validate_plan


ROOT = Path(__file__).resolve().parent
METRICS = ("replay_ms", "loss_ms", "recovery_ms")


def summarize(trials):
    result = {}
    for metric in METRICS:
        observations = [trial.get("metric_samples", {}).get(metric, []) for trial in trials]
        # Subtract clocks within each observation; absolute clocks from different
        # monitor processes never enter a series statistic.
        values = [(obs["to_ns"] - obs["from_ns"]) / 1_000_000
                  for samples in observations for obs in samples]
        present = sum(bool(samples) for samples in observations)
        result[metric] = {
            "n": len(values), "trials_with_samples": present,
            "trials_without_samples": len(trials) - present,
            "min_ms": min(values) if values else None,
            "median_ms": statistics.median(values) if values else None,
            "max_ms": max(values) if values else None,
        }
    return result


def receipt(number, command, evidence_file, deadline):
    trial = {"trial": number, "verdict": "FAIL", "app_exit_code": None}
    try:
        app = subprocess.run(command, capture_output=True, text=True, timeout=deadline)
        trial["app_exit_code"] = app.returncode
        if not evidence_file.is_file():
            trial["error"] = (app.stderr.strip() or "Application did not export evidence.")[-1200:]
            return trial
        data = json.loads(evidence_file.read_text(encoding="utf-8"))
        for key in ("run_id", "backend", "platform", "release", "arch", "monitor_pid",
                    "clock", "clock_resolution_ns", "timeout_ms", "checks", "transitions",
                    "cadence", "metric_samples", "error"):
            trial[key] = data[key]
        trial["app_verdict"] = data["verdict"]
        for metric in METRICS:
            for obs in trial["metric_samples"][metric]:
                if not (type(obs["from_ns"]) is int and type(obs["to_ns"]) is int
                        and 0 <= obs["from_ns"] <= obs["to_ns"]):
                    raise ValueError(f"Invalid receiver interval for {metric}")
        if app.returncode == 0 and data["verdict"] == "PASS":
            trial["verdict"] = "PASS"
    except (OSError, subprocess.TimeoutExpired, ValueError, KeyError, TypeError) as exc:
        trial["error"] = str(exc)
        trial.pop("metric_samples", None)
    return trial


def save(path, report):
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    temp = Path(name)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as output:
            json.dump(report, output, indent=2, allow_nan=False)
            output.write("\n")
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=5, help="Number of independent runs (1 to 20)")
    parser.add_argument("--run", type=Path, default=ROOT / "scenarios" / "replay-loss-recovery.json")
    parser.add_argument("--output", type=Path, required=True, help="JSON series receipt")
    parser.add_argument("--timeout-ms", type=int, default=500)
    parser.add_argument("--qnx-ssh")
    parser.add_argument("--ssh-config")
    parser.add_argument("--ssh-port", type=int)
    parser.add_argument("--guest-path", default="/tmp/ecg-qnx")
    args = parser.parse_args()
    if not 1 <= args.trials <= 20:
        parser.error("--trials must be between 1 and 20")
    if not 80 <= args.timeout_ms <= 10000:
        parser.error("--timeout-ms must be between 80 and 10000")
    if args.run.resolve() == args.output.resolve():
        parser.error("Choose a separate file for --output")
    try:
        plan = validate_plan(json.loads(args.run.read_text(encoding="utf-8")))
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    args_for_app = ["--timeout-ms", str(args.timeout_ms), "--guest-path", args.guest_path]
    for flag, value in (("--qnx-ssh", args.qnx_ssh), ("--ssh-config", args.ssh_config),
                        ("--ssh-port", args.ssh_port)):
        if value is not None:
            args_for_app.extend([flag, str(value)])
    duration = sum(step["duration_ms"] for step in plan["steps"]) / 1000
    trials = []
    report = {"format_version": 1, "plan": plan, "requested_trials": args.trials,
              "timeout_ms": args.timeout_ms, "status": "IN PROGRESS", "trials": trials}
    with tempfile.TemporaryDirectory(prefix="ecg-series-") as work:
        frozen_plan = Path(work) / "plan.json"
        frozen_plan.write_text(json.dumps(plan), encoding="utf-8")
        for number in range(1, args.trials + 1):
            evidence = Path(work) / f"trial-{number}.json"
            command = [sys.executable, str(ROOT / "app.py"), *args_for_app,
                       "--run", str(frozen_plan), "--evidence", str(evidence)]
            trial = receipt(number, command, evidence, 2 * duration + 30)
            trials.append(trial)
            report["completed_trials"] = number
            report["passed_trials"] = sum(t["verdict"] == "PASS" for t in trials)
            report["summary"] = summarize(trials)
            report["clock_resolutions_ns"] = sorted({t["clock_resolution_ns"] for t in trials
                                                      if t.get("clock_resolution_ns") is not None})
            if number == args.trials:
                report["status"] = "PASS" if report["passed_trials"] == number else "FAIL"
            save(args.output, report)
            print(f"Trial {number}/{args.trials} {trial['verdict']}", flush=True)
    print(f"{report['status']} | {args.output}", flush=True)
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
