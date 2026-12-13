import {Vector3} from "./three.module.js";
import {sensorPoints} from "./organ-manikin.js";
import {drawSignal,prettyMs} from "./organ-sensor-plot.js";
import {probes,full,reasonLabels} from "./organ-sensor-data.js";

const white="#edf6fb",muted="#9cb9c8",mint="#7ce7d2",amber="#ffb77e";
const png=canvas=>new Promise((resolve,reject)=>canvas.toBlob(
  blob=>blob?resolve(blob):reject(Error("Could not export this image.")),"image/png"));

// Compose a fixed 4K engineering plate directly from the active 3D projection
// and the same signal arrays used for inspection. No viewport screenshot.
export async function sensorImage(scene,state,series,readouts,report,bounds){
  const {cam,ms,slot,mode}=state;
  const canvas=document.createElement("canvas");canvas.width=3840;canvas.height=2160;
  const ctx=canvas.getContext("2d");
  ctx.scale(2,2);
  const label=(s,x,y,size=16,c=white,w=500,mono=false,align="left")=>{
    ctx.fillStyle=c;ctx.textAlign=align;
    ctx.font=w+" "+size+"px "+(mono?'Consolas, monospace':'"Segoe UI", system-ui, sans-serif');
    ctx.fillText(String(s),x,y);
  };
  function rect(x,y,w,h,c){ctx.fillStyle=c;ctx.fillRect(x,y,w,h);}
  rect(0,0,1920,1080,"#06121b");
  rect(40,44,5,56,mint);
  label("ECG Replay Lab",64,67,26,white,700);
  label("SENSOR INTEGRITY     /     "+(mode==="faults"?"FAULT INJECTION":mode==="clean"?"CLEAN CONTROL":"LOCAL PACKETS"),65,96,17,mint,600,true);
  label(prettyMs(ms),1880,74,41,white,650,true,"right");
  label("MODEL TIME",1880,100,14,muted,500,true,"right");
  const g=ctx.createRadialGradient(369,550,4,369,550,530);
  g.addColorStop(0,"#224454");g.addColorStop(1,"#091a25");
  rect(40,134,646,856,g);
  let points;
  const aspect=646/856,snap=scene.snapshot(3040,aspect,cam=>{
    points=sensorPoints.map(p=>new Vector3(...p).project(cam));
  });
  const scale=Math.min(646/snap.width,856/snap.height);
  ctx.drawImage(snap,363-snap.width*scale/2,562-snap.height*scale/2,snap.width*scale,snap.height*scale);
  label("REFERENCE",59,163,14,muted,600,true);
  label(({both:"Upper body",figure:"Full body"}[cam]??cam).toUpperCase(),59,968,15,white,600,true);
  if(cam==="figure"){
    const height=snap.height*scale,width=snap.width*scale;
    for(let i=0;i<6;i++){
      const a=points[i],x=363+a.x*width/2,y=562-a.y*height/2;
      if(x<63||x>660||y<150||y>977)continue;
      const right=[1,2,4].includes(i),track=readouts[i],color=track.bad?amber:probes[i].color;
      const lx=right?538:61,ly=[225,405,255,367,660,805][i],tail=lx+(right?0:126);
      const clear=right?x+15<tail:x-15>tail;
      ctx.fillStyle=color;ctx.strokeStyle=color;
      ctx.beginPath();ctx.arc(x,y,4.4,0,2*Math.PI);ctx.fill();
      ctx.lineWidth=track.bad?2:1;
      ctx.beginPath();ctx.arc(x,y,i===slot||track.bad?14:8,0,2*Math.PI);ctx.stroke();
      if(!clear)continue;
      ctx.beginPath();ctx.moveTo(tail,ly);ctx.lineTo(x,y);ctx.stroke();
      rect(lx,ly-24,126,48,track.bad?"#392820":"#091924");
      rect(lx+(right?0:123),ly-24,3,48,color);
      label(probes[i].name,lx+12,ly-5,15,white,600);
      label(track.seen?"SEQ "+track.seen.seq:"LOST",lx+12,ly+15,16,color,620,true);
    }
  }
  const x=721,w=1159;
  for(let i=0;i<6;i++){
    const p=probes[i],r=readouts[i],y=134+i*106;
    rect(x,y,w,99,i===slot?"#152f3d":"#0c1e2a");rect(x,y,4,99,r.bad?amber:p.color);
    label(p.name,x+21,y+32,20,white,650);
    label(r.label,x+20,y+72,32,r.bad?amber:p.color,650,true);
    label(p.units,x+132,y+72,15,muted);
    ctx.save();ctx.translate(x+214,y+7);drawSignal(ctx,929,84,series[i],ms,bounds,1.3);ctx.restore();
  }
  label("Observed  /  dashed reference",x+5,791,15,muted);
  label(prettyMs(bounds.start)+"   –   "+prettyMs(bounds.end),1880,791,16,muted,500,true,"right");
  const {expected:a,seen:b,mask}=readouts[slot];
  rect(x,813,w,177,"#0d212e");
  label(probes[slot].name,x+22,849,22,white,650);
  label(mask?"Mismatch   /   "+reasonLabels(mask).join(", "):"Matches reference",1858,849,19,mask?amber:mint,620,false,"right");
  const cols=[["CHANNEL",p=>probes[p.slot].name],["SOURCE PID",p=>p.pid],["SEQUENCE",p=>p.seq],["ROW",p=>p.row],["PAYLOAD",p=>full(p.q)]];
  label("Expected",x+23,929,18,muted);label("Observed",x+23,966,18,white);
  for(const [i,[title,fn]] of cols.entries()){
    const left=x+[196,386,581,760,890][i];
    label(title,left,894,15,muted,500,true);
    label(fn(a),left,929,21,muted,550,true);
    label(b?fn(b):"—",left,966,21,!b||fn(a)!==fn(b)?amber:white,550,true);
  }
  label("Synthetic replay   /   Wrist and ankle are delayed software loopbacks",40,1042,16,muted);
  const source=typeof mode==="string"?"QNX 8.0  ·  Recorded IPC":"Local  ·  Browser analysis";
  label(source+"     /     "+report.wrong.toLocaleString("en-US")+" of 157,500 checks failed",1880,1042,17,white,540,true,"right");
  return png(canvas);
}
