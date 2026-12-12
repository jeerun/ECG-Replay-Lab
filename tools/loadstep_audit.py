"""Rebuild both load-step recordings from the original QNX and host console transcripts."""
import argparse
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from loadstep_target import ARCHIVE, BEAT_COUNT, SETTINGS, decode
from pump_target import ARCHIVE as PUMP_ARCHIVE, require
from receipt_json import same_json

TRANSCRIPT=ROOT/"evidence/qnx-loadstep-transcripts.json.gz"
SOURCES=("native/loadstep.h","native/loadstep_model.c","native/loadstep_target.c","native/pump_model.c","native/pump_model.h")


def source_hashes():
    return {name:sha256((ROOT/name).read_bytes().replace(b"\r\n",b"\n")).hexdigest() for name in SOURCES}


def reconstruct(packed):
    raw=json.loads(gzip.decompress(packed))
    elf=raw["guest_elf_sha256"]
    require(raw["schema"]=="ecg-loadstep-transcripts/v1" and raw["guest_system"].startswith("QNX ") and
            re.fullmatch(r"[0-9a-f]{64}",elf) and raw["sources_sha256"]==source_hashes(),
            "Recorded platform, executable, or model source differs.")
    require([r["step_pct"] for r in raw["runs"]]==list(SETTINGS),"Expected both resistance protocols.")
    pump=json.loads(PUMP_ARCHIVE.read_bytes())
    baseline=next(c for c in pump["cases"] if c["resistance_pct"]==100)
    cases=[]
    for pair in raw["runs"]:
        setting=pair["step_pct"]
        run=decode(pair["qnx"].encode("ascii"),setting,"qnx","recorded",elf)
        host=decode(pair["host"].encode("ascii"),setting,"host","comparator",None)
        require(host["receipt"]["waveform_sha256"]==run["receipt"]["waveform_sha256"]
                and same_json(run["beats"],host["beats"]),"Host and QNX outputs differ.")
        first=run["beats"][0]
        require(all(same_json(first[key],baseline[key]) for key in ("events","summary","samples")),
                "Starting beat differs from independently captured 100% steady pump.")
        cases.append(run)
    return {"schema":"ecg-loadstep-archive/v1","guest_system":raw["guest_system"],"guest_elf_sha256":elf,
            "guest_executable":"/tmp/ecg-loadstep-"+elf[:16],"sources_sha256":raw["sources_sha256"],
            "transcript_sha256":sha256(packed).hexdigest(),"cases":cases}


def audit_export(run,archive):
    require(isinstance(run,dict),"Expected a saved load-step run.")
    reference=next((c for c in archive["cases"] if c["step_pct"]==run.get("step_pct")),None)
    require(reference and run.keys()==reference.keys() and run["mode"] in ("recorded","live"),
            "Unrecognized run schema or resistance.")
    require(all(same_json(run[k],reference[k]) for k in reference if k not in ("receipt","mode")),
            "Saved beats differ from the verified protocol.")
    r=run["receipt"]
    ref=reference["receipt"]
    clocks=("send_ns","receive_ns","done_ns","reply_ns")
    variable={*clocks,"worker_pid","caller_pid","roundtrip_ns","compute_ns"}
    require(isinstance(r,dict) and r.keys()==ref.keys() and
            all(same_json(r[k],ref[k]) for k in ref if k not in variable),
            "Executable, sample count or native output fingerprint differs.")
    require(all(type(r[k]) is int and r[k]>0 for k in ("caller_pid","worker_pid")) and
            r["caller_pid"]!=r["worker_pid"] and all(isinstance(r[k],str) and
            re.fullmatch(r"[1-9][0-9]{0,19}",r[k]) for k in clocks),"Invalid QNX process or clock identity.")
    sent,received,done,replied=map(lambda k:int(r[k]),clocks)
    require(sent<=received<=done<=replied and type(r["compute_ns"]) is int and type(r["roundtrip_ns"]) is int and
            r["compute_ns"]==done-received and r["roundtrip_ns"]==replied-sent,"Invalid IPC timing.")
    if run["mode"]=="recorded":
        require(same_json(r,ref),"Recorded IPC receipt differs from the archive.")
    else:
        require((r["send_ns"],r["caller_pid"])!=(ref["send_ns"],ref["caller_pid"]),
                "A reference transaction cannot be relabeled as a live run.")
    return run


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export",nargs="?",type=Path)
    args=parser.parse_args()
    try:
        archive=reconstruct(TRANSCRIPT.read_bytes())
        require(same_json(archive,json.loads(ARCHIVE.read_bytes())),"Decoded archive differs from the native transcripts.")
        runs=[audit_export(json.loads(args.export.read_bytes()),archive)] if args.export else archive["cases"]
        for run in runs:
            r=run["receipt"]
            out=[run["beats"][i]["summary"]["cycle_outflow_ml"] for i in (2,3,7,8,12)]
            print(f"PASS {run['step_pct']}% resistance: {BEAT_COUNT} continuous beats, {r['sample_count']} samples, "
                  f"caller {r['caller_pid']} -> worker {r['worker_pid']}, {r['roundtrip_ns']/1e6:.3f} ms IPC")
            print("Ejected mL at beats 3,4,8,9,13:",", ".join(f"{v:.3f}" for v in out))
    except (OSError,KeyError,TypeError,ValueError,StopIteration) as error:
        parser.exit(1,f"Load-step audit failed: {error}\n")


if __name__=="__main__":
    main()
