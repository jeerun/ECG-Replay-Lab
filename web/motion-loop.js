// Plot one verified physiological model cycle. Only delivered positions on
// the selected failover path can move the replay clock. There is no browser
// integration step and no interpolation over a missing QNX message.
import {organNames} from "./motion-data.js";

const settings={
  H:["Ventricular pressure–volume","LV volume","mL","LV pressure","mmHg","#ff9d83"],
  B:["Cerebral pressure–flow","Bed pressure","mmHg","Inflow","mL/s","#f2c879"],
  L:["Left lung volume–flow","Volume change","mL","Airflow","mL/s","#9bc5f3"],
  R:["Right lung volume–flow","Volume change","mL","Airflow","mL/s","#72dfcc"]
};
export function buildLoop(data,batch,organ,run,id){
  const [name,xName,xUnit,yName,yUnit,color]=settings[organ];
  const n="HB".includes(organ)?42:250;
  const beat=data.pulse.heart.beats[7].samples;
  const rows=batch.poses.slice(0,n).map((pose,phase)=>{
    const item=pose[organ];
    const x=item.value/100;
    const y=organ==="H"?beat[phase*5].lv_mmhg:item.rate/100;
    return {x,y,phase};
  });
  const minX=Math.min(...rows.map(q=>q.x)),maxX=Math.max(...rows.map(q=>q.x));
  const minY=Math.min(...rows.map(q=>q.y)),maxY=Math.max(...rows.map(q=>q.y));
  for(const q of rows){
    q.u=(q.x-minX)/(maxX-minX);
    q.v=1-(q.y-minY)/(maxY-minY);
  }
  const delivered=run.workers[id].frames.map((f,index)=>{
    const {seq}=f,tx=batch.poses[seq][organ];
    return {...rows[seq%n],index,f,seq,tx};
  });
  return {name,xName,xUnit,yName,yUnit,color,organ,id,n,rows,delivered,minX,maxX,minY,maxY};
}

export function nearestSample(loop,seq,u,v,aspect=1){
  let best=Infinity,choice=null;
  for(const q of loop.delivered){
    const d=((q.u-u)*aspect)**2+(q.v-v)**2;
    if(d<best-1e-10||(Math.abs(d-best)<1e-10&&Math.abs(q.seq-seq)<Math.abs(choice.seq-seq))){
      choice=q;best=d;
    }
  }
  return choice;
}

export function loopTable(loop){
  return "frame,phase,organ,display,display_line,model_ms,x_"+loop.xUnit+",y_"+loop.yUnit.replace("/","_per_")+
    ",worker_pid,tx_line,trace_send_line,trace_reply_line\n"+
    loop.delivered.map(q=>[q.seq,q.phase,loop.organ,loop.id,q.f.line,q.seq*20,q.x,q.y,q.tx.w.pid,q.tx.line,
      q.tx.trace.start.line,q.tx.trace.reply.line].join(",")).join("\n")+"\n";
}

function field(canvas,full){
  const l=full?100:17,t=full?51:15;
  return {l,t,w:canvas.width-l-(full?36:17),h:canvas.height-t-(full?72:15)};
}

function draw(canvas,loop,seq,full){
  const ctx=canvas.getContext("2d"),{l,t,w,h}=field(canvas,full);
  const {rows,n,color,minX,maxX,minY,maxY}=loop;
  const x=q=>l+w*q.u,y=q=>t+h*q.v;
  const q=rows[seq%n],start=seq-q.phase;
  const delivered=new Set(loop.delivered.filter(e=>e.seq>=start&&e.seq<start+n).map(e=>e.phase));
  ctx.fillStyle="#071923";ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.lineWidth=1.2;ctx.font="18px monospace";ctx.fillStyle="#a3c5d6";
  for(let i=0;i<=4;i++){
    const a=l+i*w/4,b=t+i*h/4;
    ctx.strokeStyle="#213c49";
    ctx.beginPath();ctx.moveTo(a,t);ctx.lineTo(a,t+h);ctx.moveTo(l,b);ctx.lineTo(l+w,b);ctx.stroke();
    if(full){
      ctx.textAlign="center";ctx.fillText((minX+(maxX-minX)*i/4).toFixed(1),a,t+h+26);
      ctx.textAlign="right";ctx.fillText((maxY-(maxY-minY)*i/4).toFixed(1),l-12,b+6);
    }
  }
  if(minY<0&&maxY>0){
    const z=t+h*maxY/(maxY-minY);
    ctx.strokeStyle="#45616d";ctx.beginPath();ctx.moveTo(l,z);ctx.lineTo(l+w,z);ctx.stroke();
  }
  if(full){
    ctx.fillStyle=color;ctx.font="500 20px sans-serif";ctx.textAlign="left";
    ctx.fillText(loop.yName+" ("+loop.yUnit+")",l,26);
    ctx.textAlign="center";ctx.fillText(loop.xName+" ("+loop.xUnit+")",l+w/2,t+h+57);
  }
  ctx.lineCap="round";ctx.lineJoin="round";
  ctx.lineWidth=full?3.1:4.2;
  for(const p of rows){
    const next=rows[(p.phase+1)%n];
    ctx.strokeStyle=(delivered.has(p.phase)&&delivered.has(next.phase))?color:"#5e737e";
    ctx.beginPath();ctx.moveTo(x(p),y(p));ctx.lineTo(x(next),y(next));ctx.stroke();
  }
  if(full){
    ctx.fillStyle="#c4dadf";
    for(const p of rows){
      if(!delivered.has(p.phase))continue;
      ctx.beginPath();ctx.arc(x(p),y(p),n===42?3.2:1.7,0,Math.PI*2);ctx.fill();
    }
    ctx.strokeStyle=color+"88";ctx.setLineDash([5,6]);ctx.lineWidth=1.7;ctx.beginPath();
    ctx.moveTo(l,y(q));ctx.lineTo(x(q),y(q));ctx.lineTo(x(q),t+h);ctx.stroke();ctx.setLineDash([]);
  }
  ctx.beginPath();ctx.arc(x(q),y(q),full?8.5:8,0,Math.PI*2);
  ctx.lineWidth=3.5;ctx.strokeStyle="#101e27";ctx.fillStyle="#fff1cf";ctx.fill();ctx.stroke();
}

