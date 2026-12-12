import {samples} from "./organ-data.js";

const mint="#77e5c9",orange="#ffa476",muted="#a1bdcc";
const color={fixed:mint,regressed:orange,failing:"#e9c06a",passing:"#3a6a78"};

// A request strip, not a time axis. Preserve a lone new failure at 10k rows.
export function drawMap(canvas,report,index){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w || !h)return;
  const scale=Math.min(devicePixelRatio,3);
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
  const ctx=canvas.getContext("2d");
  ctx.scale(scale,scale);
  const dx=w/report.rows.length;
  for(const change of ["passing","fixed","failing","regressed"]){
    ctx.fillStyle=color[change];
    const gap=change==="passing"?10:change==="fixed"?6:3;
    report.rows.forEach((r,i)=>{
      if(r.change===change)ctx.fillRect(i*dx,gap,Math.max(change==="passing"?1:2,dx-(dx>6?1:0)),h-gap*2);
    });
  }
  const width=Math.min(w-2,Math.max(6,dx));
  ctx.strokeStyle="#f5fcff";ctx.lineWidth=1.6;
  ctx.strokeRect(Math.max(1,Math.min(w-width-1,(index+.5)*dx-width/2)),1,width,h-2);
}

// Draw only verified rows. In a lung source swap the primary right volumes
// coincide. Label and plot the corresponding *left* volumes to show the fork.
export function drawSamples(svg,item,detail,side,selectTarget){
  const {run,source,spec,key}=detail;
  const {expected,shown}=item;
  const swap=key==="lungs" && source && run!==source;
  const field=swap?"left_ml":spec.field,metric=swap?"Left volume":spec.metric;
  const rows=samples(run),old=source?samples(source):null;
  const target=expected.index,used=source?shown.index:target;
  const separate=source && (source!==run || used!==target);
  const width=svg.clientWidth,height=svg.clientHeight;
  const name=metric+" · "+spec.units;
  if(!width || !height)return name;
  svg.replaceChildren();
  svg.setAttribute("viewBox","0 0 "+width+" "+height);
  function add(tag,attrs,text){
    const e=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
    if(text!==undefined)e.textContent=text;
    svg.append(e);
  }
  const path=(d,stroke,extra={})=>add("path",{d,stroke,fill:"none",...extra});
  const text=(x,y,str,fill,anchor="middle")=>add("text",{x,y,fill,"text-anchor":anchor},str);
  const narrow=width<450;
  const pad=swap?20:Math.abs(target-used)>16?6:narrow?3:4;
  const start=Math.max(0,Math.min(used,target)-pad);
  const end=Math.min(rows.length-1,Math.max(used,target)+pad);
  const series=source && run!==source?[rows,old]:[rows];
  const values=series.flatMap(s=>s.slice(start,end+1).map(p=>p[field]));
  const lo=Math.min(...values),hi=Math.max(...values);
  const left=12,right=width-12,top=38,bottom=height-24;
  const x=i=>left+(right-left)*(i-start)/(end-start);
  const y=v=>hi===lo?(bottom+top)/2:bottom-(bottom-top-6)*(v-lo)/(hi-lo)-3;
  const dot=(cx,cy,fill,r)=>add("circle",{cx,cy,fill,r,stroke:"#081823","stroke-width":1.5});
  for(let n=0;n<=4;n++)path("M"+left+" "+(top+(bottom-top)*n/4)+"H"+right,"#1e3743");
  const ticks=narrow?2:4;
  for(let n=0;n<=ticks;n++){
    const i=start+Math.round((end-start)*n/ticks),pos=x(i);
    path("M"+pos+" "+top+"V"+bottom,"#203945");
    text(pos,height-5,rows[i].time_ms+" ms",muted,n===0?"start":n===ticks?"end":"middle");
  }
  for(const s of series){
    const points=s.slice(start,end+1).map((p,i)=>[x(start+i),y(p[field])]);
    const stroke=s===rows?mint:orange;
    const d="M"+points.map(([a,b])=>a.toFixed(2)+" "+b.toFixed(2)).join("L");
    path(d+"V"+bottom+"H"+left+"Z","none",{fill:stroke,opacity:.06});
    path(d,stroke,{"stroke-width":2,"stroke-linejoin":"round"});
    if(points.length<18)for(const [a,b] of points)dot(a,b,stroke,3.8);
  }
  const coords=(s,i)=>[x(i),y(s[i][field])];
  const pin=(s,i,label,stroke,anchor)=>{
    const [a,b]=coords(s,i);
    const tx=anchor===0?width/2:width*(anchor<0 ? .245 : .755);
    const elbow=anchor && target===used?a+anchor*8:a;
    path("M"+a+" "+bottom+"V"+b,stroke,{"stroke-dasharray":"4 3"});
    path("M"+a+" "+b+"L"+elbow+" "+(b-8)+"V35L"+tx+" 21",stroke,{"stroke-width":1.25});
    text(tx,15,label,stroke);
    dot(a,b,stroke,5.7);
  };
  const pinLabel=(s,i)=>swap?s[i][field].toFixed(1)+" mL":s[i].time_ms+" ms";
  const first=used<target || (used===target && separate && old[used][field]<=rows[target][field]);
  const targetLabel="Target "+pinLabel(rows,target);
  let aria=name+". "+targetLabel+".";
  if(separate){
    const sourceLabel=side+" "+pinLabel(old,used);
    const orient=first?-1:1;
    pin(rows,target,targetLabel,mint,-orient);
    pin(old,used,sourceLabel,orange,orient);
    // Same timestamp can also mean the lower marker crosses the upper one.
    dot(...coords(rows,target),mint,5.7);
    if(used===target && Math.abs(y(old[used][field])-y(rows[target][field]))<9){
      add("circle",{cx:x(used),cy:y(old[used][field]),fill:"none",r:7.5,stroke:orange,"stroke-width":2});
    }
    const [cx,cy]=selectTarget?coords(rows,target):coords(old,used);
    add("circle",{cx,cy,r:9,fill:"none",stroke:"#fff","stroke-width":1.3});
    aria+=" "+sourceLabel+". Selected "+(selectTarget?"target.":side+".");
  }else{
    pin(rows,target,item.passed?"Match "+pinLabel(rows,target):targetLabel,mint,0);
    if(!source)aria+=" Displayed source could not be verified.";
  }
  svg.setAttribute("aria-label",aria);
  return name;
}
