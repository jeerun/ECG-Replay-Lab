// A row borrows the last optical transaction until a new sample arrives.
// Keep the original receipt and event indices even on a later display tick.
import {step,opticalAt,joins,linkLabels} from "./signal-link-data.js";

const phases=["send","wait","receive","reply"];
export function transaction(run,row,optical){
  const record=optical?run.rows[opticalAt(row.ms)/step]:row;
  const packet=optical?record.bandIPC:record.busIPC;
  return {
    name:optical?"Optical":"Sensors",optical,packet,ms:record.ms,line:record.line,
    pid:Number(optical?run.band:run.bus),channel:Number(optical?run.och:run.ch),server:Number(run.server),
    highlights:phases.map(phase=>({phase,entry:packet[phase]}))
  };
}

// The traceprinter excerpt uses a single counter. Absolute application
// timestamps and playback time never participate in these differences.
export function ipcWindow(run,ms,focus=null){
  if(focus!==null&&focus!==0&&focus!==1)throw RangeError("Unknown IPC stream.");
  const row=run.rows[ms/step];
  const lanes=[transaction(run,row,false),transaction(run,row,true)];
  const timeline=lanes.flatMap((lane,i)=>lane.highlights.map(e=>({...e,lane:i})))
    .filter(e=>focus===null||e.lane===focus)
    .sort((a,b)=>a.entry.index-b.entry.index);
  const base=timeline[0].entry.cycles,last=timeline.at(-1).entry.cycles;
  const hz=run.kernel.hz;
  const offset=e=>e.cycles-base;
  const pct=e=>100*offset(e)/(last-base);
  const ns=e=>Math.round(offset(e)*1e9/hz);
  for(const item of timeline){
    item.ns=ns(item.entry);item.pct=pct(item.entry);
  }
  for(const [i,lane] of lanes.entries()){
    lane.visible=focus===null||focus===i;
    if(!lane.visible)continue;
    const {send,receive,reply}=lane.packet;
    lane.start=pct(send);lane.end=pct(reply);lane.receive=pct(receive);
    // Independently round each interval from the original cycle differences.
    lane.toReceive=Math.round((receive.cycles-send.cycles)*1e9/hz);
    lane.toReply=Math.round((reply.cycles-receive.cycles)*1e9/hz);
  }
  const intervening=timeline.at(-1).entry.index-timeline[0].entry.index+1-timeline.length;
  return {lanes,timeline,intervening,hz,base,cycles:last-base,span:timeline.at(-1).ns,ms,focus};
}

export function eventDescription(window,index){
  const {lane:i,entry:e,phase}=window.timeline[index],lane=window.lanes[i];
  const channel="channel "+lane.channel,from=lane.name+" PID "+lane.pid;
  const server="Monitor PID "+lane.server;
  if(phase==="send")return [lane.name+" · MsgSend",from+" sends to "+channel+". The kernel records the target and receive ID."];
  if(phase==="receive")return [lane.name+" · MsgReceive",server+" receives the message on "+channel+". Match "+e.tag+" to the send."];
  if(phase==="reply")return [lane.name+" · MsgReply",server+" replies to "+from+". Send to reply took "+(lane.packet.span/1000).toFixed(3)+" µs."];
  return [lane.name+(e.name==="THSEND"?" · Send blocked":" · Reply blocked"),from+
    (e.name==="THSEND"?" is waiting for the monitor to receive its message.":" is waiting for the monitor to reply.")];
}

// Chrome JSON can be opened directly in Perfetto. Preserve all four
// selected kernel records per exchange and add an explicitly derived span
// on the sender. No synthetic scheduling state fills gaps in the capture.
export function signalTrace(run){
  const hz=run.kernel.hz,traceEvents=[];
  const us=e=>Math.round(e.cycles*1e9/hz)/1000;
  for(const [pid,name] of [[run.server,"Monitor"],[run.bus,"Sensors"],[run.band,"Optical"]]){
    traceEvents.push({ph:"M",pid:+pid,tid:1,name:"process_name",args:{name:name+" · QNX "+pid}});
    traceEvents.push({ph:"M",pid:+pid,tid:1,name:"thread_name",args:{name:"Main thread"}});
  }
  const messages=[];
  for(const row of run.rows){
    for(const optical of row.opticalId?[false,true]:[false]){
      const t=transaction(run,row,optical),tx=t.packet;
      const joinsUsed=optical?[4]:[0,1,2,3,4];
      const checks=Object.fromEntries(joinsUsed.map(i=>[joins[i].id,linkLabels[row.results[i]]]));
      const args={mode:run.mode,model_ms:t.ms,stdout_line:t.line,channel:t.channel,sender_pid:t.pid,
        server_pid:t.server,rcvid:tx.send.tag.slice(6),send_line:tx.send.line,reply_line:tx.reply.line};
      if(optical)Object.assign(args,{publication:row.o.seq,wrist_id:row.o.wristId,expected_wrist_id:row.ref.wristId});
      messages.push({ph:"X",pid:t.pid,tid:1,ts:us(tx.send),dur:tx.span/1000,cat:"QNX.IPC",
        name:t.name+" send to reply",args:{...args,checks}});
      for(const {entry:e} of t.highlights){
        messages.push({ph:"i",s:"t",pid:e.pid,tid:1,ts:us(e),cat:e.name.startsWith("TH")?"QNX.THREAD":"QNX.COMM",
          name:e.name,args:{...args,line:e.line,cycles:e.cycles,cycles_per_second:hz,tag:e.tag}});
      }
    }
  }
  messages.sort((a,b)=>a.ts-b.ts||(a.args.line||0)-(b.args.line||0));
  return {displayTimeUnit:"ns",traceEvents:traceEvents.concat(messages)};
}
