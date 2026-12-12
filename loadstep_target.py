"""Decode a full, uninterrupted load-step experiment from one native IPC reply."""
from hashlib import sha256

from pump_target import COLUMNS, PERIOD_MS, ROOT, SAMPLE_MS, WARMUP, PumpTarget, decode_cycle, require

ARCHIVE = ROOT / "evidence/qnx-loadstep.json"
BEAT_COUNT = 13
SAMPLES = PERIOD_MS // SAMPLE_MS + 1
SETTINGS = (75,145)


def step_setting(request):
    require(isinstance(request,dict) and request.keys()=={"step_pct"} and
            type(request["step_pct"]) is int and request["step_pct"] in SETTINGS,
            "Choose a resistance step of 75% or 145%.")
    return request["step_pct"]


def decode(raw, setting, backend, mode, elf_hash):
    lines = raw.decode("ascii").splitlines()
    block = SAMPLES + 3
    require(len(lines)==1+BEAT_COUNT*block,"Incomplete load-step response.")
    header = lines[0].split()
    require(len(header)==9 and header[:2]==["LOADSTEP1",backend] and
            int(header[-1])==setting and setting in SETTINGS,"Unexpected load-step protocol.")
    caller,worker,sent,received,done,replied = map(int,header[2:8])
    require(0<sent<=received<=done<=replied and min(caller,worker)>0 and
            (caller!=worker)==(backend=="qnx"),"Invalid worker identity or monotonic timestamps.")
    beats = []
    for index in range(BEAT_COUNT):
        start=1+index*block
        phase="baseline" if index<3 else "step" if index<8 else "recovery"
        resistance=setting if phase=="step" else 100
        require(lines[start].split()==["B",str(index),str(resistance)],"Unexpected resistance schedule.")
        samples,events,summary=decode_cycle(lines[start+1:start+block],periodic=index<3)
        initial,final=samples[0],samples[-1]
        if beats:
            prev=beats[-1]["samples"][-1]
            require(all(initial[k]==prev[k] for k in COLUMNS[1:]),"Adjacent beats do not share a state.")
        require(abs(final["lv_ml"]-initial["lv_ml"]-summary["lv_cycle_change_ml"])<.00001 and
                abs(1.40*(final["ao_mmhg"]-initial["ao_mmhg"])-summary["arterial_cycle_change_ml"])<.00001,
                "Native storage changes disagree with the boundary samples.")
        # Integrate flow independently from the pressure drop and scheduled resistance.
        systemic=[((r["ao_mmhg"]-.045*r["aortic_ml_s"])-r["la_mmhg"])/(1.08*resistance/100)
                  for r in samples]
        volume=sum((a+b)*.5*SAMPLE_MS/1000 for a,b in zip(systemic,systemic[1:]))
        require(abs(volume-summary["cycle_systemic_ml"])<.02,"Systemic flow disagrees with the imposed resistance.")
        beats.append({"index":index,"phase":phase,"resistance_pct":resistance,"period_ms":PERIOD_MS,
                      "samples":samples,"events":events,"summary":summary})
    waveform=("\n".join(lines[1:])+"\n").encode("ascii")
    receipt={"caller_pid":caller,"worker_pid":worker,"send_ns":str(sent),"receive_ns":str(received),
             "done_ns":str(done),"reply_ns":str(replied),"compute_ns":done-received,"roundtrip_ns":replied-sent,
             "guest_elf_sha256":elf_hash,"waveform_sha256":sha256(waveform).hexdigest(),
             "ipc_messages":int(backend=="qnx"),"steps":(WARMUP+BEAT_COUNT)*PERIOD_MS*4,
             "step_ms":.25,"warmup_cycles":WARMUP,"sample_count":BEAT_COUNT*SAMPLES}
    return {"schema":"ecg-loadstep/v1","mode":mode,"backend":backend,"step_pct":setting,
            "period_ms":PERIOD_MS,"beats":beats,"receipt":receipt}


class LoadStepTarget(PumpTarget):
    def execute(self,request):
        return self.execute_profile(step_setting(request),ARCHIVE,"loadstep",decode)
