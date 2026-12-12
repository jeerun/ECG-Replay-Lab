"""Capture or independently rebuild the three native deep-brain atlas sections."""
import argparse
import gzip
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from brain_section_target import AXES, BrainSectionTarget, REPORT, atlas, decode, digest, frame, worker_pin
from receipt_json import same_json
from section_proof import CLOCKS, FIELDS, need, parse_transcript

TRANSCRIPT = ROOT/"evidence/qnx-brain-section-transcripts.json.gz"
NATIVE = ("native/section_target.c", "native/section_core.c", "native/section_core.h")
ARCHIVE_SCHEMA = "ecg-brain-sections-archive/v1"


def packed(doc):
    return (json.dumps(doc, separators=(",", ":"), allow_nan=False)+"\n").encode("ascii")


def source_hashes():
    return {name:digest((ROOT/name).read_bytes().replace(b"\r\n", b"\n")) for name in NATIVE}


def reconstruct(compressed):
    raw = json.loads(gzip.decompress(compressed))
    elf, remote = worker_pin()
    need(raw["schema"] == "ecg-brain-section-transcripts/v1" and raw["guest_system"].startswith("QNX ") and
         (raw["guest_elf_sha256"],raw["guest_executable"]) == (elf,remote) and
         raw["atlas_sha256"] == atlas()[0] and raw["native_sources_sha256"] == source_hashes(),
         "Unexpected guest, section executable, source or atlas.")
    need([(c["axis"],c["offset_mm"]) for c in raw["cases"]] == [(axis,0) for axis in AXES],
         "Expected the three orthogonal central sections.")
    cases = []
    for case in raw["cases"]:
        request = {k:case[k] for k in ("axis","offset_mm")}
        prepared = frame(request)
        need(case["input_sha256"] == digest(prepared[0]), "The rebuilt section payload differs.")
        qnx, host = (case[k].encode("ascii") for k in ("qnx","host"))
        result = decode(qnx, request, prepared, elf, "recorded")
        decode(host, request, prepared, None, "comparator", "host")
        _, a = parse_transcript(qnx)
        _, b = parse_transcript(host)
        need(all(all(x[k] == y[k] for k in FIELDS[:-4]) for x,y in zip(a,b)), "Host and QNX contours differ.")
        cases.append(result)
    need(len({(r["caller_pid"],r["parts"][0]["send_ns"]) for r in cases}) == len(cases),
         "Repeated QNX geometry transaction.")
    return {"schema":ARCHIVE_SCHEMA, "guest_system":raw["guest_system"], "guest_executable":remote,
            "guest_elf_sha256":elf, "atlas_sha256":atlas()[0], "native_sources_sha256":source_hashes(),
            "transcript_sha256":digest(compressed), "cases":cases}


def audit_live(run, archive):
    axis, offset = run["axis"], run["offset_mm"]
    prepared = frame({"axis":axis,"offset_mm":offset})
    if run["mode"] == "recorded":
        need(any(same_json(case,run) for case in archive["cases"]), "Unknown recorded plane.")
        return run
    need(run["mode"] == "live" and run["backend"] == "qnx" and len(run["parts"]) == len(prepared[1]),
         "Incomplete live brain section.")
    # Rebuild the original native row format, then check the receipt against independent geometry.
    lines=[f"B qnx {run['caller_pid']} {run['worker_pid']}"]
    for part,(meta,nv,nt,_) in zip(run["parts"], prepared[1]):
        bounds=part["bounds_mm"]
        boundary=[round(x*100) for x in bounds] if bounds is not None else [0]*4
        fields=[prepared[2],meta["id"],nv,nt,part["segments"],round(part["perimeter_mm"]*100),
                *boundary,*(part[k] for k in CLOCKS)]
        lines.append("P "+" ".join(str(x) for x in fields))
    lines.append("E "+str(len(run["parts"])))
    expected = decode(("\n".join(lines)+"\n").encode("ascii"), {"axis":axis,"offset_mm":offset},
                      prepared,archive["guest_elf_sha256"],"live")
    need(same_json(run,expected),"Saved brain section differs from its calibrated native measurements.")
    def signature(case):
        return [(p["send_ns"],p["recv_ns"],p["done_ns"],p["return_ns"]) for p in case["parts"]]
    need(all((case["caller_pid"],case["parts"][0]["send_ns"]) != (run["caller_pid"],run["parts"][0]["send_ns"])
             and signature(case) != signature(run) for case in archive["cases"]), "A recorded plane was relabeled live.")
    return run


