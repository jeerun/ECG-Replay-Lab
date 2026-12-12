"""Run a host widget cache against recorded QNX output. Python 3, standard library.

Writes only requested signals, bound sample identities and displayed text.
The separate Node verifier decides which readouts match.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

EVIDENCE = Path(__file__).resolve().parents[1] / "evidence"
HEART = [0, 68, 136, 200, 256, 296, 340, 380, 400, 404, 440, 512, 600, 680, 760, 840]
LUNGS = [0, 100, 200, 300, 400, 540, 540, 680, 900, 1240, 1560, 1960, 2220, 2700, 3600, 5000]
BRAIN = [0, 64, 128, 192, 256, 320, 384, 448, 512, 564, 632, 636, 704, 748, 796, 840]
KEYS = ("text", "time", "identity")
SCHEMA = "ecg-cache-sequence/v1"


def example():
    sequence = [("heart", ms) for ms in HEART]
    sequence += [("lungs/symmetric" if i < 6 else "lungs/obstructed", ms) for i, ms in enumerate(LUNGS)]
    sequence += [("brain/high", ms) for ms in BRAIN]
    return {"schema": SCHEMA, "requests": [dict(signal=s, requested_ms=t) for s, t in sequence]}


def read_sequence(path):
    if path.stat().st_size > 8 * 1024 * 1024:
        raise ValueError("Choose a sequence of at most 8 MiB.")
    return json.loads(path.read_text(encoding="utf-8-sig"))


def recording(name, digest):
    body = (EVIDENCE / name).read_bytes().replace(b"\r\n", b"\n")
    if sha256(body).hexdigest() != digest:
        raise ValueError(f"Different QNX recording in {name}.")
    return json.loads(body)


def resolve(sequence):
    """Resolve only signal and grid time. Do not accept a caller's bindings or results."""
    if (type(sequence) is not dict or set(sequence) != {"schema", "requests"}
            or sequence["schema"] != SCHEMA or type(sequence["requests"]) is not list
            or not 1 <= len(sequence["requests"]) <= 10000):
        raise ValueError("Expected 1 to 10000 requests in " + SCHEMA + ".")
    pulse = recording("qnx-circulation-live.json", "21254e1e30dbc40ad67eed231a87a4fab8f1123f42e6f27ca415fb94b55a818b")
    breath = recording("qnx-ventilation.json", "786bfcb0ef8ee5fb0898d01ce9fa67d880c629a7639bb7ff8b1a2d46b877543c")
    signals = {"heart": (pulse["heart"], "ao_mmhg", 4)}
    for arm in ("low", "high"):
        signals["brain/" + arm] = (pulse[arm], "bed_mmhg", 4)
    for run in breath["cases"]:
        signals["lungs/" + run["preset"]] = (run, "right_ml", 20)
    inputs = []
    for n, item in enumerate(sequence["requests"], 1):
        error = f"Invalid cache request {n}."
        if type(item) is not dict or set(item) != {"signal", "requested_ms"}:
            raise ValueError(error)
        signal, ms = item["signal"], item["requested_ms"]
        if not isinstance(signal, str) or signal not in signals or type(ms) is not int:
            raise ValueError(error)
        run, field, step = signals[signal]
        rows = run["samples"] if step == 20 else run["beats"][7]["samples"]
        index = ms // step
        if ms % step or not 0 <= index < len(rows) or rows[index]["time_ms"] != ms:
            raise ValueError(error)
        receipt = run["receipt"]
        binding = dict(pid=receipt["worker_pid"], waveform=receipt["waveform_sha256"],
                       index=index, time_ms=ms, value=rows[index][field])
        inputs.append(dict(signal=signal, requested_ms=ms, text=f"{binding['value']:.1f}", shown=binding))
    return inputs


def replay(inputs, mode):
    cache = {}
    for i, item in enumerate(inputs):
        widget = item["signal"].split("/")[0]
        binding, text = item["shown"], item["text"]
        key = {"text": text, "time": (text, item["requested_ms"]),
               "identity": (binding["pid"], binding["waveform"], binding["index"])}[mode]
        if widget not in cache or cache[widget][0] != key:
            cache[widget] = (key, i)
        source = cache[widget][1]
        yield source, {**item, "shown": inputs[source]["shown"]}


def capture(mode, sequence=None):
    inputs = resolve(example() if sequence is None else sequence)
    return dict(schema="ecg-organ-observations/v1", observations=[row for _, row in replay(inputs, mode)])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--key", choices=KEYS, default="text")
    parser.add_argument("--requests", type=Path, help="Cold start using a sequence from Reduce failure.")
    parser.add_argument("--out", type=Path, help="Write a new readouts file. Defaults to stdout.")
    args = parser.parse_args()
    try:
        sequence = read_sequence(args.requests) if args.requests else example()
        if sequence is None:
            raise ValueError("Choose a sequence of cache requests.")
        body = json.dumps(capture(args.key, sequence), indent=2) + "\n"
        if args.out is None:
            sys.stdout.write(body)
        else:
            with args.out.open("x", encoding="utf-8", newline="\n") as stream:
                stream.write(body)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
