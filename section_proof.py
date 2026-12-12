"""Capture QNX message-passing results for the heart sections or verify archived results offline."""
import argparse
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import uuid

ROOT = Path(__file__).resolve().parent
REPORT = "qnx-heart-sections.json"
TRANSCRIPT = "qnx-heart-sections.ndjson.gz"
SCHEMA = "ecg-replay-lab/heart-sections/v1"
FIELDS = ("case_id", "id", "nv", "nt", "segments", "length_u", "min_u", "min_v",
          "max_u", "max_v", "send_ns", "recv_ns", "done_ns", "return_ns")
CLOCKS = FIELDS[-4:]
MICRO = 1_000_000
# These tolerances compare the quantized native line intersection with the
# unquantized triangle/plane paths. They are in normalized render coordinates.
MAX_PERIMETER_ERROR = .002
MAX_BOUND_ERROR = .001
SOURCES = ("native/section_target.c", "native/section_core.c", "native/section_core.h",
           "web/cardiac-section.js", "web/cardiac-scene.js", "web/cardiac-model.js",
           "web/section-input.js", "tools/heart_section_input.mjs")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def need(value, message):
    if not value:
        raise ValueError(message)


def native_sources():
    return {name: sha((ROOT/name).read_bytes().replace(b"\r\n", b"\n")) for name in SOURCES}


def parse_transcript(data):
    lines = data.decode("ascii").splitlines()
    if len(lines) < 3:
        raise ValueError("Incomplete native section transcript")
    first, last = lines[0].split(), lines[-1].split()
    need(len(first) == 4 and first[0] == "B" and first[1] in ("qnx", "host"), "Missing native header")
    header = dict(backend=first[1], caller_pid=int(first[2]), worker_pid=int(first[3]))
    if first[1] == "qnx":
        need(min(header["caller_pid"], header["worker_pid"]) > 0 and
             header["caller_pid"] != header["worker_pid"], "QNX caller and worker must be distinct processes")
    rows, seen = [], set()
    last_return = 0
    for line in lines[1:-1]:
        fields = line.split()
        need(len(fields) == len(FIELDS)+1 and fields[0] == "P", "Malformed native surface row")
        row = dict(zip(FIELDS, map(int, fields[1:])))
        identity = (row["case_id"], row["id"])
        need(all(0 <= identifier <= 0xffffffff for identifier in identity), "Native surface identity outside wire range")
        need(identity not in seen, "Duplicate native case and surface")
        seen.add(identity)
        need(0 < row["nv"] <= 65536 and 0 < row["nt"] <= 131072, "Invalid native mesh size")
        need(row["segments"] >= 0 and row["length_u"] >= 0, "Negative section measurement")
        if row["segments"]:
            need(row["min_u"] <= row["max_u"] and row["min_v"] <= row["max_v"], "Inverted section bounds")
        else:
            need(all(row[f] == 0 for f in FIELDS[5:10]), "Empty surface measurement with nonzero extent")
        clocks = [row[k] for k in CLOCKS]
        need(last_return <= clocks[0] and clocks == sorted(clocks), "Native clock order is invalid")
        last_return = row["return_ns"]
        rows.append(row)
    need(last == ["E", str(len(rows))], "Native receipt count differs from its surface rows")
    return header, rows


def summarize_case(case, header, rows):
    need(len(rows) == len(case["parts"]) and len(rows) > 0, "Native and browser surface counts differ")
    perimeters, bound_errors, deltas, parts = [], [], [], []
    for row, ref in zip(rows, case["parts"]):
        need(row["case_id"] == case["id"] and row["id"] == ref["id"], "Native surface does not match browser id")
        perimeter = row["length_u"]/MICRO
        bounds = [row[k]/MICRO for k in ("min_u","min_v","max_u","max_v")] if row["segments"] else None
        need((bounds is None) == (ref["bounds"] is None), f"Different intersected surfaces at {ref['name']}")
        perimeters.append(abs(perimeter-ref["perimeter"]))
        if bounds is not None:
            need(len(ref["bounds"]) == 4 and all(math.isfinite(v) for v in ref["bounds"]), "Invalid input extent")
            bound_errors.append(max(abs(v-r) for v,r in zip(bounds,ref["bounds"])))
        deltas.append(abs(row["segments"]-ref["segments"]))
        parts.append(dict(id=row["id"], name=ref["name"], segments=row["segments"],
                          perimeter=perimeter, bounds=bounds, **{k:str(row[k]) for k in CLOCKS}))
    err_p = max(perimeters)
    err_b = max(bound_errors, default=0)
    need(err_p <= MAX_PERIMETER_ERROR and err_b <= MAX_BOUND_ERROR,
         f"Case {case['id']} exceeds geometric error limits (perimeter {err_p:.8g}, bounds {err_b:.8g})")
    return {**{k: case[k] for k in ("id","view","depth","time_ms","av_delay_ms","input_sha256")},
            "surfaces":len(rows), "vertices":sum(r["nv"] for r in rows), "triangles":sum(r["nt"] for r in rows),
            "segments":sum(r["segments"] for r in rows), "intersected_surfaces":sum(r["segments"] > 0 for r in rows),
            "caller_pid":header["caller_pid"], "worker_pid":header["worker_pid"], "first_send_ns":str(rows[0]["send_ns"]),
            "last_return_ns":str(rows[-1]["return_ns"]),
            "worker_compute_ns":str(sum(r["done_ns"]-r["recv_ns"] for r in rows)),
            "roundtrip_ns":str(sum(r["return_ns"]-r["send_ns"] for r in rows)),
            "max_perimeter_error_world":err_p, "max_bounds_error_world":err_b,
            "segment_count_delta_max":max(deltas), "parts":parts}


