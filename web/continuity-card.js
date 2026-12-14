// Export the current renderer and the recorded messages together. The
// curves break on a skipped sequence number even when a display holds.
import {frameAt,period,slots} from "./continuity-data.js";
import {bodyFrame} from "./organ-body-data.js";
import {number,ms,sec} from "./continuity-display.js";

const ink="#f1f8fa",muted="#aec3ce",grid="#284652",dark="#081722";
const hues={E:"#7ce6c8",P:"#ffbf79"};
const names={E:"QNX pulse",P:"1 s poll"};
const panels={both:"Overview",chest:"Chest",heart:"Heart",valve:"Aortic valve",
  lungs:"Lungs",film:"Synthetic projection",brain:"Cerebral vessels",section:"Coronal section"};
const metrics=["Aortic pressure","Cerebral bed pressure","Left lung ΔV","Right lung ΔV"];
const streams=["E","P"];
const mono='Consolas, "Liberation Mono", monospace';
const sans='"Segoe UI", Arial, sans-serif';
const reading=(f,k)=>(f.samples[k]/100).toFixed(2);

export function incidentCard({study,run,id,ns,camera,projections,data}){
  const canvas=document.createElement("canvas");
  canvas.width=2560;canvas.height=1600;
  const g=canvas.getContext("2d");
  const frames=Object.fromEntries(streams.map(key=>[key,frameAt(run,key,ns)]));
  const {E,P}=run.workers;
  const pair=!!(projections.E&&projections.P),shown=pair?streams:[id];
  const stamp=study.bundled?"Recording "+study.recording+"  /  QNX 8.0.0 x86pc":"Imported capture  /  Origin unattested";
  const delta=(frames.E.seq-frames.P.seq)*20;
  function rect(x,y,w,h,fill){
    g.fillStyle=fill;g.fillRect(x,y,w,h);
  }
  function text(s,x,y,size,color=ink,weight=500,right=false,digits=false,limit=2300){
    g.font=weight+" "+size+"px "+(digits?mono:sans);
    g.textAlign=right?"right":"left";
    g.fillStyle=color;g.fillText(s,x,y,limit);
  }
  function divider(x,y,width){rect(x,y,width,2,grid);}
  function projection(key,x,w){
    const p=projections[key],f=frames[key],worker=run.workers[f.id];
    if(!p?.width||!p.height)throw Error("Wait for the camera to settle, then export again.");
    const tone=hues[key];
    rect(x,196,w,900,"#102633");
    rect(x,196,w,5,tone);
    text(names[key],x+27,253,34,tone,640);
    text(number(f.seq),x+w-27,253,36,ink,650,true,true);
    text("PID "+worker.pid+"   /   "+run.name+".txt line "+f.line,x+27,295,23,muted,480,false,true);
    const height=622,y=324;
    const fill=g.createRadialGradient(x+w/2,y+height/2,10,x+w/2,y+height/2,Math.max(w,height)*.6);
    fill.addColorStop(0,"#25414f");fill.addColorStop(.72,"#102632");fill.addColorStop(1,"#0c1c26");
    rect(x,y,w,height,fill);
    const scale=Math.min((w-28)/p.width,(height-12)/p.height);
    const dw=p.width*scale,dh=p.height*scale;
    g.drawImage(p,x+(w-dw)/2,y+(height-dh)/2,dw,dh);
    const model=bodyFrame(data,{ms:f.seq*20,arm:"high",preset:"obstructed",mode:"time",flow:false});
    const label=camera==="valve"?(model.heart.aortic_open?"Open":"Closed")+"   "+model.heart.aortic_ml_s.toFixed(1)+" mL/s":
      camera==="film"||camera==="lungs"||camera==="chest"?"L / R   "+reading(f,2)+" / "+reading(f,3)+" mL":
      camera==="brain"||camera==="section"?"Cerebral bed   "+reading(f,1)+" mmHg":"Aorta   "+reading(f,0)+" mmHg";
    text(label,x+27,996,31,tone,640,false,false,w-48);
    text("Age at cursor   "+ms(ns-f.received,3),x+27,1052,25,muted,480,false,true,w-48);
  }
  const span=2800000000,from=Math.max(0,Math.min(run.end-span,ns-span*.56)),to=from+span;
  const x0=1434,x1=2473;
  const X=t=>x0+(x1-x0)*(t-from)/span;
  function trace(k,y){
    text(metrics[k]+"  /  "+(k<2?"mmHg":"mL"),x0,y,27,ink,570);
    text(reading(frames.E,k),x1-197,y,31,hues.E,630,true,true);
    text(reading(frames.P,k),x1,y,31,hues.P,630,true,true);
    const all=study.rows.map(row=>row[k]),lo=Math.min(...all),hi=Math.max(...all);
    const Y=f=>y+122-91*(f.samples[k]-lo)/Math.max(1,hi-lo);
    rect(x0,y+19,x1-x0,120,dark);
    for(let i=1;i<4;i++)rect(x0,y+19+i*30,x1-x0,1,grid);
    for(let t=Math.ceil(from/2e8)*2e8;t<to;t+=2e8)rect(X(t),y+19,1,120,grid);
    g.save();g.beginPath();g.rect(x0,y+19,x1-x0,120);g.clip();
    for(const key of streams){
      const w=run.workers[key];
      if(w.missed){
        const start=X(w.frames[run.last].received);
        rect(start,y+19,X(w.first.received)-start,120,"#c67f3728");
      }
    }
    for(const key of streams){
      let last=null;
      g.beginPath();g.strokeStyle=hues[key];g.lineWidth=key==="E"?4:2.6;
      g.setLineDash(key==="E"?[]:[11,8]);
      for(const f of run.workers[key].frames){
        if(!last||last.seq+1!==f.seq)g.moveTo(X(f.received),Y(f));
        else g.lineTo(X(f.received),Y(f));
        last=f;
      }
      g.stroke();
    }
    rect(X(ns)-1.5,y+19,3,120,ink);
    g.restore();
  }

  rect(0,0,2560,1600,"#06141d");
  text("ECG Replay Lab    /    "+stamp,56,66,27,muted,580);
  text("Stream failover    /    "+panels[camera],54,144,58,ink,650);
  text(run.name==="early"?"Exit just after poll":"Exit just before poll",2504,66,27,muted,520,true);
  text("Cursor   "+sec(ns,9),2504,140,37,ink,560,true,true);
  for(const [i,key] of shown.entries())projection(key,56+i*660,pair?642:1302);
  rect(1380,196,1124,900,"#102633");
  text("Last received values",x0,253,34,ink,630);
  text("QNX pulse",x1-197,253,24,hues.E,580,true);
  text("1 s poll",x1,253,24,hues.P,580,true);
  text("Receipt clock    "+sec(from)+" – "+sec(to),x0,298,23,muted);
  text("Model gap   "+Math.abs(delta)+" ms",x1,298,23,muted,540,true,true);
  for(let k=0;k<4;k++)trace(k,364+k*175);
  text("Amber shading marks a missing sequence. ΔV is volume above model equilibrium.",x0,1061,23,muted,450,false,false,x1-x0);

  text("Publisher handoff",56,1167,34,ink,620);
  text("Exit marker  "+sec(run.mark,6)+"     /     Disconnect pulse  +"+ms(E.notice,6),2504,1167,26,muted,500,true,true);
  divider(56,1190,2448);
  for(const [i,key] of streams.entries()){
    const y=1248+i*80,w=run.workers[key],tone=hues[key],cur=frames[key];
    text(names[key],56,y,30,tone,640);
    const step=1330/slots;
    for(let n=0;n<slots;n++){
      const color=w.bySeq.has(n)?n<=run.last?"#7793a1":tone:"#583820";
      rect(323+n*step,y-28,step-.8,33,color);
    }
    rect(323+step*cur.seq-2,y-36,5,50,ink);
    text(w.delivered+" / "+slots,1880,y,27,tone,560,true,true);
    text("First backup   +"+ms(w.resume,6),2504,y,26,ink,530,true,true);
  }
  divider(56,1366,2448);
  text("Capture SHA-256   "+study.identity,56,1426,24,ink,480,false,true);
  text("Synthetic signals   /   No clinical use",2504,1426,25,muted,540,true);
  text("Illustrative motion. Adapted from BodyParts3D © The Database Center for Life Science and HuBMAP Human Reference Atlas, K. Browne and H. Schlehlein.",56,1494,23,muted);
  text("CC BY 4.0   /   creativecommons.org/licenses/by/4.0/      •      github.com/jeerun/ECG-Replay-Lab      •      See web/ for sources and changes.",56,1540,23,muted);
  return canvas;
}
