"""Decode and check the partitioned native left-heart solver response."""
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import subprocess
from threading import Lock

ROOT = Path(__file__).resolve().parent
ARCHIVE = ROOT / "evidence/qnx-pump.json"
PERIOD_MS = 840
SAMPLE_MS = 4
WARMUP = 40
COLUMNS = ("time_ms", "lv_ml", "lv_mmhg", "la_mmhg", "ao_mmhg",
           "mitral_ml_s", "aortic_ml_s", "mitral_open", "aortic_open")
KINDS = ("mitral_close", "aortic_open", "aortic_close", "mitral_open")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def setting_for(request):
    value = request.get("resistance_pct") if isinstance(request, dict) else None
    if type(value) is not int or not 70 <= value <= 160:
        raise ValueError("Systemic resistance must be an integer from 70 to 160 percent.")
    return value


def check_cycle(rows, events, summary, *, periodic=True):
    """Independent physical invariants applied to the samples returned by the worker."""
    require(0 < summary["esv_ml"] < summary["edv_ml"] < 357, "Invalid ventricular extrema.")
    require(0 < summary["ao_dia_mmhg"] < summary["ao_sys_mmhg"], "Invalid arterial pressure bounds.")
    stage_times = [e["time_ms"] for e in events]
    require(0 < stage_times[0] < stage_times[1] < stage_times[2] < stage_times[3] < PERIOD_MS,
            "Invalid or missing valve transition.")
    for row in rows:
        t = row["time_ms"]
        v, lv, la, ao, qm, qa = (row[c] for c in COLUMNS[1:7])
        require(summary["esv_ml"]-.00001 <= v <= summary["edv_ml"]+.00001 and
                summary["ao_dia_mmhg"]-.00001 <= ao <= summary["ao_sys_mmhg"]+.00001,
                "Sample outside receiver extrema.")
        require(abs(qm-max(0.,(la-lv)/.018)) < .0001 and abs(qa-max(0.,(lv-ao)/.030)) < .0001,
                "Valve pressure gradient or flux does not agree.")
        require(row["mitral_open"] == (qm > 0) and row["aortic_open"] == (qa > 0) and not (qm and qa),
                "Invalid one-way valve state.")
        require(row["mitral_open"] == (t < stage_times[0] or t >= stage_times[3]) and
                row["aortic_open"] == (stage_times[1] <= t < stage_times[2]),
                "Valve state differs from the simulated crossing time.")
        kick = 2.8*math.sin(math.pi*(t-5)/175)**2 if 5<t<180 else 0
        total = v + 1.40*(ao-.045*qa) + 14*(la-kick)
        require(abs(total-357.0) < .00002, "Conserved model pool disagrees with returned pressures.")
    if periodic:
        for col in COLUMNS[1:7]:
            require(abs(rows[0][col]-rows[-1][col]) < .00001, "Returned beat did not reach periodicity.")
        require(abs(summary["cycle_inflow_ml"]-summary["stroke_ml"]) < .005,
                "Periodic inflow disagrees with stroke volume.")
    require(abs(summary["cycle_outflow_ml"]-summary["stroke_ml"]) < .005,
            "Valve-integrated ejection and EDV minus ESV disagree.")
    require(abs(summary["net_balance_ml"]-summary["lv_cycle_change_ml"]) < .00001 and
            abs(summary["cycle_outflow_ml"]-summary["cycle_systemic_ml"]-summary["arterial_cycle_change_ml"]) < .00001,
            "Native cycle volume balance failed.")
    for col, total_key in (("mitral_ml_s","cycle_inflow_ml"),("aortic_ml_s","cycle_outflow_ml")):
        integrated = sum((a[col]+b[col])*.5*SAMPLE_MS/1000 for a,b in zip(rows,rows[1:]))
        expected=summary["stroke_ml"] if periodic else summary[total_key]
        require(abs(integrated-expected)<.15, "Displayed flow trace disagrees with its native integral.")