def decode_row(archive):
    """Keep the original target and host observations, including all clock readings."""
    host, local = parse_transcript(archive["host"].encode("ascii"))
    guest, target = parse_transcript(archive["qnx"].encode("ascii"))
    need(host["backend"] == "host" and guest["backend"] == "qnx", "Transcript backend differs")
    need(len(local) == len(target), "Host and target received different surface counts")
    for a, b in zip(local,target):
        need(all(a[key] == b[key] for key in FIELDS[:-4]), "Native host and QNX geometric outputs differ")
    return summarize_case(archive["browser"], guest, target)


def totals(cases):
    return {"case_count": len(cases), "ipc_messages": sum(c["surfaces"] for c in cases),
            "triangles_processed":sum(c["triangles"] for c in cases),
            "segments":sum(c["segments"] for c in cases),
            "max_perimeter_error_world":max(c["max_perimeter_error_world"] for c in cases),
            "max_bounds_error_world":max(c["max_bounds_error_world"] for c in cases),
            "segment_count_delta_max":max(c["segment_count_delta_max"] for c in cases)}


def corpus(directory):
    manifest=json.loads((directory/"manifest.json").read_bytes())
    need(manifest["schema"] == "ecg-section-input/v1", "Unrecognized section input format")
    need(manifest["mesh_sha256"] == sha((ROOT/"web/heart-anatomy.json").read_bytes()),
         "Generated inputs identify another anatomical mesh")
    cases=manifest["cases"]
    need(bool(cases) and len({c["id"] for c in cases}) == len(cases), "Manifest has missing or duplicate case IDs")
    for case in cases:
        check_input(directory,case)
    return cases


def check_input(directory,case):
    source=directory/case["file"]
    need(source.resolve().parent == directory.resolve(), "Section input file must be in the manifest directory")
    data=source.read_bytes()
    need(sha(data) == case["input_sha256"], "Native input digest differs from the generated geometry")
    return data


def check_manifest(cases):
    need(len(cases)==len({(c["view"],c["depth"],c["time_ms"],c["av_delay_ms"]) for c in cases}),"Repeated section state")
    for case in cases:
        need(case["view"] in ("four-chamber","short-axis"), "Unrecognized section orientation")


def verify(archive_dir, input_dir=None):
    report=json.loads((archive_dir/REPORT).read_bytes())
    compressed=(archive_dir/TRANSCRIPT).read_bytes()
    need(report["schema"]==SCHEMA and report["transcript_sha256"]==sha(compressed),"Section transcript fingerprint differs")
    need(report["transcript"] == TRANSCRIPT and report["quantization_world_units"] == 1/MICRO and
         report["perimeter_error_limit_world"] == MAX_PERIMETER_ERROR and
         report["bound_error_limit_world"] == MAX_BOUND_ERROR, "Section comparison settings differ")
    need(report["native_sources_sha256"]==native_sources(), "Section source fingerprints differ")
    atlas=(ROOT/"web/heart-anatomy.json").read_bytes()
    need(report["atlas_sha256"]==sha(atlas.replace(b"\r\n",b"\n")), "Section anatomy fingerprint differs")
    need(report["guest_system"].startswith("QNX ") and report["guest_elf_sha256"]==report["cross_built_elf_sha256"]
         and re.fullmatch("[a-f0-9]{64}",report["guest_elf_sha256"]), "Target kernel or ELF fingerprints differ")
    need(report["guest_executable"]=="/tmp/ecg-section-"+report["guest_elf_sha256"][:16], "Target executable name differs")
    rows=[json.loads(line) for line in gzip.decompress(compressed).splitlines()]
    generated=[decode_row(r) for r in rows]
    check_manifest(generated)
    need(generated == report["cases"], "Section receipt differs from its source transcripts")
    for key,val in totals(generated).items():
        need(report[key] == val, "Section report total differs: "+key)
    if input_dir:
        need([r["browser"] for r in rows] == corpus(input_dir), "Regenerated browser geometry differs from archive")
    return report


