import {policyIntervals} from "./policy-intervals.js";
import {requireEvidence} from "./native-pair.js";
import {traceUs} from "./receiver-clock-data.js";
import {sampleUnits} from "./pressure-residual-data.js";

const nsPerMs = 1_000_000;

export function policyIntervalTrace(left, right, policy, beat, load, cursorNs = null) {
  const report = policyIntervals(left, right, policy, beat, load);
  requireEvidence(cursorNs === null || (Number.isSafeInteger(cursorNs) &&
    cursorNs >= report.startNs && cursorNs < report.endNs), "Select a cursor inside the common display interval.");
  const {run,atNs,observedNs,clockSha256,auditSha256,receiverPid,cardiacSha256,cerebralSha256,
    inputSha256,observedInputSha256,leftCostUs,rightCostUs,leftProofSha256,rightProofSha256,startNs,endNs} = report;
  const shared = {policy,beat,load_pct:load};
  const native = [left.trial.nativeReplay(policy), right.trial.nativeReplay(policy)];
  const [measured] = native;
  const metadata = [], timed = [];
  // PIDs 1, 2 and 3 are synthetic lane groups. Measured QNX PIDs and absolute IPC clocks are argument values.
  function label(pid, tid, name) {
    metadata.push({ph:"M",name:tid ? "thread_name" : "process_name",pid,tid,args:{name}});
  }
  function instant(pid, tid, cat, name, t, args) {
    timed.push({ph:"i",s:"t",pid,tid,cat,name,ts:traceUs(BigInt(t)),args});
  }
  function span(pid, tid, cat, name, start, end, args) {
    timed.push({ph:"X",pid,tid,cat,name,ts:traceUs(BigInt(start)),dur:traceUs(BigInt(end-start)),args});
  }
  label(1,0,"Receiver and valve comparison");
  label(1,1,"Tagged source samples · simulated physiology");
  label(1,2,"Observed reads · QNX receiver");
  label(1,3,"Read-time adjustment · replay");
  label(1,4,"Valve disagreement · both displays");
  label(1,5,"Selected replay cursor");
  const study = left.trial.studies[load];
  const cardiac = study.heart.beats[beat-1].samples, cerebral = study.high.beats[beat-1].samples;
  for (const job of measured.jobs) {
    const {slot,sourceMs,observedReadNs,readNs} = job;
    const sourceNs = sourceMs * nsPerMs;
    if (sourceNs < endNs) {
      const i = sourceMs / measured.stepMs;
      const heart = cardiac[i], brain = cerebral[i];
      requireEvidence(heart?.time_ms === sourceMs && brain?.time_ms === sourceMs, "Missing tagged physiology sample.");
      instant(1,1,"source.sample","Source sample",sourceNs,{...shared,slot,source_ms:sourceMs,
        open:Number(heart.aortic_open),aorta_units:sampleUnits(heart.ao_mmhg),brain_units:sampleUnits(brain.bed_mmhg)});
    }
    if (observedReadNs < endNs) instant(1,2,"clock.read","Observed QNX read",observedReadNs,
      {slot,source_ms:sourceMs,observed_read_ns:observedReadNs,receiver_pid:receiverPid,
        monotonic_ns:String(BigInt(measured.originNs) + BigInt(observedReadNs)),clock_sha256:clockSha256});
    if (readNs !== observedReadNs && readNs < endNs) instant(1,3,"model.read","Retimed read",readNs,
      {slot,source_ms:sourceMs,observed_read_ns:observedReadNs,read_ns:readNs,input_sha256:inputSha256});
  }

  for (const [index, point] of [left,right].entries()) {
    const replay = native[index], pid = index + 2, cost = point.costUs / 1000;
    const args = {...shared,cost_us:point.costUs,caller_pid:replay.call.callerPid,
      worker_pid:replay.call.workerPid,proof_sha256:replay.proofSha256};
    label(pid,0,cost.toFixed(2) + " ms · retimed queue projection");
    label(pid,1,"Modeled paint service");
    label(pid,2,"Waiting frame replaced");
    label(pid,3,"Displayed source frame · common interval");
    for (const job of replay.jobs) {
      const row = {...args,slot:job.slot,source_ms:job.sourceMs,read_ns:job.readNs,line:job.lineNumber,job_row:job.text};
      if (job.startNs !== null && job.startNs < endNs) {
        span(pid,1,"model.paint","Paint frame",job.startNs,Math.min(job.finishNs,endNs),
          {...row,start_ns:job.startNs,finish_ns:job.finishNs});
      } else if (job.replacedNs !== null && job.replacedNs < endNs) {
        instant(pid,2,"model.replace","Replace waiting frame",job.replacedNs,
          {...row,replaced_ns:job.replacedNs,replaced_by_slot:job.bySlot});
      }
    }
    for (const hold of point.trial.report.policies[policy].holds) {
      const start = Math.max(startNs,hold.startNs), end = Math.min(endNs,hold.endNs);
      if (start >= end) continue;
      const frame = point.trial.at(start,beat,load)[policy];
      span(pid,3,"display.hold","Hold frame",start,end,
        {...args,start_ns:start,end_ns:end,slot:frame.slot,source_ms:frame.sourceMs,open:Number(frame.open),
          aorta_units:frame.aortaUnits,brain_units:frame.brainUnits,line:frame.lineNumber,job_row:frame.text});
    }
  }

  for (const [i,interval] of report.intervals.entries()) {
    const {left:a,right:b,startNs:start,endNs:end,durationNs,segmentCount} = interval;
    span(1,4,"valve.disagreement","Valve disagreement",start,end,{...shared,interval_index:i+1,
      start_ns:start,end_ns:end,duration_ns:durationNs,segment_count:segmentCount,left_cost_us:leftCostUs,right_cost_us:rightCostUs,
      left_slot:a.slot,right_slot:b.slot,left_open:Number(a.open),right_open:Number(b.open),
      left_source_ms:a.sourceMs,right_source_ms:b.sourceMs,left_line:a.lineNumber,right_line:b.lineNumber,
      left_job_row:a.text,right_job_row:b.text,left_proof_sha256:leftProofSha256,right_proof_sha256:rightProofSha256});
  }
  if (cursorNs !== null) {
    const segment = report.segments.find(s => cursorNs >= s.startNs && cursorNs < s.endNs);
    instant(1,5,"replay.cursor","Replay cursor",cursorNs,{...shared,cursor_ns:cursorNs,
      left_slot:segment.left.slot,right_slot:segment.right.slot,left_open:Number(segment.left.open),right_open:Number(segment.right.open)});
  }
  timed.sort((a,b) => a.ts-b.ts);
  const selection = {leftCostUs,rightCostUs,policy,beat,load,cursorNs};
  return {displayTimeUnit:"ns",traceEvents:[...metadata,...timed],
    otherData:{schema:"ecg-valve-timeline/v1",selection,run,atNs,observedNs,clockSha256,auditSha256,cardiacSha256,
      cerebralSha256,inputSha256,observedInputSha256,leftProofSha256,rightProofSha256,receiverPid,
      originNs:measured.originNs,guestSystem:measured.guestSystem,sourceSha256:measured.sourceSha256,elfSha256:measured.elfSha256,
      startNs,endNs,totalNs:report.totalNs,intervalCount:report.intervals.length,unitsPerMmHg:left.trial.report.unitsPerMmHg,
      workerCalls:native.map((replay,i)=>({costUs:[leftCostUs,rightCostUs][i],...replay.call})),
      timebase:"Times are relative to the captured receiver origin. Original reads are measured. Frame service and display times are modeled from the retimed input. Worker IPC timestamps are absolute guest clock strings in workerCalls."}};
}
