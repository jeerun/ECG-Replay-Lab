"""Capture or replay the fixed, blinded two-channel EEG experiment on the QNX guest."""
import argparse
import cmath
from functools import lru_cache
import gzip
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from tools import prepare_bci
from receipt_json import same_json

REPORT="qnx-bci-study.json"
TRANSCRIPT="qnx-bci-transcripts.json.gz"
SOURCES=("native/bci_model.c","native/bci_model.h","native/bci_target.c")
# Independently reproducible with tools/prepare_bci.py and the pinned original EDFs.
INPUT_SHA="216c558cd09a059715b5377561f0a4d9ff31180740281c477f06b96e765db3f0"
FEATURES=["C3 log mu","C3 log beta","C4 log mu","C4 log beta"]


def need(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(data):
    return sha256(data).hexdigest()


def packed(value):
    return (json.dumps(value,separators=(",",":"),allow_nan=False)+"\n").encode("ascii")


def source_hashes():
    return {k:digest((ROOT/k).read_bytes().replace(b"\r\n",b"\n")) for k in SOURCES}


def metadata(epochs):
    def descriptors(rows):
        return [{key:r[key] for key in ("id","onset_s","cue")} for r in rows]
    return {**{k:v for k,v in epochs.items() if k not in ("train","trials")},
            "train":descriptors(epochs["train"]),"trials":descriptors(epochs["trials"])}


def parse_input(source, meta):
    need(digest(source.encode("ascii"))==INPUT_SHA,"Native input differs from the 45 blinded EDF-derived epochs.")
    need(digest(packed(meta)) == "97594d9bbf7ff889665f8ff8100a5a5341b44e5ec28e46ecccb895652a237305",
         "Cue annotations or epoch metadata differ from the pinned EDFs.")
    need(meta["source_sha256"]==prepare_bci.HASHES and meta["participant"]=="S001" and
         meta["train_runs"]==[4,8] and meta["test_run"]==12 and meta["hz"]==160 and meta["unit"]=="µV" and
         meta["channels"]==["C3","C4"] and meta["window_s"]==3 and meta["offset_s"]==0.5,
         "Unexpected acquisition units, channels or dataset split.")
    lines=source.splitlines()
    need(len(lines)==46 and lines[0]=="BCI1 30 15" and len(meta["train"])==30 and len(meta["trials"])==15,
         "Expected 30 calibration and 15 held-out epochs.")
    epochs=[]
    for i,(line,descriptor) in enumerate(zip(lines[1:],meta["train"]+meta["trials"])):
        label,*tokens=line.split()
        source_run=(4,8,12)[i//15]
        need(descriptor["id"]==f"R{source_run:02d}-{i%15+1:02d}" and descriptor["cue"] in ("left","right")
             and descriptor["onset_s"]>=0,"Changed trial order or cue.")
        need(label==(descriptor["cue"][0].upper() if i<30 else "?") and len(tokens)==960,
             "Changed channels or an exposed held-out cue.")
        values=list(map(int,tokens))
        need(all(-32768<=n<=32767 for n in values),"Invalid integer microvolt sample.")
        epochs.append({**descriptor,"c3":values[:480],"c4":values[480:]})
    return epochs


@lru_cache(maxsize=1)
def kernel():
    window=[0.5-0.5*math.cos(math.tau*t/159) for t in range(160)]
    fourier=[[w*cmath.exp(-1j*math.tau*k*t/160) for t,w in enumerate(window)] for k in range(8,27)]
    return fourier,2/(5*160*math.fsum(w*w for w in window))


def features(epoch):
    basis,scale=kernel()
    result=[]
    for key in ("c3","c4"):
        bins=[0.0]*19
        for start in range(0,321,80):
            data=epoch[key][start:start+160]
            for k,weight in enumerate(basis):
                series=sum(v*c for v,c in zip(data,weight))
                bins[k]+=abs(series)**2
        for band in (bins[:5],bins[5:]):
            result.append(math.log(max(1e-12,scale*math.fsum(band))))
    return result


def reference(epochs):
    vectors=[features(r) for r in epochs]
    groups=[[vec for vec,epoch in zip(vectors[:30],epochs[:30]) if epoch["cue"]==side] for side in ("left","right")]
    means=[[math.fsum(v[i] for v in group)/len(group) for i in range(4)] for group in groups]
    variance=[max(1e-9,math.fsum((v[i]-center[i])**2 for center,group in zip(means,groups) for v in group)/28)
              for i in range(4)]
    scores=[math.fsum((b-a)*(x-(a+b)/2)/v for a,b,x,v in zip(*means,row,variance)) for row in vectors[30:]]
    return means,variance,vectors[30:],scores


def native(text,backend,ref):
    lines=text.splitlines()
    need(len(lines)==20,"Incomplete native classification.")
    head=lines[0].split()
    need(len(head)==8 and head[:2]==["BCIR1",backend],"Native EEG backend differs.")
    caller,worker,sent,received,done,replied=map(int,head[2:])
    need(min(caller,worker)>0 and (caller!=worker)==(backend=="qnx") and
         0<sent<=received<done<=replied,"Invalid native EEG process or clock.")
    means,variances,test_vectors,scores=ref
    def values(tokens,wanted):
        got=list(map(float,tokens))
        need(len(got)==len(wanted) and all(math.isclose(v,r,rel_tol=1e-9,abs_tol=1e-8) for v,r in zip(got,wanted)),
             "Native EEG inference differs from the independent DFT and pooled-variance classifier.")
        return got
    left,right,var=[],[],[]
    for i in range(4):
        row=lines[i+1].split()
        need(row[:2]==["M",str(i)],"Invalid native model row.")
        a,b,v=values(row[2:],[means[0][i],means[1][i],variances[i]])
        left.append(a);right.append(b);var.append(v)
    predictions=[]
    for i,(fv,score) in enumerate(zip(test_vectors,scores)):
        row=lines[5+i].split()
        side="R" if score>0 else "L"
        need(row[:3]==["T",str(i),side],"Native held-out EEG class differs.")
        output=values(row[3:],[score,*fv])
        predictions.append({"prediction":"right" if side=="R" else "left","score":output[0],"features":output[1:]})
    model={"features":FEATURES,"left_centroid":left,"right_centroid":right,"pooled_variance":var}
    receipt={"backend":backend,"caller_pid":caller,"worker_pid":worker,"send_ns":str(sent),"receive_ns":str(received),
             "done_ns":str(done),"reply_ns":str(replied),"compute_ns":done-received,"roundtrip_ns":replied-sent,
             "ipc_messages":int(backend=="qnx"),"calibration_epochs":30,"heldout_epochs":15,"samples_per_channel":480}
    return model,predictions,receipt


def reconstruct(blob):
    raw=json.loads(gzip.decompress(blob))
    elf=raw["guest_elf_sha256"]
    path="/tmp/ecg-bci-"+elf[:16]
    need(raw["schema"]=="ecg-bci-transcripts/v1" and re.fullmatch(r"[0-9a-f]{64}",elf) and
         raw["guest_executable"]==path and raw["guest_elf_checksum"]==f"SHA2-256({path})= {elf}" and
         raw["guest_system"].startswith("QNX ") and raw["native_sources_sha256"]==source_hashes(),
         "Unexpected EEG target identity, native source or executable fingerprint.")
    meta=raw["metadata"]
    epochs=parse_input(raw["input"],meta)
    ref=reference(epochs)
    model,predicted,r=native(raw["qnx"],"qnx",ref)
    native(raw["host"],"host",ref)
    trials=[{**row,**readout,"correct":row["cue"]==readout["prediction"]} for row,readout in zip(epochs[30:],predicted)]
    confusion={side:{guess:sum(t["cue"]==side and t["prediction"]==guess for t in trials)
                     for guess in ("left","right")} for side in ("left","right")}
    return {"schema":"ecg-bci-study/v1",**{k:v for k,v in meta.items() if k not in ("train","trials")},
            "guest_system":raw["guest_system"],"guest_executable":path,"guest_elf_sha256":elf,
            "receipt":{**r,"guest_elf_sha256":elf,"input_sha256":INPUT_SHA,
                       "transcript_sha256":digest(blob),"native_sources_sha256":source_hashes()},
            "model":model,"trials":trials,"hits":sum(t["correct"] for t in trials),"confusion":confusion}


def capture(args):
    src=args.source_dir
    # Re-derive the samples and cues from the fingerprinted public EDFs before a new acquisition.
    prepare_bci.prepare(src,False)
    epochs=json.loads((src/"epochs.json").read_bytes())
    data=(src/"input.txt").read_bytes()
    meta=metadata(epochs)
    parsed=parse_input(data.decode("ascii"),meta)
    need(same_json(parsed,epochs["train"]+epochs["trials"]),"Prepared inputs and EDF epochs differ.")
    need(re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*",args.qnx_ssh),"Invalid QNX alias.")
    opts=["-o","BatchMode=yes","-o","ConnectTimeout=8"]
    if args.ssh_config:opts+=["-F",str(args.ssh_config.resolve())]
    ssh=["ssh","-T",*opts,args.qnx_ssh]
    def run(cmd,body=b""):
        return subprocess.run(cmd,input=body,capture_output=True,check=True,timeout=45,cwd=ROOT).stdout
    for mode in ("bci-host","bci-qnx"):
        subprocess.run([sys.executable,"native/build.py",mode],cwd=ROOT,check=True)
    guest_exe=ROOT/"build/ecg-bci-qnx"
    host_exe=ROOT/"build"/("ecg-bci-host.exe" if os.name=="nt" else "ecg-bci-host")
    elf=digest(guest_exe.read_bytes());remote="/tmp/ecg-bci-"+elf[:16]
    if args.install and subprocess.run([*ssh,"test","-f",remote],capture_output=True,timeout=15).returncode==1:
        run(["scp",*opts,str(guest_exe),args.qnx_ssh+":"+remote])
        run([*ssh,"chmod","700",remote])
    checksum=run([*ssh,"openssl","dgst","-sha256",remote]).decode("ascii").strip()
    need(checksum==f"SHA2-256({remote})= {elf}","Install the fingerprint-matched QNX EEG worker before capture.")
    raw={"schema":"ecg-bci-transcripts/v1","guest_system":run([*ssh,"uname","-a"]).decode("ascii").strip(),
         "guest_elf_sha256":elf,"guest_executable":remote,"guest_elf_checksum":checksum,
         "host_executable_sha256":digest(host_exe.read_bytes()),"native_sources_sha256":source_hashes(),
         "metadata":meta,"input":data.decode("ascii"),"qnx":run([*ssh,remote],data).decode("ascii"),
         "host":run([str(host_exe)],data).decode("ascii")}
    blob=gzip.compress(packed(raw),mtime=0);study=reconstruct(blob)
    args.output_dir.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output_dir,prefix=".bci-") as tmp:
        stage=Path(tmp)
        (stage/TRANSCRIPT).write_bytes(blob);(stage/REPORT).write_bytes(packed(study))
        os.replace(stage/TRANSCRIPT,args.output_dir/TRANSCRIPT);os.replace(stage/REPORT,args.output_dir/REPORT)
    return study


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    actions=parser.add_subparsers(dest="action",required=True)
    take=actions.add_parser("capture");take.add_argument("--qnx-ssh",required=True);take.add_argument("--ssh-config",type=Path)
    take.add_argument("--source-dir",type=Path,default=ROOT/"build/bci-source")
    take.add_argument("--output-dir",type=Path,default=ROOT/"build/bci-capture")
    take.add_argument("--install",action="store_true",help="Copy the cross-built, fingerprint-named ELF to the guest if missing.")
    check=actions.add_parser("verify");check.add_argument("--evidence-dir",type=Path,default=ROOT/"evidence")
    check.add_argument("--edf-dir",type=Path,help="Also compare all published epoch metadata and samples with the original EDFs.")
    args=parser.parse_args()
    try:
        if args.action=="capture":study=capture(args)
        else:
            blob=(args.evidence_dir/TRANSCRIPT).read_bytes();study=reconstruct(blob)
            need(same_json(study,json.loads((args.evidence_dir/REPORT).read_bytes())),"Saved EEG case differs from native reconstruction.")
            if args.edf_dir:
                prepare_bci.prepare(args.edf_dir,False)
                epochs=json.loads((args.edf_dir/"epochs.json").read_bytes());raw=json.loads(gzip.decompress(blob))
                need(raw["metadata"]==metadata(epochs) and raw["input"].encode("ascii")== (args.edf_dir/"input.txt").read_bytes(),
                     "The recorded calibration or held-out sequence differs from the pinned EDFs.")
        r=study["receipt"]
        print(f"PASS native QNX and host vs independent EEG classifier / {study['hits']}/15 held-out cues / "
              f"caller {r['caller_pid']} -> worker {r['worker_pid']}, {r['roundtrip_ns']/1e6:.3f} ms IPC")
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as error:
        parser.exit(1,f"EEG audit failed: {error}\n")


if __name__=="__main__":
    main()
