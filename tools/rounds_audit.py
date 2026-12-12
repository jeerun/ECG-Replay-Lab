"""Offline reconstruction of a Bench rounds export against the source distribution."""
from argparse import ArgumentParser
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from rounds_proof import inspect_rounds
from tools.doppler_audit import verify as verify_native_archives


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("export", nargs="?", type=Path, default=ROOT / "evidence/qnx-rounds.json")
    args = parser.parse_args()
    try:
        # The Doppler archive audit also reconstructs its pump reference from
        # the compressed native transcripts and checks both sets of source hashes.
        verify_native_archives()
        run = inspect_rounds(json.loads(args.export.read_bytes()))
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(1, f"Rounds verification failed: {error}\n")
    pump, doppler, freshness = (run[name] for name in ("pump", "doppler", "freshness"))
    for name, stage in (("Pump", pump), ("Doppler", doppler)):
        r = stage["receipt"]
        print(f"{name}: caller {r['caller_pid']} -> worker {r['worker_pid']}, send to reply {r['roundtrip_ns']/1e6:.3f} ms.")
    r, metrics = freshness["receipt"], freshness["metrics"]
    print(f"Pressure replay: monitor {r['monitor_pid']}, {r['packet_count']} packets, {r['timer_count']} timer pulses, "
          f"loss after {metrics['loss_ms']:.3f} ms.")
    print("PASS native waveforms and exchanges, guest-clock order and baseline pressure bytes.")
    print("Shared pump waveform SHA-256", pump["receipt"]["waveform_sha256"])


if __name__ == "__main__":
    main()
