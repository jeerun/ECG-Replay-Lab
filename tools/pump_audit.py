"""Capture real QNX pressure-volume cycles or reconstruct the archive offline.

Capture: py tools/pump_audit.py capture --qnx-ssh ecg-bench --ssh-config build/target/ssh_config
Verify an exported pair offline: py tools/pump_audit.py verify-repeat evidence/qnx-pump-repeat.json
"""
import argparse
import gzip
from hashlib import sha256
from itertools import product
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from receipt_json import same_json
from pump_target import ARCHIVE,COLUMNS,KINDS,PERIOD_MS,SAMPLE_MS,decode,require,setting_for

TRANSCRIPT=ROOT/"evidence/qnx-pump-transcripts.json.gz"
SETTINGS=(75,100,145)
SOURCES=("native/pump_model.h","native/pump_model.c","native/pump_target.c")


def fingerprint(data):
    return sha256(data).hexdigest()


def source_fingerprints():
    return {path:fingerprint((ROOT/path).read_bytes().replace(b"\r\n",b"\n")) for path in SOURCES}


def serialized(value):
    return (json.dumps(value,separators=(",",":"),allow_nan=False)+"\n").encode("ascii")


def render(transcript):
    guest=transcript["guest_elf_sha256"]
    require(re.fullmatch("[0-9a-f]{64}",guest) and transcript["guest_system"].startswith("QNX "),"Invalid target identity.")
    require(transcript["sources_sha256"]==source_fingerprints(),"Solver sources changed since this capture.")
    require([r["resistance_pct"] for r in transcript["runs"]]==list(SETTINGS),"Missing archived preset.")
    cases=[]
    for row in transcript["runs"]:
        value=row["resistance_pct"]
        case=decode(row["qnx"].encode("ascii"),value,"qnx","recorded",guest)
        host=decode(row["host"].encode("ascii"),value,"host","comparator",None)
        fields=COLUMNS[1:7]
        maxima={k:max(abs(a[k]-b[k]) for a,b in zip(case["samples"],host["samples"])) for k in fields}
        require(max(maxima.values())<=.000002,"Host and guest waveforms differ.")
        require(all(abs(n-host["summary"][k])<.000002 for k,n in case["summary"].items()),"Cycle totals differ.")
        require(case["events"]==host["events"],"Valve transition times differ.")
        require(all(a["mitral_open"]==b["mitral_open"] and a["aortic_open"]==b["aortic_open"]
                    for a,b in zip(case["samples"],host["samples"])),"Valve states differ.")
        case["host_comparison"]={"max_abs_by_column":maxima,"native_rows":len(host["samples"]),
                                 "waveform_sha256":host["receipt"]["waveform_sha256"]}
        cases.append(case)
    stroke=[c["summary"]["stroke_ml"] for c in cases]
    require(stroke[0]>stroke[1]>stroke[2],"Unexpected steady-state resistance response.")
    return {"schema":"ecg-pump-archive/v1","guest_system":transcript["guest_system"],"guest_elf_sha256":guest,
            "guest_executable":"/tmp/ecg-pump-"+guest[:16],"host_elf_or_exe_sha256":transcript["host_sha256"],
            "sources_sha256":transcript["sources_sha256"],"model_reference":"https://doi.org/10.1007/s10439-009-9742-x",
            "model":{"period_ms":840,"warmup_cycles":40,"integration":"explicit midpoint","internal_step_ms":.25,
                     "sample_spacing_ms":4,"resistance_baseline_mmhg_s_ml":1.08,"stressed_pool_ml":357.0},
            "columns":list(COLUMNS),"cases":cases}


def verify():
    packed=TRANSCRIPT.read_bytes()
    output=render(json.loads(gzip.decompress(packed)))
    output["transcript_sha256"]=fingerprint(packed)
    require(json.loads(ARCHIVE.read_bytes())==output,"Archived pump cases disagree with native transcripts.")
    return output


