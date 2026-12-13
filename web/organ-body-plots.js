import {samples} from "./organ-data.js";

export const vitalColors={heart:"#ff977c",brain:"#f5c272",lungs:"#60e1ce"};
const ref="#94bffe";

export function channelsForBody(data,state){
  const heart=samples(data.pulse.heart),brain=samples(data.pulse[state.arm]);
  const lung=data.ventilation[state.preset].samples;
  const by=(rows,key)=>rows.map(s=>s[key]);
  return {
    heart:{values:by(heart,"ao_mmhg"),peer:by(heart,"lv_mmhg"),lo:0,hi:155,dt:4,
      color:vitalColors.heart,secondary:"#d8b3a8",name:"Aortic pressure",units:"mmHg"},
    brain:{values:by(brain,"bed_mmhg"),lo:76,hi:96,dt:4,color:vitalColors.brain,
      name:"Cerebral pressure",units:"mmHg"},
    lungs:{values:by(lung,"left_ml"),peer:by(lung,"right_ml"),lo:0,hi:380,dt:20,
      color:vitalColors.lungs,secondary:ref,name:"Left lung volume",units:"mL"}
  };
}

function line(ctx,x0,y0,x1,y1,color,width=1){
  ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);
  ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke();
}
function dot(ctx,x,y,color,r=3.4){
  ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);
  ctx.fillStyle=color;ctx.fill();ctx.lineWidth=1.45;ctx.strokeStyle="#071724";ctx.stroke();
}
export function trace(ctx,w,h,spec,at){
  const {values,peer,color,secondary,lo,hi}=spec,n=values.length-1;
  const x=i=>5+(w-10)*i/n,y=v=>h-5-(v-lo)/(hi-lo)*(h-10);
  ctx.save();
  const dx=w/10,dy=h/4;
  for(let i=1;i<10;i++)line(ctx,dx*i,0,dx*i,h,"#244152",.65);
  for(let i=1;i<4;i++)line(ctx,0,dy*i,w,dy*i,"#244152",.65);
  function series(v,ink,main){
    ctx.beginPath();
    v.forEach((value,i)=>ctx.lineTo(x(i),y(value)));
    ctx.lineCap="round";ctx.lineJoin="round";ctx.lineWidth=main?1.9:1.35;
    ctx.setLineDash(main?[]:[3,4]);ctx.strokeStyle=ink;ctx.stroke();ctx.setLineDash([]);
    if(main){
      ctx.lineTo(w-5,h);ctx.lineTo(5,h);ctx.closePath();
      const g=ctx.createLinearGradient(0,0,0,h);
      g.addColorStop(0,ink+"38");g.addColorStop(1,ink+"00");
      ctx.fillStyle=g;ctx.fill();
    }
  }
  if(peer)series(peer,secondary,false);
  series(values,color,true);
  const cursor=x(at);
  line(ctx,cursor,0,cursor,h,"#e2f4ff95");
  if(peer)dot(ctx,cursor,y(peer[at]),secondary,2.9);
  dot(ctx,cursor,y(values[at]),color);
  ctx.restore();
}

function canvasContext(canvas){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return null;
  const d=Math.min(2,Math.max(devicePixelRatio,1.5));
  const cw=Math.round(w*d),ch=Math.round(h*d);
  if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch;}
  const ctx=canvas.getContext("2d");
  ctx.setTransform(cw/w,0,0,ch/h,0,0);ctx.clearRect(0,0,w,h);
  return {ctx,w,h};
}

export function bodyPlots(data,seek){
  let key="",specs,current;
  const all={};
  for(const id of ["heart","brain","lungs"]){
    const canvas=document.getElementById("bd-"+id+"-plot"),lung=id==="lungs";
    const count=lung?250:210,dt=lung?20:4;
    canvas.setAttribute("aria-valuemin","0");canvas.setAttribute("aria-valuemax",(count-1)*dt);
    const scrub=e=>{
      const rect=canvas.getBoundingClientRect();
      const index=Math.round((e.clientX-rect.left-5)/(rect.width-10)*count);
      seek(id,Math.max(0,Math.min(count-1,index))*dt);
    };
    canvas.onpointerdown=e=>{if(e.button!==0)return;canvas.setPointerCapture(e.pointerId);scrub(e);};
    canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId))scrub(e);};
    canvas.onkeydown=e=>{
      const n=+(canvas.getAttribute("aria-valuenow")||0);
      const to={Home:0,End:(count-1)*dt,ArrowRight:n+dt,ArrowLeft:n-dt,ArrowDown:n-dt,ArrowUp:n+dt};
      if(!Object.hasOwn(to,e.key))return;
      e.preventDefault();seek(id,Math.max(0,Math.min(to[e.key],(count-1)*dt)));
    };
    all[id]=canvas;
  }
  const shift=document.getElementById("bd-shift");
  function draw(){
    if(!current)return;
    for(const [id,canvas] of Object.entries(all)){
      const row=id==="lungs"?current.lung:current[id],spec=specs[id],box=canvasContext(canvas);
      canvas.setAttribute("aria-valuenow",row.time_ms);
      canvas.setAttribute("aria-valuetext",row.time_ms+" ms, "+spec.values[row.time_ms/spec.dt].toFixed(2)+" "+spec.units);
      if(box)trace(box.ctx,box.w,box.h,spec,row.time_ms/spec.dt);
    }
    const box=canvasContext(shift);
    if(!box)return;
    const {ctx,w,h}=box,pad=7,at=ms=>pad+ms/5000*(w-2*pad);
    const x=at(current.lung.time_ms),ref=at(current.expected.time_ms),first=h*.26,last=h*.74;
    const same=x===ref,ink=same?"#65deca":"#ffac71";
    for(let i=0;i<51;i++){
      const col=i%10?"#25404d":"#476274",a=at(i*100);
      line(ctx,a,first-(i%10?4:9),a,first+4,col);
      line(ctx,a,last-4,a,last+(i%10?4:9),col);
    }
    line(ctx,pad,first,w-pad,first,"#45636e");
    line(ctx,pad,last,w-pad,last,"#45636e");
    line(ctx,pad,first,x,first,ink,2.1);
    line(ctx,pad,last,ref,last,"#78d8ee",2.1);
    ctx.setLineDash([3,3]);line(ctx,x,first,ref,last,"#c5dbec",1.4);ctx.setLineDash([]);
    dot(ctx,x,first,ink,4.6);dot(ctx,ref,last,"#78d8ee",4.6);
  }
  const ro=new ResizeObserver(draw);
  for(const canvas of [...Object.values(all),shift])ro.observe(canvas);
  return {
    update(frame,state){
      const next=state.arm+state.preset;
      if(key!==next){specs=channelsForBody(data,state);key=next;}
      current=frame;draw();
    },
    dispose(){ro.disconnect();}
  };
}