def decode_cycle(rows, *, periodic=True):
    require(len(rows)==2+PERIOD_MS//SAMPLE_MS+1, "Incomplete native cycle.")
    values = rows[0].split()
    require(values[0]=="S" and len(values)==10, "Missing receiver statistics.")
    edv,esv,pmin,pmax,inflow,outflow,systemic,delta,arterial_delta=map(float,values[1:])
    require(all(math.isfinite(float(n)) for n in values[1:]),"Non-finite receiver statistics.")
    fields = rows[1].split()
    require(len(fields)==5 and fields[0]=="E","Missing valve events.")
    events=[{"kind":name,"time_ms":int(tick)/4} for name,tick in zip(KINDS,fields[1:])]
    samples=[]
    for i,line in enumerate(rows[2:]):
        data=line.split()
        require(len(data)==9 and int(data[0])==i*SAMPLE_MS and all(v in ("0","1") for v in data[7:]),
                "Unexpected pump sample.")
        numeric=[float(n) for n in data[1:7]]
        require(all(math.isfinite(n) for n in numeric),"Non-finite pump sample.")
        samples.append(dict(zip(COLUMNS,[i*SAMPLE_MS,*numeric,data[7]=="1",data[8]=="1"])))
    sv=edv-esv
    summary={"edv_ml":edv,"esv_ml":esv,"stroke_ml":sv,"cardiac_output_l_min":sv*60/PERIOD_MS,
             "ef_pct":100*sv/edv if edv>0 else 0,"ao_sys_mmhg":pmax,"ao_dia_mmhg":pmin,
             "net_balance_ml":inflow-outflow,"cycle_inflow_ml":inflow,"cycle_outflow_ml":outflow,
             "cycle_systemic_ml":systemic,"lv_cycle_change_ml":delta,"arterial_cycle_change_ml":arterial_delta}
    check_cycle(samples,events,summary,periodic=periodic)
    return samples,events,summary


def decode(raw, setting, backend, mode, elf_hash):
    rows = raw.decode("ascii").splitlines()
    require(len(rows)==3+PERIOD_MS//SAMPLE_MS+1, "Incomplete native response.")
    header = rows[0].split()
    require(len(header)==9 and header[:2]==["PUMP1",backend] and int(header[-1])==setting,
            "Native request identity differs.")
    caller,worker,send,receive,done,reply = map(int,header[2:8])
    require(0<send<=receive<=done<=reply and caller>0 and worker>0 and ((caller!=worker)==(backend=="qnx")),
            "Invalid worker identity or target timestamps.")
    samples,events,summary=decode_cycle(rows[1:])
    waveform=("\n".join(rows[1:])+"\n").encode("ascii")
    receipt={"caller_pid":caller,"worker_pid":worker,"send_ns":str(send),"receive_ns":str(receive),
             "done_ns":str(done),"reply_ns":str(reply),"compute_ns":done-receive,"roundtrip_ns":reply-send,
             "guest_elf_sha256":elf_hash if backend=="qnx" else None,"waveform_sha256":sha256(waveform).hexdigest(),
             "ipc_messages":int(backend=="qnx"),"steps":(WARMUP+1)*PERIOD_MS*4,"step_ms":.25,
             "warmup_cycles":WARMUP,"sample_count":len(samples)}
    return {"mode":mode,"backend":backend,"resistance_pct":setting,"period_ms":PERIOD_MS,
            "samples":samples,"events":events,"summary":summary,"receipt":receipt}


class PumpTarget:
    def __init__(self, ssh):
        self.ssh=tuple(ssh or ())
        self.busy=Lock()

    def execute(self, request):
        return self.execute_profile(setting_for(request), ARCHIVE, "pump", decode)

    def execute_profile(self, value, archive, kind, decoder):
        if not self.ssh:
            raise RuntimeError("Connect a QNX target to solve a new beat. Recorded cases are available offline.")
        proof=json.loads(archive.read_bytes())
        expected=proof["guest_elf_sha256"]
        if not re.fullmatch(r"[0-9a-f]{64}",expected):
            raise RuntimeError(f"Invalid archived {kind} executable fingerprint.")
        remote=f"/tmp/ecg-{kind}-"+expected[:16]
        if remote != proof["guest_executable"]:
            raise RuntimeError(f"The {kind} executable does not match its archive.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError(f"The QNX {kind} worker is busy. Retry this setting.")
        try:
            def call(args):
                result=subprocess.run([*self.ssh,*args],input=b"",capture_output=True,timeout=12)
                if result.returncode:
                    raise RuntimeError(f"QNX {kind} worker unavailable. Check the target kit installation.")
                return result.stdout
            hashed=call(["openssl","dgst","-sha256",remote]).decode("ascii").split()
            if not hashed or hashed[-1].lower()!=expected:
                raise RuntimeError(f"QNX {kind} executable differs from the verified fingerprint.")
            raw=call([remote,str(value)])
            try:
                return decoder(raw,value,"qnx","live",expected)
            except (ValueError,UnicodeError) as exc:
                raise RuntimeError(f"The QNX receiver returned an inconsistent {kind} result.") from exc
        except subprocess.TimeoutExpired:
            raise RuntimeError(f"The QNX {kind} worker timed out.") from None
        finally:
            self.busy.release()