def restore_repeat_case(case, guest):
    """Recover the printed wire payload so that an exported digest can be checked without SSH."""
    setting=setting_for(case)
    receipt=case["receipt"]
    require(case["mode"]=="live" and case["backend"]=="qnx" and receipt["guest_elf_sha256"]==guest,
            "Run is not a live receipt from the archived QNX executable.")
    clocks=[receipt[k] for k in ("send_ns","receive_ns","done_ns","reply_ns")]
    require(all(isinstance(t,str) and re.fullmatch("[1-9][0-9]{0,19}",t) and int(t)<2**64 for t in clocks),
            "Invalid guest monotonic timestamp.")
    pids=[receipt[k] for k in ("caller_pid","worker_pid")]
    require(all(type(pid) is int and 0<pid<2**31 for pid in pids) and pids[0]!=pids[1],
            "Caller and worker must be separate QNX processes.")
    require(int(clocks[0])<=int(clocks[1])<int(clocks[2])<=int(clocks[3]),
            "Guest timestamps do not enclose the solve.")
    header=" ".join(["PUMP1","qnx",*(str(pid) for pid in pids),*clocks,str(setting)])
    rows,events=case["samples"],case["events"]
    require(isinstance(rows,list) and len(rows)==PERIOD_MS//SAMPLE_MS+1,"Incomplete exported beat.")
    require(isinstance(events,list) and [e["kind"] for e in events]==list(KINDS),"Missing or reordered valve events.")
    edge_line="E "+" ".join(str(int(e["time_ms"]*4)) for e in events)
    lines=[edge_line]
    for i,row in enumerate(rows):
        values=[f"{row[k]:.6f}" for k in COLUMNS[1:7]]
        valves=[str(int(row[k])) for k in COLUMNS[7:]]
        lines.append(" ".join([str(i*SAMPLE_MS),*values,*valves]))
    tail="\n".join(lines)+"\n"
    summary=case["summary"]
    field_order=("edv_ml","esv_ml","ao_dia_mmhg","ao_sys_mmhg","cycle_inflow_ml","cycle_outflow_ml",
                 "cycle_systemic_ml","lv_cycle_change_ml","arterial_cycle_change_ml")
    # JSON.stringify collapses -0 to 0. Only the two signed cycle deltas can have a rounded negative zero.
    fields=[]
    for key in field_order:
        value=summary[key]
        fields.append(("0.0000000","-0.0000000") if value==0 and key in field_order[-2:] else (f"{value:.7f}",))
    for numbers in product(*fields):
        wire="S "+" ".join(numbers)+"\n"+tail
        if fingerprint(wire.encode("ascii"))!=receipt["waveform_sha256"]:
            continue
        normalized=decode((header+"\n"+wire).encode("ascii"),setting,"qnx","live",guest)
        require(same_json(case,normalized),"Exported fields or elapsed times disagree with the reconstructed receipt.")
        return normalized
    raise ValueError("Exported samples, events and receiver statistics disagree with the waveform SHA-256.")


def verify_pair(proof, guest):
    require(isinstance(proof,dict) and proof.get("schema")=="ecg-pump-repeat/v1" and proof.get("comparison")=="match",
            "Expected a matching repeat export from the pump study.")
    first,second=(restore_repeat_case(proof[k],guest) for k in ("first","second"))
    require(first["resistance_pct"]==second["resistance_pct"],"The runs used different settings.")
    a,b=first["receipt"],second["receipt"]
    require(int(a["reply_ns"])<=int(b["send_ns"]),"The second request must follow the first reply on the guest clock.")
    require((a["caller_pid"],a["worker_pid"])!=(b["caller_pid"],b["worker_pid"]),"The repeat reused the first process pair.")
    require(a["waveform_sha256"]==b["waveform_sha256"],"The two reconstructed native waveforms differ.")
    return first,second


def compare_repeat_host(case, host):
    setting=case["resistance_pct"]
    raw=subprocess.check_output([str(host),str(setting)],cwd=ROOT,timeout=10)
    local=decode(raw,setting,"host","comparator",None)
    require(case["events"]==local["events"],"Repeat events differ from the fresh host solve.")
    differences=[abs(n-local["summary"][k]) for k,n in case["summary"].items()]
    for target,row in zip(case["samples"],local["samples"]):
        require(all(target[k]==row[k] for k in ("time_ms","mitral_open","aortic_open")),
                "Repeat sample timing or valve state differs from the fresh host solve.")
        differences.extend(abs(target[k]-row[k]) for k in COLUMNS[1:7])
    maximum=max(differences)
    require(maximum<=.000002,"Repeat samples or cycle totals differ from the fresh host solve.")
    return maximum


def verify_repeat(path):
    archive=verify()
    first,second=verify_pair(json.loads(path.read_bytes()),archive["guest_elf_sha256"])
    with tempfile.TemporaryDirectory(prefix="ecg-repeat-host-") as directory:
        subprocess.run([sys.executable,str(ROOT/"native/build.py"),"pump-host","--output-dir",directory],
                       cwd=ROOT,check=True,timeout=60)
        host=Path(directory)/("ecg-pump-host.exe" if sys.platform=="win32" else "ecg-pump-host")
        difference=compare_repeat_host(first,host)
    print(f"PASS {first['resistance_pct']}% resistance, two live receipts, 211 matching samples and four valve events.")
    print(f"Native waveform SHA-256 {first['receipt']['waveform_sha256']}.")
    print(f"Fresh host samples and summary maximum absolute difference {difference:.9g} in exported units.")
    for index,case in enumerate((first,second),1):
        r=case["receipt"]
        print(f"Run {index}: caller {r['caller_pid']} -> worker {r['worker_pid']}, compute {r['compute_ns']/1e6:.3f} ms, "
              f"send to reply {r['roundtrip_ns']/1e6:.3f} ms.")


def capture(args):
    if not args.qnx_ssh or not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.@:-]*",args.qnx_ssh):
        raise ValueError("Use a QNX SSH alias or destination.")
    ssh=["ssh","-T","-o","BatchMode=yes","-o","ConnectTimeout=5"]
    if args.ssh_config:
        ssh += ["-F",str(args.ssh_config.resolve())]
    ssh += [args.qnx_ssh]
    def command(cmd):
        return subprocess.run(cmd,cwd=ROOT,input=b"",capture_output=True,check=True,timeout=20).stdout.decode("ascii").replace("\r\n","\n")
    host=ROOT/("build/ecg-pump-host.exe" if sys.platform=="win32" else "build/ecg-pump-host")
    elf=(ROOT/"build/ecg-pump-qnx").read_bytes()
    guest_hash=fingerprint(elf)
    remote="/tmp/ecg-pump-"+guest_hash[:16]
    require(command([*ssh,"openssl","dgst","-sha256",remote]).split()[-1].lower()==guest_hash,
            "Deploy the matching pump executable before collecting evidence.")
    transcript={"guest_system":command([*ssh,"uname","-srm"]).strip(),"guest_elf_sha256":guest_hash,
                "host_sha256":fingerprint(host.read_bytes()),"sources_sha256":source_fingerprints(),"runs":[]}
    for pct in SETTINGS:
        transcript["runs"].append({"resistance_pct":pct,"host":command([str(host),str(pct)]),
                                   "qnx":command([*ssh,remote,str(pct)])})
    output=render(transcript)
    packed=gzip.compress(serialized(transcript),mtime=0)
    output["transcript_sha256"]=fingerprint(packed)
    args.output_dir.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output_dir,prefix=".pump-") as directory:
        t=Path(directory)/TRANSCRIPT.name; a=Path(directory)/ARCHIVE.name
        t.write_bytes(packed);a.write_bytes(serialized(output))
        t.replace(args.output_dir/t.name);a.replace(args.output_dir/a.name)
    return output


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("mode",choices=("capture","verify","verify-repeat"))
    p.add_argument("repeat_export",nargs="?",type=Path,help="JSON saved by 'Save both receipts'")
    p.add_argument("--qnx-ssh");p.add_argument("--ssh-config",type=Path)
    p.add_argument("--output-dir",type=Path,default=ROOT/"build/pump-capture")
    args=p.parse_args()
    if (args.mode=="verify-repeat")!=(args.repeat_export is not None):
        p.error("verify-repeat takes one exported JSON path.")
    try:
        if args.mode=="verify-repeat":
            verify_repeat(args.repeat_export)
            sys.exit(0)
        data=verify() if args.mode=="verify" else capture(args)
    except (OSError,ValueError,TypeError,KeyError,OverflowError,subprocess.SubprocessError) as e:
        p.exit(1,"Pump verification failed: "+str(e)+"\n")
    print("PASS three steady-state QNX/host cycles, 633 paired pressure-volume samples, 12 valve events.")
    for c in data["cases"]:
        s,r=c["summary"],c["receipt"]
        print(f"{c['resistance_pct']}% R: stroke {s['stroke_ml']:.3f} mL, output {s['cardiac_output_l_min']:.3f} L/min, "
              f"{r['caller_pid']} -> {r['worker_pid']}, solve {r['compute_ns']/1e6:.3f} ms")