def capture(ssh, directory):
    receiver = BrainSectionTarget(ssh)
    elf, remote = worker_pin()
    system = receiver.command(["uname","-a"]).decode("ascii").strip()
    raw = {"schema":"ecg-brain-section-transcripts/v1", "guest_system":system, "guest_executable":remote,
           "guest_elf_sha256":elf, "atlas_sha256":atlas()[0], "native_sources_sha256":source_hashes(), "cases":[]}
    (ROOT/"build").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT/"build",prefix="brain-section-host-") as directory_name:
        subprocess.run([sys.executable,"native/build.py","section-host","--output-dir",directory_name],cwd=ROOT,check=True)
        exe=Path(directory_name)/("ecg-section-host.exe" if os.name=="nt" else "ecg-section-host")
        raw["host_executable_sha256"]=digest(exe.read_bytes())
        for axis in AXES:
            request = {"axis":axis,"offset_mm":0}
            data = frame(request)[0]
            local = subprocess.run([str(exe)],input=data,capture_output=True,cwd=ROOT,check=True,timeout=35).stdout
            target = receiver.capture(data,elf,remote)
            raw["cases"].append({**request,"input_sha256":digest(data),"host":local.decode("ascii"),"qnx":target.decode("ascii")})
    compressed = gzip.compress(packed(raw),mtime=0)
    derived = reconstruct(compressed)
    directory.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory,prefix=".brain-section-") as tmp:
        stage=Path(tmp)
        (stage/TRANSCRIPT.name).write_bytes(compressed)
        (stage/REPORT.name).write_bytes(packed(derived))
        os.replace(stage/TRANSCRIPT.name,directory/TRANSCRIPT.name)
        os.replace(stage/REPORT.name,directory/REPORT.name)
    return derived


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_subparsers(dest="action",required=True)
    create=action.add_parser("capture")
    create.add_argument("--qnx-ssh",required=True)
    create.add_argument("--ssh-config",type=Path)
    create.add_argument("--output-dir",type=Path,default=ROOT/"build/brain-section-capture")
    verify=action.add_parser("verify")
    verify.add_argument("export",type=Path,nargs="?")
    verify.add_argument("--evidence-dir",type=Path,default=REPORT.parent)
    args=parser.parse_args()
    try:
        if args.action=="capture":
            import re
            need(re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*",args.qnx_ssh),"Invalid QNX SSH alias.")
            ssh=["ssh","-T","-o","BatchMode=yes","-o","ConnectTimeout=5"]
            if args.ssh_config: ssh.extend(["-F",str(args.ssh_config.resolve())])
            archive=capture(ssh+[args.qnx_ssh],args.output_dir)
            cases=archive["cases"]
        else:
            archive=reconstruct((args.evidence_dir/TRANSCRIPT.name).read_bytes())
            need(same_json(archive,json.loads((args.evidence_dir/REPORT.name).read_bytes())),
                 "The displayed QNX archive differs from the raw transcripts.")
            cases=[audit_live(json.loads(args.export.read_bytes()),archive)] if args.export else archive["cases"]
        for c in cases:
            print(f"PASS {c['axis']} {c['offset_mm']:+} mm / {c['ipc_messages']} deep surfaces / "
                  f"{c['triangles']:,} triangles / {c['segments']} contour segments / "
                  f"caller {c['caller_pid']} -> worker {c['worker_pid']} / {int(c['roundtrip_ns'])/1e6:.3f} ms summed IPC")
    except (KeyError,TypeError,ValueError,OSError,OverflowError,RuntimeError,subprocess.SubprocessError) as error:
        parser.exit(1,f"Brain section audit failed: {error}\n")


if __name__=="__main__":
    main()
