"""Native Doppler capture decoder, pulse-level physics checks and bounded SSH bridge."""
import base64
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import struct
import subprocess
from threading import Lock

from pump_target import ARCHIVE as PUMP_ARCHIVE, require
from receipt_json import same_json

ROOT = Path(__file__).resolve().parent
ARCHIVE = ROOT / "evidence/qnx-doppler.json"
FRAME_MS = 4
PERIOD_MS = 840
N_FRAMES = PERIOD_MS // FRAME_MS
SHIFT_PER_CM_S = 2 * 2_000_000 / (1540 * 100)
SUMMARY_KEYS = ("source_sv_ml", "flow_sv_ml", "true_vti_cm", "projected_vti_cm", "measured_vti_cm",
                "apparent_sv_ml", "peak_true_cm_s", "peak_projected_cm_s", "peak_measured_cm_s", "nyquist_cm_s")
FRAME_KEYS = ("flow_ml_s", "true_cm_s", "projected_cm_s", "measured_cm_s", "shift_hz", "measured_hz")
CLOCKS = ("send_ns", "receive_ns", "done_ns", "reply_ns")


def settings(request):
    require(isinstance(request,dict) and request.keys()=={"angle_deg","prf_hz"},
            "Choose a beam angle and a pulse repetition frequency.")
    angle,prf = request["angle_deg"],request["prf_hz"]
    require(type(angle) is int and 0 <= angle <= 75, "Choose an integer angle from 0 to 75 degrees.")
    require(type(prf) is int and prf in (2000,4000,8000), "Choose a PRF of 2000, 4000 or 8000 Hz.")
    return angle,prf


def source_beat():
    return next(case for case in json.loads(PUMP_ARCHIVE.read_bytes())["cases"] if case["resistance_pct"]==100)


def payload_digest(angle,prf,iq_bytes,frames,summary,open_tick,close_tick):
    """Canonical little-endian data payload. Guest timestamps are saved separately per execution."""
    digest=sha256(b"ecg-doppler-payload/v1\0")
    digest.update(struct.pack("<5I",angle,prf,open_tick,close_tick,summary["aliased_pulses"]))
    # Responses use eight decimal places. Hash fixed-point integers to survive a JSON round trip.
    digest.update(struct.pack("<10q",*(round(summary[k]*1e8) for k in SUMMARY_KEYS)))
    for row in frames:
        digest.update(struct.pack("<6qi",*(round(row[k]*1e8) for k in FRAME_KEYS),row["aliased_pulses"]))
    digest.update(iq_bytes)
    return digest.hexdigest()


