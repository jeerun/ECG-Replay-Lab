// A small local nearest-centroid classifier. It maps questions to evidence
// queries. All values in the answer come from the verified in-memory records.
import {organNames,routeFrame,motionHash} from "./motion-data.js";
import {valveCheck,valveStudy} from "./motion-valve.js";

import {trainTopics,safeQuestion as isPublicQuestion} from "./evidence-topics.js";

const examples={
  fault:[
    "why did this fail wrong lung same frame",
    "find the root cause or bug what happened here explain the fault",
    "why is there a mismatch at frame 300 why is the reply wrong",
    "why is right volume different from left how much is the error",
    "what went wrong why did this sample get rejected",
    "what broke how could a correct sequence hide the defect",
    "was this a misroute or a real change in volume",
    "why two values which response is bad how much would it underread",
    "which channel got the request by mistake what caused the drop",
    "why can a valid frame be misleading if it reaches another organ",
    "the right lung is smaller missing volume sudden unexpected loss or jump in volume"
  ],
  guard:[
    "how to fix this prevent it and retry safely",
    "which check caught the wrong route verify worker identity",
    "compare sequence only to route guard what would the patch change",
    "how does the correction work why retry how is it recovered",
    "checking the sequence alone sufficient check more than the frame id",
    "where is the validation in c source code ConnectServerInfo",
    "is the sequence number enough which policy should i use",
    "what should the router validate before accepting this response",
    "what protects against corrupt or bad replies validating a reply and retrying on the correct connection"
  ],
  kernel:[
    "what did qnx actually do show the kernel events prove it",
    "how does qnx message passing and blocking work",
    "what does threply mean which thread was blocked",
    "trace the ipc calls msgsend msgreceive msgreply",
    "show traceprinter lines receive id rcvid send reply",
    "which process ran first what does the microkernel show",
    "show the evidence kernel scheduling timeline"
  ],
  timing:[
    "how long did this take duration and latency",
    "why are the two times different compare kernel span and round trip",
    "show elapsed cycles microseconds nanoseconds clock frequency",
    "how fast was ipc when did the worker respond",
    "why two timings compare both times clocks latency difference",
    "how many cycles between send and reply",
    "what is included in the application roundtrip timing"
  ],
  worker:[
    "which worker is this where did the command go",
    "identify the sender and destination process pid for this organ",
    "what is the channel id which coid socket connection and chid",
    "how many processes which one rendered the brain",
    "who sent and who received this message show the endpoint",
    "what is the router process id"
  ],
  motion:[
    "what drives the simulation explain the movement",
    "what moves this organ how is organ motion controlled",
    "where do these numbers come from which values move the model",
    "what is the flow rate or volume and pressure at this frame",
    "how is the heart beating what controls twist and contraction",
    "how do the lungs expand or breathe how does the diaphragm move",
    "breathing rate and airflow drive the animated lung flow model",
    "left right lung flow readout per second volume controls for this animation",
    "what animates the brain arteries and vessel pulse",
    "how is this sample mapped to the mesh what are the weights"
  ],
  delivery:[
    "why is this frozen held stale paused or missing frames",
    "what happened to the publisher failover during the outage",
    "how many samples did pulse and polling miss",
    "compare standby paths disconnect notify detection timer",
    "why is the signal delayed which stream delivered this frame",
    "how do you sync the display with the batch different recordings",
    "how do pulse and poll recover after the process exits",
    "what happened on primary exit publisher stopped holding frames"
  ],
  valve:[
    "why do the valve states disagree between screens",
    "did the poll miss an open valve",
    "peak valve gap total time disagreement and display mismatch",
    "how to compare the valve aperture open versus closed",
    "duration of missed ejection in the aortic valve check",
    "which display shows the valve opening while frozen",
    "how long were the valves different"
  ],
  verify:[
    "how can i reproduce this test run it again",
    "show cli commands for a regression and continuous integration ci",
    "how do i check the capture offline export junit csv perfetto",
    "download and export a trace to perfetto or open a saved trace locally",
    "can i validate the transcript hash and run it on qnx",
    "what should a developer do next how to debug verify",
    "how to download inspect the evidence file",
    "rerun regression checks validate an exported capture with a script"
  ],
  limits:[
    "is this real live patient data or a synthetic model",
    "is this a medical device clinical tool diagnosis",
    "is it a benchmark what are the limitations",
    "hardware deadline guarantee and performance guarantees supported by timing data",
    "is this from hardware or a recorded virtual machine",
    "is the geometry measured can i trust the numbers"
  ]
};
export const debugTopics=Object.keys(examples);
const classifier=trainTopics(examples);
export const trainingSize=classifier.trainingSize;
export function localPlan(question){
  if(!safeQuestion(question))return ["unknown"];
  if(/\b(?:guarantee\w*|worst.case|prove\w*|bound\w*|wcet|patient\w*|diagnos\w*|treatment\w*|medical|clinical|symptoms?|doses?|prescri\w*)\b/i.test(question))
    return ["limits"];
  if(/\b(?:fix\w*|guard\w*|detect\w*|reject\w*|catch|caught|retry|distinguish)\b/i.test(question)&&
    /\b(?:process\w*|channel\w*|worker\w*|endpoint\w*|pid|coid)\b/i.test(question))
    return ["worker","guard"];
  return classifier.localPlan(question);
}
export function safeQuestion(s){return isPublicQuestion(s);}
export function verifyPlan(input){
  return Array.isArray(input)&&input.length>=1&&input.length<=2&&new Set(input).size===input.length&&
    input.every(t=>typeof t==="string"&&(debugTopics.includes(t)||input.length===1&&t==="unknown"));
}
export function answerPlan(c,plan){
  if(!verifyPlan(plan))throw Error("Invalid debug selection.");
  const {batch,t,organ,run,f,hold,id}=c;
  const wrong=batch.rejected,correct=batch.retry,k=t.trace;
  const tx=(target=t)=>["tx","TX L"+target.line,target];
  const kernel=(target=t)=>["kernel","Trace L"+target.trace.start.line+"–"+target.trace.reply.line,target];
  const source=["source","C · dispatch()"];
  const display=["display","Display L"+f.line];
  const micro=ns=>(ns/1000).toFixed(3)+" µs";
  const value=t=>(t.value/100).toFixed(2);
  const pretty=organNames[organ].toLowerCase(),actual=organNames[t.via].toLowerCase();
  const recovered=((correct.value-wrong.value)/100).toFixed(2);
  const current="Frame #"+t.i+" · "+pretty;
  const frame="Frame #"+routeFrame+" · right lung";
  const workers=run.workers;
  const fact=(title,body,refs,action=null)=>({title,body,refs,action});
  const rows={
    fault:()=>fact(frame+" · misrouted request",
      "The test sent a right lung request over the left worker’s connection. PID "+wrong.w.pid+" returned "+value(wrong)+
      " mL with the correct frame number. The right worker returned "+value(correct)+" mL. A sequence check alone would miss a "+
      recovered+" mL difference. The QNX application rejected the first reply.",
      [tx(wrong),tx(correct),kernel(wrong),["step","Step through C",wrong]],"fault"),
    guard:()=>fact("What caught the wrong reply",
      "ConnectServerInfo returned PID "+wrong.w.pid+" on connection "+wrong.w.coid+". The registry expected PID "+
      correct.w.pid+" on "+correct.w.coid+". "+(wrong.w.channel===correct.w.channel?
      "Both workers use channel "+correct.w.channel+" in their own process, so channel number alone is insufficient. ":"")+
      "The router checked the worker, process, channel and sequence, then retried once.",
      [source,tx(wrong),kernel(correct),["step","Step through C",wrong]],"guard"),
    kernel:()=>fact(current+" · QNX IPC",
      "The QNX kernel recorded a send to PID "+t.w.pid+". The router entered "+k.wait.name+". Worker "+
      t.w.pid+" ran on CPU 0 and received "+k.receipt.tag+". The reply to router PID "+batch.pid+
      " closes this exchange. The application makes the route decision.",
      [kernel(),tx(),source]),
    timing:()=>fact(current+" · two time intervals",
      "The kernel send and reply events are "+k.cycles+" cycles apart at "+batch.kernel.hz+" Hz ("+micro(k.span)+
      "). Timestamps around MsgSend cover "+micro(t.roundtrip)+" in the application. They include time outside those two trace events. Neither value measures browser rendering.",
      [kernel(),tx()]),
    worker:()=>fact(current+" · process identity",
      "Router PID "+batch.pid+" used COID "+t.w.coid+" to reach the "+actual+" worker, PID "+t.w.pid+
      " on channel "+t.w.channel+". "+(t.accepted?"That matches the request.":"The router expected the right worker, so this reply was discarded.")+
      " The batch has four worker processes and one router.",[tx(),kernel()]),
    motion:()=>fact(current+" · model controls",
      "The "+actual+" reply contains "+value(t)+(t.via==="B"?" mmHg":" mL")+" and "+(t.rate/100).toFixed(2)+" mL/s. "+
      ({H:"The host uses its three weights for ventricular shortening, delayed twist and atrial contraction.",
        B:"The current and two delayed inflow samples modulate vessel illumination. The surface is an anatomical reference.",
        L:"Expansion, a smoothed base displacement and airflow move the left lobes.",
        R:"Expansion, a smoothed base displacement and airflow move the right lobes."})[organ]+
      " The pose stays fixed until the next received frame.",[tx(),display]),
    delivery:()=>fact("Display recording · "+(id==="P"?"poll":"pulse"),
      "The failover case deliberately exits its primary publisher. The last received sample is #"+f.seq+" from PID "+workers[f.id].pid+". "+
      (hold?"The display is holding it while the polling standby starts. ":"")+
      "Over this run the pulse path missed "+workers.E.missed+" frames and the polling path missed "+workers.P.missed+
      ". The host looks up the pose by sample index. The display and motion traces have independent clocks.",[display,tx()]),
    valve:()=>{
      const report=valveCheck(valveStudy(c.study,run,batch)),{pulse,poll}=report;
      const timing="The two displays disagree on open vs closed for "+(report.disagreement_ns/1e6).toFixed(3)+
        " ms across "+report.disagreement_intervals+" of "+report.intervals+" receipt intervals. ";
      const description=report.disagreement_intervals?
        "In the largest flow gap during disagreement, the pulse path shows #"+pulse.frame+" ("+
        (pulse.rate_centi_ml_s/100).toFixed(2)+" mL/s) and polling shows #"+poll.frame+" ("+
        (poll.rate_centi_ml_s/100).toFixed(2)+" mL/s). ":"No valve state changes are lost between the two paths in this window. ";
      return fact("Valve check · exit after #"+run.last,timing+description+
        "The host holds the last QNX delivery until the next receipt.",[["valve","Inspect both displays"],tx(batch.poses[pulse.frame].H)]);
    },
    verify:()=>fact("Reproduce the regression",
      "Run node tools/check_motion.mjs"+(batch.identity===motionHash?"":" --input qnx-motion.json")+" --policy sequence to expose the bad output. Run it again with --policy route. The first returns exit 1, the second returns 0. Use Verify & export for JUnit and Perfetto. Both checks use the same replies.",
      [["export","Verification"],source]),
    limits:()=>fact("Scope of the evidence",
      "QNX 8 ran the router and four workers in a one-CPU virtual machine. This browser replays the recording and draws illustrative anatomy using synthetic waveforms. It cannot diagnose a person or establish a hardware timing guarantee.",
      [["export","Capture hashes"],display]),
    unknown:()=>fact("No matching replay evidence",
      "I can trace an organ request, compare the two time intervals, explain the injected route failure or show how to reproduce it. Try “Which worker replied?”",[])
  };
  return plan.map(k=>rows[k]());
}
