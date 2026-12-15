"""Package the reviewed CTest example without the web viewer or any binaries."""
import argparse
import json
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = ROOT / "evidence/receiver-ctest.zip"
REVIEW = ROOT / "evidence/qnx-builds.json"
SAMPLE = "examples/packet-timing"
# A fixed manifest keeps machine-local captures, private configuration, binaries
# and unrelated workspace files out of the public download.
GROUPS = {
    "cmake": "ECGReceiver.cmake qnx8-x86_64.cmake qcc-relative.cmake receiver-io.h",
    SAMPLE: "browser.csv rollover.csv bug.csv safe.csv make_limit.py stuck-on-host.h stuck-on-target.h slot-zero.h",
    SAMPLE + "/cmake": "CMakeLists.txt adapter.h screen.c screen.h",
    "native": "delivery.c receiver_ipc.c build.py",
    "tools": ("receiver_ctest.py check_receiver.py capture_renderers.py guest_probe.py "
              "isolate_receiver.py isolation_report.py check_isolation.mjs check_fix.mjs validation_files.mjs "
              "record_fix_examples.py trace_receiver.py check_receiver_ipc.mjs "
              "build_qnx_kit.py check_delivery.mjs review_build.mjs review_files.mjs watchdog_io.mjs"),
    "tests": "test_receiver_ctest.py test_delivery_review.mjs test_delivery_isolation.mjs test_delivery_validation.mjs test_delivery_ipc.mjs test_reply_limit.mjs test_isolate_receiver.py",
    "web": ("delivery-data.js delivery-kit.js delivery-review.js delivery-isolation.js "
            "delivery-validation.js delivery-validation-example.js delivery-ipc.js reply-limit.js organ-data.js circulation-data.js "
            "brain-pair.js native-pair.js organ-order-kit.js organ-order-c.js "
            "organ-order.js organ-guest.js organ-trace.js organ-cache-guest.js "
            "organ-order-tools.js organ-order-case.js organ-order-patch.js"),
    "evidence": "qnx-delivery.json qnx-receiver-limit.json qnx-isolation.json qnx-fix-validation.json qnx-receiver-ipc.json",
    "evidence/qnx-ctest": ("browser.csv browser.json rollover-bug.csv rollover-bug.json "
                            "rollover-fixed.csv rollover-fixed.json"),
}


def contents():
    paths = {f"{folder}/{name}" for folder, group in GROUPS.items() for name in group.split()}
    files = {key: (ROOT / key).read_bytes().replace(b"\r\n", b"\n") for key in paths | {"LICENSE"}}
    files["README.md"] = (ROOT / SAMPLE / "cmake/README.md").read_bytes().replace(b"\r\n", b"\n")
    files["package.json"] = b'{"private":true,"type":"module"}\n'
    files["evidence/qnx-builds.json"] = review(files)
    return files


def review(files):
    """Small, byte-reproducible inputs for the browser. The large run uses its recorded digests."""
    def sample(key):
        return files[key].decode("ascii")

    def result(name):
        base = "evidence/qnx-ctest/rollover-" + name
        return {"csv": sample(base + ".csv"), "receipt": json.loads(sample(base + ".json"))}

    captures = {
        "schema": "ecg-builds/v1", "license": sample("LICENSE"),
        "counter": {"input": sample(SAMPLE + "/rollover.csv"), "fault": result("bug"), "fixed": result("fixed"),
                    "source": sample(SAMPLE + "/cmake/screen.c")},
        "limit": json.loads(sample("evidence/qnx-receiver-limit.json")),
    }
    return (json.dumps(captures, indent=2) + "\n").encode("ascii")


def package(files):
    data = BytesIO()
    with ZipFile(data, "w") as out:
        for name, body in sorted(files.items()):
            member = ZipInfo(name)
            member.create_system = 3
            member.external_attr = 0o100644 << 16
            out.writestr(member, body, compress_type=ZIP_DEFLATED, compresslevel=9)
    return data.getvalue()


def verify(path, files):
    with ZipFile(path) as archive:
        if archive.namelist() != sorted(files) or archive.comment:
            raise ValueError("Unexpected file list in the CTest example.")
        for info in archive.infolist():
            expected = files[info.filename]
            if (info.external_attr != 0o100644 << 16 or info.file_size != len(expected)
                    or archive.read(info) != expected):
                raise ValueError(f"Regenerate the CTest example after changing {info.filename}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="Write a new source ZIP instead of checking the published ZIP.")
    parser.add_argument("--review-out", type=Path, help="Write a new QNX build review to a fresh file.")
    args = parser.parse_args()
    files = contents()
    if args.out:
        with args.out.open("xb") as stream:
            stream.write(package(files))
    verify(args.out or BUNDLE, files)
    if args.review_out:
        with args.review_out.open("xb") as stream:
            stream.write(files["evidence/qnx-builds.json"])
    if (args.review_out or REVIEW).read_bytes() != files["evidence/qnx-builds.json"]:
        raise ValueError("Regenerate the browser examples from the CTest observations and receiver receipts.")
    print(f"Verified {len(files)} source and sample files in the CTest example.")
