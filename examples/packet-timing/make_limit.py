"""Generate a 20,000-arrival receiver test in a new CSV. No hardware needed."""
import argparse
from pathlib import Path


def capture():
    # Swap two neighbours near the end, then send the final packet normally.
    # The 3 ms offset keeps every send before its arrival on the same clock.
    order = list(range(1, 20001))
    order[-3], order[-2] = order[-2], order[-3]
    rows = ["sequence,sent_us,received_us,displayed_sequence\n"]
    for n, seq in enumerate(order, 1):
        rows.append(f"{seq},{seq * 1000},{n * 1000 + 3000},{seq}\n")
    return "".join(rows).encode("ascii")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, help="new output filename")
    path = parser.parse_args().file
    try:
        with path.open("xb") as out:
            out.write(capture())
    except OSError:
        parser.error("Choose a new, writable file in an existing folder.")