def capture(args):
    cases=corpus(args.inputs)
    check_manifest(cases)
    need(re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*",args.qnx_ssh), "Invalid SSH destination")
    options=["-o","BatchMode=yes","-o","ConnectTimeout=8"]
    if args.ssh_config:
        options += ["-F",str(args.ssh_config.resolve())]
    ssh=["ssh","-T",*options,args.qnx_ssh]

    def run(command, data=None):
        return subprocess.run(command,input=data,stdout=subprocess.PIPE,check=True,timeout=120,cwd=ROOT).stdout

    (ROOT/"build").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT/"build",prefix="section-proof-") as temp:
        work=Path(temp)
        for mode in ("section-host","section-qnx"):
            run([sys.executable,"native/build.py",mode,"--output-dir",str(work)])
        host=work/("ecg-section-host.exe" if os.name=="nt" else "ecg-section-host")
        elf=work/"ecg-section-qnx"
        elf_hash=sha(elf.read_bytes())
        kernel=run([*ssh,"uname -srm"]).decode("ascii").strip()
        need(kernel.startswith("QNX "), "Guest must identify itself as QNX")
        remote="/tmp/ecg-section-"+elf_hash[:16]
        # Use a fresh temporary name so readers of the digest-addressed executable
        # always see a complete ELF, even during a concurrent recapture.
        staging=remote+"-"+uuid.uuid4().hex
        run(["scp","-O",*options,str(elf),args.qnx_ssh+":"+staging])
        try:
            need(sha(run([*ssh,"cat",staging]))==elf_hash, "Transferred ELF bytes differ")
            run([*ssh,"chmod","700",staging])
            run([*ssh,"mv","-f",staging,remote])
        finally:
            run([*ssh,"rm","-f",staging])
        guest_hash=sha(run([*ssh,"cat",remote]))
        need(guest_hash==elf_hash, "Deployed executable digest differs")
        results, archive=[],bytearray()
        for case in cases:
            payload=check_input(args.inputs,case)
            row={"browser":case,"host":run([str(host)],payload).decode("ascii"),"qnx":run([*ssh,remote],payload).decode("ascii")}
            summary=decode_row(row)
            archive.extend(json.dumps(row,separators=(",",":"),allow_nan=False).encode("ascii")+b"\n")
            results.append(summary)
            print(f"Case {case['id']} {case['view']}: {summary['intersected_surfaces']} intersected surfaces", flush=True)
        zipped=gzip.compress(bytes(archive),mtime=0)
        report={"schema":SCHEMA,"guest_system":kernel,"guest_executable":remote,"guest_elf_sha256":guest_hash,
                "cross_built_elf_sha256":elf_hash,"host_executable_sha256":sha(host.read_bytes()),
                "native_sources_sha256":native_sources(),
                "atlas_sha256":sha((ROOT/"web/heart-anatomy.json").read_bytes().replace(b"\r\n",b"\n")),
                "transcript":TRANSCRIPT,"transcript_sha256":sha(zipped),"quantization_world_units":1/MICRO,
                "perimeter_error_limit_world":MAX_PERIMETER_ERROR,"bound_error_limit_world":MAX_BOUND_ERROR,
                **totals(results),"cases":results}
        out=args.output_dir
        out.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=out,prefix=".section-receipts-") as temp:
            stage=Path(temp)
            (stage/TRANSCRIPT).write_bytes(zipped)
            (stage/REPORT).write_text(json.dumps(report,indent=2,allow_nan=False)+"\n",encoding="utf-8",newline="\n")
            verify(stage,args.inputs)
            os.replace(stage/TRANSCRIPT,out/TRANSCRIPT)
            os.replace(stage/REPORT,out/REPORT)
    return report


def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest="action",required=True)
    cap=sub.add_parser("capture",help="Replay generated sections across a dedicated QNX native IPC worker.")
    cap.add_argument("--inputs",type=Path,default=ROOT/"build/section-input")
    cap.add_argument("--qnx-ssh",required=True)
    cap.add_argument("--ssh-config",type=Path)
    cap.add_argument("--output-dir",type=Path,default=ROOT/"build/section-proof")
    off=sub.add_parser("verify",help="Recalculate evidence from the archived QNX and host transcripts.")
    off.add_argument("--evidence-dir",type=Path,default=ROOT/"evidence")
    off.add_argument("--inputs",type=Path,help="Also compare against freshly regenerated browser geometry.")
    args=p.parse_args()
    try:
        report=capture(args) if args.action=="capture" else verify(args.evidence_dir,args.inputs)
    except (ValueError,OSError,KeyError,subprocess.SubprocessError) as e:
        p.exit(1,f"Section verification failed: {e}\n")
    print(f"PASS {report['case_count']} captured sections; {report['ipc_messages']} QNX messages; "
          f"{report['triangles_processed']} tested triangles.")

if __name__ == "__main__":
    main()

