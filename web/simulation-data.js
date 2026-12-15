// One recorded position drives the model, the plotted signals and both IPC lanes.
// The 4 ms times below are *model* time. Kernel spans use the captured cycle clock.
import {channels,events,joins,MATCH,PREROLL,blocked,linkOf,step,endMs,opticalAt,linkParams} from "./signal-link-data.js";
import {human,unit,inspectPacket} from "./organ-sensor-data.js";

export const views={
  chest:{title:"Heart & lungs",slots:[1,2,3],extra:"Heart close-up",detail:"heart"},
  valve:{title:"Aortic valve",slots:[1]},
  brain:{title:"Brain",slots:[0],extra:"Cross-section",detail:"section"},
  wrist:{title:"Wrist",slots:[6,4],extra:"Inside wrist",detail:"inside"},
  vessel:{title:"Blood flow",slots:[1],extra:"Side view",detail:"side"},
  ankle:{title:"Ankle",slots:[5]},
  figure:{title:"Full body",slots:[1,0,2,3,6,4,5]}
};
export const cameras=["brain","chest","chest","chest","wrist","ankle","wrist"];
export const channelNames=["Brain","Aorta","Left lung","Right lung","Wrist","Ankle","Wrist SpO₂"];
export const order=[1,0,2,3,4,5,6];
export const binding=events.find(e=>e.id==="binding");
export const period=endMs+step;
export const clampMs=n=>Math.min(endMs,Math.max(0,Math.round(n/step)*step));
export const tissueLayer=state=>state.layer||(state.detail?"surface":"inside");
export function lungFocus({camera,slot,detail}){
  return camera==="chest"&&!detail&&(slot===2||slot===3)?slot:0;
}

// A focused replay starts with a fault on the selected signal. Keep the
// wrist ID example as the first experiment on the overview and in the tour.
export function replayTarget(state){
  const focus=lungFocus(state);
  const id=focus?"swap":state.camera==="brain"?"source":state.camera==="ankle"?"drop":
    state.camera==="wrist"&&state.slot===4?"cycle":state.camera==="chest"&&state.detail?"hold":"binding";
  const e=events.find(e=>e.id===id);
  const label={swap:"Replay swap",source:"Wrong PID",drop:"Packet loss",cycle:"Late packet",hold:"Frozen ID"};
  return {...e,slot:focus||e.slot,button:label[id]||"Replay fault"};
}

// Draw a connection only for a complete packet from the named source.
// A coincidentally equal total or identical rounded values prove nothing.
export function lungRoutes(row){
  const [a,b]=[row.seen[2],row.seen[3]];
  if(!a||!b)return null;
  const crossed=a.slot===3&&b.slot===2;
  const left=crossed?b:a,right=crossed?a:b;
  if(inspectPacket(row.expected[2],left)||inspectPacket(row.expected[3],right)||
    left.seq!==right.seq||left.row!==right.row||
    crossed!==blocked(row.results[linkOf[2]]))return null;
  return {crossed,left:human(left.q),right:human(right.q),sum:human(left.q+right.q),seq:left.seq};
}

export function initialState(query,reduced){
  const fixed=query.has("ms"),fault=query.get("mode")==="faults";
  const channel=fault&&!query.has("channel")?binding.slot:channels.findIndex(c=>c.id===query.get("channel"));
  const requested=query.get("camera");
  const camera=Object.hasOwn(views,requested)?requested:cameras[channel]||"chest";
  const slot=views[camera].slots.includes(channel)?channel:views[camera].slots[0];
  const ms=Number(query.get("ms"));
  const cut=Number(query.get("cut")??3);
  const layer=camera==="chest"&&["surface","inside"].includes(query.get("layer"))?query.get("layer"):"";
  return {camera,slot,layer,cut:Number.isInteger(cut)&&cut>=-55&&cut<=55?cut:3,detail:Boolean(views[camera].detail&&query.get("detail")==="1"),
    ms:fixed&&Number.isFinite(ms)?clampMs(ms):fault?binding.start:1976,
    mode:fault?"faults":"clean",playing:!(fixed||fault||reduced),rate:.5};
}

export function simulationParams({ms,mode,camera,slot,detail,cut,layer}){
  const link=new URLSearchParams({view:"simulation",camera,channel:channels[slot].id,mode,ms});
  if(detail)link.set("detail","1");
  if(camera==="chest"&&layer)link.set("layer",layer);
  if(camera==="brain"&&detail&&Number.isInteger(cut))link.set("cut",cut);
  return link;
}
export function inspectionParams({ms,mode,slot},trace=true){
  const link=linkParams({ms,slot,mode,policy:"linked",display:"pairs"});
  if(trace)link.set("panel","trace");
  return link;
}

export function sample(row,k){
  if(k===6)return row.o.valid?row.o.pct:null;
  return row.seen[k]?row.seen[k].q/unit:null;
}
export function reading(row,k){
  const code=row.results[linkOf[k]];
  if(code!==MATCH)return code===PREROLL?"Wait":"Held";
  return k===6?String(row.o.pct):human(row.seen[k].q);
}
export function summary(row){
  const missing=row.results.filter(r=>r===PREROLL).length;
  const valid=row.results.filter(r=>r===MATCH).length;
  const failed=joins.length-valid-missing;
  return {valid,failed,missing,packets:row.masks.filter(x=>!x).length};
}
export function incident(row){
  if(!row.results.some(blocked))return null;
  const e=events.find(e=>e.start<=row.ms&&row.ms<e.end);
  if(e)return e;
  // The optical sample (84 ms) and delayed probes can outlast the injected error.
  const slot=order.find(k=>blocked(row.results[linkOf[k]]));
  return {id:"upstream",slot,title:"Source rejected",start:row.ms,
    detail:"This sample depends on an earlier failed check. Inspect its source before releasing the value."};
}
export function traceRows(run,row){
  return [["Sensors",row.busIPC,run.bus,run.ch,row.ms],["Optical",row.bandIPC,run.band,run.och,opticalAt(row.ms)]]
    .map(([name,ipc,pid,ch,ms])=>({name,pid,ch,ms,row:run.rows[ms/step].line,
      send:ipc.send.line,receive:ipc.receive.line,reply:ipc.reply.line,us:(ipc.span/1000).toFixed(3)}));
}

// Integrate the recorded ejection curve once. A small constant drift keeps
// the illustration moving between peaks. Units are scene lengths per beat,
// not a velocity measurement. Looking up a position never advances the model.
export function advection(samples){
  const count=840/step;
  if(samples.length<count)throw Error("Incomplete reference beat.");
  const flux=samples.slice(0,count).map(s=>Math.max(0,s.aortic_ml_s));
  const cumulative=[0];
  for(let i=0;i<count;i++){
    const f=.5*(flux[i]+flux[(i+1)%count]);
    if(!Number.isFinite(f))throw Error("Invalid reference flow.");
    cumulative.push(cumulative[i]+f);
  }
  const total=cumulative[count];
  return ms=>{
    const n=ms/step,beat=Math.floor(n/count),i=n-beat*count,j=Math.floor(i),t=i-j;
    const integrated=total?((1-t)*cumulative[j]+t*cumulative[j+1])/total:i/count;
    return beat+.34*i/count+.66*integrated;
  };
}

// Stop exactly on the selected packet even when the browser skips frames.
export function advance(position,elapsed,rate,stop=null){
  const next=position+elapsed*rate;
  if(stop!==null&&next>=stop)return {position:stop,ms:stop,done:true};
  const p=next%period;
  return {position:p,ms:Math.floor(p/step)*step,done:false};
}
