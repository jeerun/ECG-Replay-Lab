"""Run a host widget cache against recorded QNX output. Python 3, standard library.

Writes only requested signals, bound sample identities and displayed text.
The separate Node verifier decides which readouts match.
"""
import argparse
import json
from pathlib import Path
import sys

EVIDENCE = Path(__file__).resolve().parents[1] / "evidence"
HEART = [0, 68, 136, 200, 256, 296, 340, 380, 400, 404, 440, 512, 600, 680, 760, 840]
LUNGS = [0, 100, 200, 300, 400, 540, 540, 680, 900, 1240, 1560, 1960, 2220, 2700, 3600, 5000]
BRAIN = [0, 64, 128, 192, 256, 320, 384, 448, 512, 564, 632, 636, 704, 748, 796, 840]


def requests():
    pulse = json.loads((EVIDENCE / "qnx-circulation-live.json").read_text(encoding="utf-8"))
    breath = json.loads((EVIDENCE / "qnx-ventilation.json").read_text(encoding="utf-8"))
    lungs = {r["preset"]: r for r in breath["cases"]}
    for ms in HEART:
        yield "heart", pulse["heart"], "ao_mmhg", ms
    for i, ms in enumerate(LUNGS):
        # Switch the left resistance without moving the breath cursor.
        preset = "symmetric" if i < 6 else "obstructed"
        yield "lungs/" + preset, lungs[preset], "right_ml", ms
    for ms in BRAIN:
        yield "brain/high", pulse["high"], "bed_mmhg", ms


def capture(mode):
    cache, observations = {}, []
    for signal, run, field, ms in requests():
        widget = signal.split("/")[0]
        rows = run["samples"] if widget == "lungs" else run["beats"][7]["samples"]
        index, row = next((i, r) for i, r in enumerate(rows) if r["time_ms"] == ms)
        receipt = run["receipt"]
        binding = dict(pid=receipt["worker_pid"], waveform=receipt["waveform_sha256"],
                       index=index, time_ms=row["time_ms"], value=row[field])
        text = f"{row[field]:.1f}"
        key = {"text": text, "time": (text, ms),
               "identity": (binding["pid"], binding["waveform"], index)}[mode]
        if widget not in cache or cache[widget][0] != key:
            cache[widget] = (key, binding)
        observations.append(dict(signal=signal, requested_ms=ms, text=text, shown=cache[widget][1]))
    return dict(schema="ecg-organ-observations/v1", observations=observations)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--key", choices=("text", "time", "identity"), default="text")
    parser.add_argument("--out", type=Path, help="Write a new readouts file. Defaults to stdout.")
    args = parser.parse_args()
    body = json.dumps(capture(args.key), indent=2) + "\n"
    if args.out is None:
        sys.stdout.write(body)
    else:
        try:
            with args.out.open("x", encoding="utf-8", newline="\n") as stream:
                stream.write(body)
        except OSError as exc:
            parser.error(str(exc))


if __name__ == "__main__":
    main()
