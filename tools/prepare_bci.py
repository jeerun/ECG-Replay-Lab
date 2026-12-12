"""Extract the first participant's unilateral motor-imagery runs from pinned PhysioNet EDF+ files."""
import argparse
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re
import struct
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://physionet.org/files/eegmmidb/1.0.0/S001/"
HASHES = {
    "S001R04.edf": "3d161f88e1c00632585287d2ce584c2bc0f08862438eb255ea8723e00fac693d",
    "S001R08.edf": "358fb5189220725141968ae285fbe9e3f36210b834ffba71d940af308e3aca68",
    "S001R12.edf": "2b281c9b687b4c4176e83251d74743721f2d6ebd76656a972a3b9c44d9d88cd5",
}
HZ = 160
EPOCH = 3 * HZ
OFFSET = HZ // 2


def extract(raw, run):
    records = int(raw[236:244])
    header_size, count = int(raw[184:192]), int(raw[252:256])
    if raw[:8].strip() != b"0" or raw[192:236].strip() != b"EDF+C" or float(raw[244:252]) != 1:
        raise ValueError("Expected one-second continuous EDF+ records.")
    fields, pos = [], 256
    for width in (16,80,8,8,8,8,8,80,8,32):
        fields.append([raw[pos+i*width:pos+(i+1)*width].decode("ascii").strip() for i in range(count)])
        pos += width * count
    labels = [s.rstrip(".") for s in fields[0]]
    channels = [labels.index(label) for label in ("C3","C4")]
    annotation = labels.index("EDF Annotations")
    sizes = list(map(int,fields[8]))
    row_size = sum(sizes)*2
    if header_size != pos or len(raw) != header_size+records*row_size:
        raise ValueError("Unexpected EDF+ file size.")
    for c in channels:
        if (fields[2][c] != "uV" or sizes[c] != HZ or
                [float(fields[i][c]) for i in (3,4)] != [float(fields[i][c]) for i in (5,6)]):
            raise ValueError("Expected native integer microvolts at 160 Hz.")
    samples = [[],[]]
    events = []
    for rec in range(records):
        start = header_size+row_size*rec
        for values,c in zip(samples,channels):
            values.extend(struct.unpack_from("<160h",raw,start+sum(sizes[:c])*2))
        start += sum(sizes[:annotation])*2
        tal = raw[start:start+sizes[annotation]*2]
        for onset,duration,tag in re.findall(rb"([+]\d+(?:\.\d+)?)\x15(\d+(?:\.\d+)?)\x14(T[12])\x14",tal):
            onset, duration = Decimal(onset.decode()), Decimal(duration.decode())
            if duration < Decimal("3.5") or onset*HZ != int(onset*HZ):
                raise ValueError("An epoch falls outside its trial.")
            events.append((onset,"left" if tag==b"T1" else "right"))
    trials=[]
    for index,(onset,cue) in enumerate(events,1):
        first=int(onset*HZ)+OFFSET
        c3,c4=(channel[first:first+EPOCH] for channel in samples)
        if len(c3)!=EPOCH or len(c4)!=EPOCH: raise ValueError("Incomplete EEG trial.")
        trials.append({"id":f"R{run:02d}-{index:02d}","onset_s":float(onset),"cue":cue,"c3":c3,"c4":c4})
    if len(trials)!=15: raise ValueError("Expected all 15 motor imagery cues.")
    return trials


def prepare(directory, download):
    directory.mkdir(exist_ok=True,parents=True)
    runs={}
    for filename,expected in HASHES.items():
        path=directory/filename
        if not path.exists() and download:
            with urlopen(BASE+filename,timeout=60) as response: raw=response.read()
            if sha256(raw).hexdigest()!=expected: raise ValueError("Download fingerprint differs.")
            path.write_bytes(raw)
        raw=path.read_bytes()
        if sha256(raw).hexdigest()!=expected: raise ValueError(f"Unexpected source digest for {filename}.")
        run=int(filename[5:7])
        runs[run]=extract(raw,run)
    train=runs[4]+runs[8]
    study={"participant":"S001","hz":HZ,"unit":"µV","channels":["C3","C4"],"offset_s":0.5,
           "window_s":3,"train_runs":[4,8],"test_run":12,"source_sha256":HASHES,"train":train,"trials":runs[12]}
    (directory/"epochs.json").write_text(json.dumps(study,separators=(",",":")),encoding="utf-8")
    with (directory/"input.txt").open("w",encoding="ascii",newline="\n") as output:
        output.write(f"BCI1 {len(train)} {len(runs[12])}\n")
        for labelled,trials in ((True,train),(False,runs[12])):
            for row in trials:
                label=row["cue"][0].upper() if labelled else "?"
                output.write(label+" "+" ".join(map(str,row["c3"]+row["c4"]))+"\n")
    print(f"Extracted all {len(train)} calibration and {len(runs[12])} held-out trials at {HZ} Hz.")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory",type=Path,default=ROOT/"build/bci-source")
    parser.add_argument("--download",action="store_true",help="Retrieve missing pinned EDF files from PhysioNet.")
    args=parser.parse_args()
    prepare(args.directory,args.download)
