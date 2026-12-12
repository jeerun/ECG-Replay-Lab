import {projectPaintQueue, PAINT_POLICIES} from "./paint-queue-data.js";
import {traceUs} from "./receiver-clock-data.js";
import {requireEvidence} from "./native-pair.js";

// The captured process and the virtual painters occupy distinct process groups in the viewer.
export function paintQueueTrace(clock, {runId, beat, costMs, audit = null}) {
  const views = PAINT_POLICIES.map(policy => projectPaintQueue(clock, runId, beat, costMs, policy));
  const {run, source, beatMs, stepMs} = views[0], origin = BigInt(run.originNs);
  requireEvidence(!audit || audit.clockSha256 === clock.stdoutSha256, "The renderer audit belongs to another timer capture.");
  const modelPid = run.pid === 1 ? 2 : 1;
  const metadata = [], timed = [];
  function process(pid, name) {
    metadata.push({ph:"M",name:"process_name",pid,tid:0,args:{name}});
  }
  function lane(pid, tid, name) {
    metadata.push({ph:"M",name:"thread_name",pid,tid,args:{name}});
  }
  function instant(pid, tid, ns, cat, name, args) {
    timed.push({ph:"i",s:"t",pid,tid,ts:traceUs(BigInt(ns)),cat,name,args});
  }
  function span(pid, tid, start, end, cat, name, args) {
    timed.push({ph:"X",pid,tid,ts:traceUs(BigInt(start)),dur:traceUs(BigInt(end)-BigInt(start)),cat,name,args});
  }
  process(run.pid,"Measured QNX receiver · " + runId + " · PID " + run.pid);
  lane(run.pid,1,"Programmed timer deadlines");
  lane(run.pid,2,"Observed reads and receiver sleep");
  for (const r of run.receipts) {
    instant(run.pid,1,BigInt(r.deadlineNs)-origin,"qnx.timer.deadline","Timer deadline",
      {slot:r.slot, deadline_ns:r.deadlineNs});
    instant(run.pid,2,BigInt(r.receiveNs)-origin,"qnx.timer.receive","Read pulse",
      {slot:r.slot, receive_ns:r.receiveNs, ordinal:r.index});
  }
  if (run.stall) span(run.pid,2,BigInt(run.stall.startNs)-origin,BigInt(run.stall.endNs)-origin,
    "qnx.receiver.sleep","Measured receiver sleep",{requested_ms:48});

  process(modelPid,"Modeled renderer · beat " + beat + " · " + costMs + " ms service");
  lane(modelPid,1,"Native cardiac event time");
  for (const load of [75,145]) {
    const ms = source["close"+load];
    instant(modelPid,1,ms*1e6,"model.valve.close","Aortic valve closes · " + load + "%",{load_pct:load,source_ms:ms});
  }
  for (const ms of source.gapTimes) {
    instant(modelPid,1,ms*1e6,"model.valve.sample","Different valve states at source",{source_ms:ms});
  }
  for (const [i,view] of views.entries()) {
    const name = view.policy === "fifo" ? "FIFO" : "Keep latest", tid = 2+i*4;
    lane(modelPid,tid,name+" · paint service");
    lane(modelPid,tid+1,name+" · frame outcomes");
    for (const job of view.jobs) {
      const row = view.source.samples[job.sourceMs/stepMs];
      const args = {policy:view.policy,slot:job.slot,source_ms:job.sourceMs,received_at_ns:job.receiveNs};
      if (row) Object.assign(args,{open_75:row.open75,open_145:row.open145});
      if (job.replacedNs !== null) {
        instant(modelPid,tid+1,job.replacedNs,"model.paint.replace","Replace pending frame",
          {...args,replaced_by_slot:job.bySlot});
      } else {
        span(modelPid,tid,job.startNs,job.finishNs,"model.paint.service","Paint slot "+job.slot,args);
        instant(modelPid,tid+1,job.finishNs,"model.paint.present","Present frame",
          {...args,payload_age_ns:job.finishNs-job.sourceMs*1e6});
      }
    }
    for (const [index,load] of [75,145].entries()) {
      lane(modelPid,tid+2+index,name+" · valve disagreement at "+load+"%");
      for (const w of view.mismatch[load]) {
        // Windows may end at a native sample or completed paint rather than at another receipt.
        const start = Math.round(w.startMs*1e6), end = Math.round((w.endMs ?? beatMs)*1e6);
        span(modelPid,tid+2+index,start,end,"model.valve.mismatch","Displayed valve differs",
          {policy:view.policy,load_pct:load,open_at_beat_end:w.endMs===null});
      }
    }
  }
  timed.sort((a,b) => a.ts-b.ts);
  return {displayTimeUnit:"ns",traceEvents:[...metadata,...timed],otherData:{
    source:"ECG Replay Lab · Renderer queue",run:runId,beat,cost_ms:costMs,origin_ns:run.originNs,
    receiver_pid:run.pid,receiver_stdout_sha256:clock.stdoutSha256,
    cardiac_waveform_sha256:clock.cardiacSha256,renderer_audit_sha256:audit?.stdoutSha256 ?? null,
    model_process_id:modelPid,scope:"Native tagged reads and programmed deadlines use guest timestamps. Paint service and presentation are modeled on that clock."
  }};
}