def check_physics(case,iq_bytes,source):
    """Compare all pulses with the independent archived 100% pump output and raw phase estimator."""
    angle,prf=case["angle_deg"],case["prf_hz"]
    per_frame=prf*FRAME_MS//1000
    projected=math.cos(math.radians(angle))
    values=list(struct.iter_unpack("<hh",iq_bytes))
    require(values[0]==(30000,0),"Invalid reference phasor.")
    phase=0.0
    aliases=0
    frames=case["frames"]
    for k,frame in enumerate(frames):
        start=source["samples"][k]["aortic_ml_s"]
        end=source["samples"][k+1]["aortic_ml_s"]
        measured_hz=0.0
        folded=0
        for j in range(per_frame):
            n=k*per_frame+j
            i0,q0=values[n]; i1,q1=values[n+1]
            flow=start+(end-start)*(j+0.5)/per_frame
            hz=flow*projected*SHIFT_PER_CM_S/math.pi
            phase=math.remainder(phase+math.tau*hz/prf,math.tau)
            # Archived flow is rounded to six decimals. The independent phasor can differ by one ADC count.
            require(abs(i1-round(30000*math.cos(phase)))<=1 and abs(q1-round(30000*math.sin(phase)))<=1,
                    "IQ phasor disagrees with the archived source flow and probe setting.")
            measured_hz+=math.atan2(i0*q1-q0*i1,i0*i1+q0*q1)*prf/math.tau
            folded+=int(hz>=prf/2)
        mean_flow=(start+end)/2
        true=mean_flow/math.pi
        observed=measured_hz/per_frame
        expected=(mean_flow,true,true*projected,observed/SHIFT_PER_CM_S,true*projected*SHIFT_PER_CM_S,observed)
        for key,value in zip(FRAME_KEYS,expected):
            # In Hz the six-decimal archived flow rounding is amplified by the Doppler constant.
            require(abs(frame[key]-value)<5e-6, "Frame "+key+" disagrees with the independent reconstruction.")
        require(frame["aliased_pulses"]==folded, "Fold count differs from source-grounded shifts.")
        aliases+=folded
    s=case["summary"]
    flow_sv=sum(r["flow_ml_s"] for r in frames)*FRAME_MS/1000
    true_vti=sum(r["true_cm_s"] for r in frames)*FRAME_MS/1000
    projected_vti=sum(r["projected_cm_s"] for r in frames)*FRAME_MS/1000
    measured_vti=sum(r["measured_cm_s"] for r in frames)*FRAME_MS/1000
    expected=(source["summary"]["stroke_ml"],flow_sv,true_vti,projected_vti,measured_vti,math.pi*measured_vti,
              max(r["true_cm_s"] for r in frames),max(r["projected_cm_s"] for r in frames),
              max(r["measured_cm_s"] for r in frames),prf/2/SHIFT_PER_CM_S)
    for key,value in zip(SUMMARY_KEYS,expected):
        require(abs(s[key]-value)<2e-6,"Native summary "+key+" disagrees with the samples.")
    require(s["aliased_pulses"]==aliases, "Integrated fold count differs.")


