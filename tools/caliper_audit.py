"""Capture the native QNX triangle audit, or reproduce its measurements offline."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from caliper_target import RECEIPT, decode, digest, geometry, request_input

LIMIT_MM = 0.02
SOURCES = ("native/caliper.c","web/caliper-geometry.js","tools/caliper_reference.mjs","tools/caliper_inputs.py")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def verify(report, references=None):
    atlas, _, _, triangles_hash = geometry()
    require(report["triangles_sha256"] == triangles_hash, "Native triangle fingerprint differs.")
    require(report["sources_sha256"] == {s:digest((ROOT/s).read_bytes().replace(b"\r\n", b"\n")) for s in SOURCES},
            "Geometry sources changed since the archived run.")
    require(report["guest_system"].startswith("QNX ") and re.fullmatch("[a-f0-9]{64}", report["guest_elf_sha256"]),
            "Missing QNX target identity.")
    require(report["tolerance_mm"] == LIMIT_MM, "Comparison tolerance differs.")
    rows = report["cases"]
    require(len(rows) == 12 and len({r["reference"]["id"] for r in rows}) == len(rows), "Incomplete line set.")
    require({r["reference"]["depth"] for r in rows} == {d for t,d in atlas}, "Incomplete depth coverage.")
    if references:
        source = json.loads(references.read_bytes())
        require([r["reference"] for r in rows] == source["cases"], "Regenerated contour measurements differ.")
        require(report["reference_sha256"] == digest(references.read_bytes().replace(b"\r\n", b"\n")),
                "Reference manifest fingerprint differs.")
    worst = 0.0
    for row in rows:
        ref = row["reference"]
        body, cases = request_input(ref)
        require(row["input_sha256"] == digest(body), "Native input differs for " + ref["id"])
        target = decode(row["guest_stdout"].encode("ascii"), cases, "qnx")
        host = decode(row["host_stdout"].encode("ascii"), cases, "host")
        for p, h, expected in zip(target["phases"],host["phases"],(ref["restResult"],ref["contractionResult"])):
            require(p["status"] == h["status"] == expected["status"] == "ok", "Unresolved geometry for " + ref["id"])
            require(p["crossings"] == h["crossings"] == len(expected["crossings"]), "Crossing count differs for " + ref["id"])
            require(abs(p["covered_mm"] - h["covered_mm"]) < 1e-9, "Native lengths disagree for " + ref["id"])
            error = abs(p["covered_mm"] - expected["coveredMm"])
            require(error <= LIMIT_MM, "Browser contour length outside tolerance for " + ref["id"])
            worst = max(worst,error)
    return worst


def capture(args):
    if not args.qnx_ssh or not re.fullmatch(r"[\w@.-]+",args.qnx_ssh) or args.qnx_ssh.startswith("-"):
        raise ValueError("Specify the SSH alias of the installed target.")
    ssh = ["ssh","-T","-o","BatchMode=yes","-o","ConnectTimeout=6"]
    if args.ssh_config:
        ssh += ["-F", str(args.ssh_config.resolve())]
    ssh += [args.qnx_ssh]
    def run(cmd, payload=b""):
        return subprocess.run(cmd,input=payload,capture_output=True,check=True,timeout=25).stdout
    binary = (ROOT/"build/ecg-caliper-qnx").read_bytes()
    expected = digest(binary)
    remote = "/tmp/ecg-caliper-" + expected[:16]
    hashed = run([*ssh,"openssl","dgst","-sha256",remote]).decode().split()
    if not hashed or hashed[-1].lower()!=expected:
        raise ValueError("Install the matching caliper executable on the guest first.")
    ref = json.loads(args.references.read_bytes())
    report = {"schema":"ecg-caliper-audit/v1","guest_system":run([*ssh,"uname","-srm"]).decode().strip(),
              "guest_elf_sha256":expected,"triangles_sha256":geometry()[3],
              "reference_sha256":digest(args.references.read_bytes().replace(b"\r\n", b"\n")),
              "sources_sha256":{s:digest((ROOT/s).read_bytes().replace(b"\r\n", b"\n")) for s in SOURCES},
              "tolerance_mm":LIMIT_MM,"cases":[]}
    host = ROOT / ("build/ecg-caliper-host.exe" if os.name=="nt" else "build/ecg-caliper-host")
    for case in ref["cases"]:
        body, _ = request_input(case)
        report["cases"].append({"reference":case,"input_sha256":digest(body),
                                "host_stdout":run([str(host)],body).decode("ascii").replace("\r\n","\n"),
                                "guest_stdout":run([*ssh,remote],body).decode("ascii")})
    error = verify(report,args.references)
    args.output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile("w",dir=args.output.parent,encoding="utf-8",delete=False) as f:
        json.dump(report,f,separators=(",",":"),allow_nan=False);f.write("\n")
    os.replace(f.name,args.output)
    return error


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=("capture","verify"))
    parser.add_argument("--qnx-ssh");parser.add_argument("--ssh-config",type=Path)
    parser.add_argument("--references",type=Path)
    parser.add_argument("--output",type=Path,default=ROOT/"evidence"/RECEIPT)
    args=parser.parse_args()
    if args.action=="capture" and not args.references:parser.error("Supply --references for a new capture.")
    error = capture(args) if args.action=="capture" else verify(json.loads(args.output.read_bytes()),args.references)
    print(f"PASS 24 phase measurements on QNX; largest covered-length difference against browser geometry {error:.8f} mm.")