const $=id=>document.getElementById("mv-phase-"+id);
export function mountPhaseLoop({data,download,pause,jump}){
  const tile=document.createElement("button");tile.type="button";tile.id="mv-phase";
  tile.setAttribute("aria-haspopup","dialog");tile.title="Inspect a model cycle and jump to a delivered sample";
  tile.innerHTML='<span id="mv-phase-chip"></span><canvas id="mv-phase-preview" width="360" height="172"></canvas><b id="mv-phase-label"></b>';
  document.getElementById("mv-instrument").append(tile);
  document.getElementById("ct-shell").insertAdjacentHTML("beforeend",`
    <dialog id="mv-phase-panel" class="mv-modal" aria-labelledby="mv-phase-title">
      <div class="mv-modal-title"><div>
        <span id="mv-phase-caption"></span><h2 id="mv-phase-title">Model cycle</h2>
      </div><button type="button" id="mv-phase-close">Cancel</button></div>
      <div id="mv-phase-content">
        <p>Choose a point on the loop or move the slider. The nearest delivered frame opens its QNX messages.</p>
        <canvas id="mv-phase-plot" width="960" height="490" role="img"></canvas>
        <div class="mv-flex"><b id="mv-phase-data"></b><span id="mv-phase-seq"></span></div>
        <input type="range" min="0" step="1" aria-label="Delivered sample" id="mv-phase-range">
        <div class="mv-flex"><span id="mv-phase-proof"></span><span id="mv-phase-total"></span></div>
        <p id="mv-phase-notes"></p>
        <div class="mv-flex"><button type="button" id="mv-phase-csv">Export samples</button>
          <button type="button" id="mv-phase-jump" class="primary">Inspect selected frame</button></div>
      </div>
    </dialog>`);
  let loop,previous,selected,current;
  const panel=$("panel"),plot=$("plot"),slider=$("range");
  function select(q){
    selected=q;slider.value=q.index;
    slider.setAttribute("aria-valuetext","Frame "+q.seq);
    draw(plot,loop,q.seq,true);
    const value=q.x.toFixed(2)+" "+loop.xUnit+" · "+q.y.toFixed(2)+" "+loop.yUnit;
    $("data").textContent=value;
    $("seq").textContent="Frame #"+q.seq+" · "+(q.seq*.02).toFixed(2)+" s";
    $("proof").textContent="PID "+q.tx.w.pid+" · TX L"+q.tx.line+" · trace L"+q.tx.trace.start.line;
    $("total").textContent=(q.index+1)+" / "+loop.delivered.length+" received";
    $("jump").textContent="Inspect #"+q.seq;
    plot.setAttribute("aria-label",loop.name+" at "+value+". Use the slider to select a frame.");
  }
  $("close").onclick=()=>panel.close();
  $("jump").onclick=()=>{panel.close();jump(selected.f);};
  $("csv").onclick=()=>download(loopTable(loop),"Model-"+loop.organ+"-"+loop.id+".csv","text/csv");
  slider.oninput=()=>select(loop.delivered[Number(slider.value)]);
  function point(e){
    const rect=plot.getBoundingClientRect(),{l,t,w,h}=field(plot,true);
    const u=((e.clientX-rect.left)*plot.width/rect.width-l)/w;
    const v=((e.clientY-rect.top)*plot.height/rect.height-t)/h;
    select(nearestSample(loop,selected.seq,u,v,w/h));
  }
  plot.onpointerdown=e=>{if(e.button===0&&e.isPrimary){plot.setPointerCapture(e.pointerId);point(e);}};
  plot.onpointermove=e=>{if(plot.hasPointerCapture(e.pointerId))point(e);};
  tile.onclick=()=>{
    pause();
    $("title").textContent=loop.name;
    $("caption").textContent=organNames[loop.organ]+" · "+(loop.id==="E"?"QNX pulse":"1 s poll")+" · model cycle";
    $("notes").textContent="Color marks delivered phases in this cycle. Gray shows reference phases outside the capture or missing from this display. "+
      (loop.organ==="H"?"Pressure comes from the paired beat sample. Volume is the worker reply.":
        "Both axes use accepted QNX worker replies.")+" Synthetic model only.";
    slider.max=loop.delivered.length-1;
    select(loop.delivered.find(q=>q.seq===current));panel.showModal();
  };
  return c=>{
    tile.hidden=c.incident;
    if(tile.hidden)return;
    if(!previous||previous.organ!==c.organ||previous.id!==c.id||previous.batch!==c.batch||previous.run!==c.run){
      loop=buildLoop(data,c.batch,c.organ,c.run,c.id);previous=c;
      $("chip").textContent=({H:"PV loop",B:"Bed flow",L:"Flow loop",R:"Flow loop"})[c.organ]+" ↗";
      $("label").textContent=loop.n===42?"0.84 s cycle":"5 s cycle";
    }
    current=c.f.seq;draw($("preview"),loop,current,false);
  };
}