def decode(raw,angle,prf,backend,mode,elf_sha):
    lines=raw.decode("ascii").splitlines()
    require(len(lines)==N_FRAMES+3, "Incomplete native Doppler acquisition.")
    h=lines[0].split()
    require(len(h)==10 and h[:2]==["D1",backend] and list(map(int,h[2:4]))==[angle,prf],
            "Wrong native acquisition or settings.")
    caller,worker,sent,received,done,replied=map(int,h[4:])
    require(0 < caller < 2**31 and 0 < worker < 2**31 and ((caller != worker) == (backend == "qnx"))
            and 0 < sent <= received < done <= replied < 2**64, "Invalid native identity or timestamps.")
    summary_line=lines[1].split()
    require(len(summary_line)==14 and summary_line[0]=="S","Malformed Doppler summary.")
    summary=dict(zip(SUMMARY_KEYS,map(float,summary_line[1:11])))
    aliases,open_tick,close_tick=map(int,summary_line[11:])
    summary["aliased_pulses"]=aliases
    frames=[]
    for idx,line in enumerate(lines[2:-1]):
        row=line.split()
        require(len(row)==8 and row[0]=="F", "Malformed Doppler frame.")
        frame=dict(zip(FRAME_KEYS,map(float,row[1:7])))
        frame.update(time_ms=FRAME_MS*idx+FRAME_MS//2,aliased_pulses=int(row[7]))
        frames.append(frame)
    count=prf*PERIOD_MS//1000+1
    iq_line=lines[-1]
    require(iq_line.startswith("I ") and len(iq_line)==2+count*8,"Malformed native I/Q train.")
    iq_bytes=bytes.fromhex(iq_line[2:])
    require(len(iq_bytes)==count*4,"Invalid I/Q byte count.")
    source=source_beat()
    events={e["kind"]:e["time_ms"] for e in source["events"]}
    require(events["aortic_open"]==open_tick/4 and events["aortic_close"]==close_tick/4,
            "Native valve events differ from the source model.")
    receipt=dict(zip(CLOCKS,map(str,(sent,received,done,replied))))
    receipt.update(caller_pid=caller,worker_pid=worker,compute_ns=done-received,roundtrip_ns=replied-sent,
                   ipc_messages=int(backend=="qnx"),guest_elf_sha256=elf_sha)
    case={"schema":"ecg-doppler/v1","mode":mode,"backend":backend,"angle_deg":angle,"prf_hz":prf,
          "frame_ms":FRAME_MS,"period_ms":PERIOD_MS,"diameter_cm":2,"frequency_hz":2000000,"sound_speed_m_s":1540,
          "source_waveform_sha256":source["receipt"]["waveform_sha256"],
          "ejection_open_ms":open_tick/4,"ejection_close_ms":close_tick/4,"iq_format":"s16le-iq",
          "iq_count":count,"iq_b64":base64.b64encode(iq_bytes).decode("ascii"),
          "frames":frames,"summary":summary,"receipt":receipt}
    check_physics(case,iq_bytes,source)
    receipt["iq_sha256"]=sha256(iq_bytes).hexdigest()
    receipt["waveform_sha256"]=payload_digest(angle,prf,iq_bytes,frames,summary,open_tick,close_tick)
    return case


def verify_case(case,expected_elf):
    """Rebuild a saved JSON case using its I/Q payload, summary and native clock observations."""
    require(isinstance(case,dict) and case.get("schema")=="ecg-doppler/v1" and case.get("backend")=="qnx"
            and case.get("mode") in ("live","recorded"),"Choose a QNX Doppler acquisition file.")
    angle,prf=settings({k:case[k] for k in ("angle_deg","prf_hz")})
    receipt=case["receipt"]
    require(receipt["guest_elf_sha256"]==expected_elf and re.fullmatch("[0-9a-f]{64}",expected_elf),
            "The recorded executable differs from this study.")
    frames=case["frames"]
    require(isinstance(frames,list) and len(frames)==N_FRAMES,"Unexpected frame count.")
    iq=base64.b64decode(case["iq_b64"],validate=True)
    require(len(iq)==4*(prf*PERIOD_MS//1000+1),"Wrong number of complex samples.")
    summary=case["summary"]
    header="D1 qnx "+" ".join(map(str,[angle,prf,receipt["caller_pid"],receipt["worker_pid"],
                                        *(receipt[k] for k in CLOCKS)]))
    stats="S "+" ".join(f"{summary[k]:.8f}" for k in SUMMARY_KEYS)+" "+" ".join(map(str,(
        summary["aliased_pulses"],round(4*case["ejection_open_ms"]),round(4*case["ejection_close_ms"]))))
    rows=["F "+" ".join(f"{r[k]:.8f}" for k in FRAME_KEYS)+" "+str(r["aliased_pulses"]) for r in frames]
    raw="\n".join([header,stats,*rows,"I "+iq.hex()]).encode("ascii")
    restored=decode(raw,angle,prf,"qnx",case["mode"],expected_elf)
    require(same_json(restored,case),"Export fields disagree with the reconstructed native result.")
    return restored


class DopplerTarget:
    def __init__(self,ssh):
        self.ssh=tuple(ssh or ())
        self.busy=Lock()

    def execute(self,request):
        angle,prf=settings(request)
        if not self.ssh:
            raise RuntimeError("Connect a QNX target to acquire a new Doppler study.")
        archive=json.loads(ARCHIVE.read_bytes())
        expected=archive["guest_elf_sha256"]
        require(re.fullmatch("[0-9a-f]{64}",expected),"Invalid reference executable.")
        remote="/tmp/ecg-doppler-"+expected[:16]
        require(remote==archive["guest_executable"],"Unexpected reference executable path.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("A Doppler acquisition is already running on this target.")
        try:
            def call(args):
                result=subprocess.run([*self.ssh,*args],input=b"",capture_output=True,timeout=12)
                if result.returncode:
                    raise RuntimeError("QNX Doppler worker unavailable. Check the target kit installation.")
                return result.stdout
            digest=call(["openssl","dgst","-sha256",remote]).decode("ascii").split()
            if not digest or digest[-1].lower()!=expected:
                raise RuntimeError("QNX Doppler executable differs from the study fingerprint.")
            try:
                return decode(call([remote,str(angle),str(prf)]),angle,prf,"qnx","live",expected)
            except (ValueError,UnicodeError) as exc:
                raise RuntimeError("Inconsistent response from QNX Doppler worker.") from exc
        except subprocess.TimeoutExpired:
            raise RuntimeError("QNX Doppler worker timed out.") from None
        finally:
            self.busy.release()
