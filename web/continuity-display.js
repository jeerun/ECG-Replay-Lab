import {frameAt,period} from "./continuity-data.js";

const metrics=[
  ["Aortic pressure","mmHg","heart","#ff997e"],
  ["Cerebral bed","mmHg","brain","#f2c36e"],
  ["Lung ΔV","mL","lungs","#61ded0"]
];
export const $=id=>document.getElementById("ct-"+id);
export function put(id,text){
  const el=$(id);if(el.textContent!==text)el.textContent=text;
}
export const icon=id=>'<svg aria-hidden="true"><use href="#'+id+'"/></svg>';
export const number=n=>"#"+String(n).padStart(3,"0");
export const ms=(ns,d=2)=>(ns/1e6).toFixed(d)+" ms";
export const shortTime=ns=>ns<1e6?(ns/1e3).toFixed(1)+" µs":ms(ns,2);
export const sec=(ns,d=3)=>(ns/1e9).toFixed(d)+" s";
const path=id=>id==="E"?"QNX pulse":"1 s poll";
export const cameras={both:"Overview",chest:"Chest",heart:"Heart",valve:"Valve",lungs:"Lungs",brain:"Brain",section:"Section",film:"X-ray"};
export const template=`
<div id="ct-shell">
  <div class="ct-bar">
    <div class="ct-title">
      <h1>Stream failover</h1>
      <p><i></i><span id="ct-origin">Recorded on QNX 8.0</span> <span>·</span> 50 Hz <span>·</span> Synthetic signals</p>
    </div>
    <div id="ct-after" role="group" aria-label="Inspect this handoff" hidden>
      <span id="ct-summary" role="status"></span>
      <button id="ct-show-film" type="button" title="Compare synthetic projections at the largest right lung volume gap">Compare pixels</button>
      <button id="ct-show-kernel" type="button">Kernel trace</button>
    </div>
    <div class="ct-actions">
      <label class="ct-timing">Recording
        <select id="ct-recording"><option value="A">A · 1 vCPU</option><option value="B">B · 2 vCPU</option><option value="K">K · Trace</option><option value="T">T · +10 ms</option><option value="K2" hidden>K2 · Trace</option><option value="T2" hidden>T2 · +10 ms</option><option value="local" hidden>Imported</option></select>
      </label>
      <button type="button" id="ct-organs" aria-pressed="false" title="Select an organ to inspect its QNX messages">Organ inspector</button>
      <button type="button" id="ct-demo" class="primary">${icon("play")}<span>Replay incident</span></button>
      <button type="button" id="ct-inspect" aria-label="QNX evidence">${icon("inspect")}<span>QNX evidence</span></button>
      <button type="button" id="ct-copy" aria-label="Copy replay link" title="Copy replay link">${icon("link")}</button>
    </div>
  </div>
  <div id="ct-notice" role="status" hidden></div>
  <div id="ct-guide" hidden></div>
  <div class="ct-layout">
    <section id="ct-viewer" class="ct-panel" aria-label="Anatomical reference">
      <div class="ct-tabs" aria-label="Anatomy views" role="group">
        ${Object.entries(cameras).map(([id,name])=>'<button type="button" data-ct-camera="'+id+'">'+name+'</button>').join("")}
        <button id="ct-enlarge" aria-label="Expand anatomy" title="Expand anatomy">${icon("expand")}</button>
      </div>
      <div id="ct-stage">
        <div id="ct-scene"></div>
        <div id="ct-peer" hidden></div>
        <div id="ct-film" hidden>
          <div id="ct-film-title">
            <span>Synthetic<span class="ct-film-long"> projection</span></span>
            <b id="ct-film-state">512 × 512</b>
            <button id="ct-film-zoom" type="button" title="Zoom around the selected pixel. Drag the image to pan.">1×</button>
            <button id="ct-film-return" type="button" hidden>← Scan</button>
            <button id="ct-film-rejoin" type="button" hidden>First match →</button>
          </div>
          <div id="ct-film-grid">
            ${["E","P","D"].map(k=>`<div class="ct-film-cell" hidden>
              <div class="ct-film-fit">
                <canvas id="ct-film-${k}" width="512" height="512" tabindex="0" role="img"
                  aria-label="${k==="D"?"Pulse minus poll":k==="P"?"Polling":"Pulse"} synthetic projection. Click to probe, use arrow keys to move, press Escape to clear."></canvas>
                <span class="ct-film-r">R</span><span class="ct-film-l">L</span><i hidden></i>
              </div>
            </div>`).join("")}
          </div>
          <output id="ct-film-readout"></output>
        </div>
        <div id="ct-paired" hidden>
          <div class="ct-peer-names" role="group" aria-label="Follow a display">
            <button type="button" data-ct-path="E">QNX pulse <b id="ct-idE"></b></button>
            <button type="button" data-ct-path="P">1 s poll <b id="ct-idP"></b></button>
          </div>
          <div class="ct-peer-data">
            <div><span id="ct-typeE"></span><b id="ct-readE"></b></div>
            <div><span id="ct-typeP"></span><b id="ct-readP"></b></div>
          </div>
          <button type="button" id="ct-delta" aria-haspopup="dialog" title="Measure the largest difference for each signal"></button>
        </div>
        <div id="ct-marker"><b id="ct-seq"></b><span id="ct-sample"></span></div>
        <div id="ct-loading" role="status">Loading 3D anatomy…</div>
        <div id="ct-held" hidden><b>Frame held</b><span id="ct-age"></span></div>
        <div class="ct-overlay"><span id="ct-function"></span><span id="ct-breath"></span></div>
      </div>
      <div id="ct-layers">
        <label id="ct-peel-label" for="ct-peel">Chest window</label>
        <input id="ct-peel" type="range" min="0" max="100" step="1" value="52">
        <output id="ct-open" for="ct-peel">52%</output>
        <button type="button" id="ct-loop" title="Repeat just the handoff at one quarter speed">Loop handoff · ¼×</button>
        <button type="button" id="ct-valve-test" title="Compare the displayed valve states during failover" aria-haspopup="dialog" hidden>Valve check ↗</button>
        <div id="ct-trees" role="group" aria-label="Pulmonary reference layers" hidden>
          <button type="button" data-ct-tree="lobes">Lobes</button>
          <button type="button" data-ct-tree="airways">Airways</button>
          <button type="button" data-ct-tree="arteries">Arteries</button>
          <button type="button" data-ct-tree="veins">Veins</button>
        </div>
        <div id="ct-film-tools" hidden role="group" aria-label="Projection controls">
          <button type="button" id="ct-bones" title="Include the two skeletal groups">Bones</button>
          <select id="ct-window" aria-label="Film contrast" title="Film contrast">
            <option value="standard">Standard</option><option value="lung">Lung</option><option value="soft">Soft</option>
          </select>
          <button type="button" id="ct-subtract" title="Subtract polling brightness from pulse brightness">Subtract</button>
          <button type="button" id="ct-render" aria-haspopup="dialog" title="Inspect the QNX projection runs and pixel profile">QNX proof</button>
        </div>
        <button type="button" id="ct-reveal">Airways</button>
        <button type="button" id="ct-reset" title="Reset camera" aria-label="Reset camera">${icon("reset")}</button>
      </div>
    </section>
    <div class="ct-console">
      <section id="ct-waves" class="ct-panel" aria-label="Signals delivered to the display">
        <div class="ct-toolbar">
          <div class="ct-selection" role="group" aria-label="Display stream">
            <button type="button" data-ct-path="E"><i></i>QNX pulse</button>
            <button type="button" data-ct-path="P"><i></i>1 s poll</button>
          </div>
          <div class="ct-receipt"><span id="ct-publisher"></span><b id="ct-health"></b></div>
          <button type="button" id="ct-ipc" aria-controls="ct-sequence" title="Step through QNX messages and the C code" aria-label="QNX IPC sequence"><span>IPC</span></button>
          <button type="button" id="ct-kbutton" aria-controls="ct-kernel" title="Open the QNX kernel trace in recording K">Kernel</button>
          <button id="ct-clock" aria-controls="ct-delays"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 19h18M6 15V9m6 6V4m6 11v-4"/></svg><span>Timing</span></button>
        </div>
        <div id="ct-kernel" role="group" aria-label="QNX kernel events" hidden></div>
        <div id="ct-wave-pane" class="ct-channels">
          <div class="ct-readouts">
            ${metrics.map(([label,unit,camera,color],i)=>'<button style="--signal:'+color+'" type="button" data-ct-focus="'+camera+'" title="Show '+cameras[camera].toLowerCase()+'"><span>'+label+'</span><strong id="ct-value'+i+'"></strong><small>'+unit+'</small>'+
              (i===2?'<em id="ct-right"></em>':'')+'</button>').join("")}
          </div>
          <div id="ct-graph">
            <canvas id="ct-signals" role="img" aria-label="Aortic pressure, cerebral pressure and bilateral lung volumes over receive time. Drag to seek."></canvas>
            <div id="ct-tooltip" hidden></div>
          </div>
        </div>
        <div id="ct-debug" role="group" aria-label="Recorded C timestamps" hidden>
          <div class="ct-source-top"><a id="ct-debug-file" target="_blank" rel="noopener noreferrer"></a>
            <span id="ct-debug-time"></span><button id="ct-raw" type="button">Raw</button></div>
          <div class="ct-stop-title"><strong id="ct-stop-name"></strong><small id="ct-obs-index"></small></div>
          <pre id="ct-statement" tabindex="0" aria-label="Recorded statement"></pre>
          <div id="ct-variables"></div>
          <div class="ct-source-nav">
            <button id="ct-back-step" aria-label="Previous observation" title="Previous timestamp" type="button">←</button>
            <button id="ct-next-step" aria-label="Next observation" title="Next timestamp" type="button">→</button>
            <label for="ct-break-on">Stop at</label>
            <select id="ct-break-on" aria-label="Stop at a recorded event"></select>
            <button id="ct-next-hit" title="Jump to the next match, wrapping to the start" type="button">Next hit</button>
          </div>
        </div>
        <div id="ct-sequence" role="group" aria-label="QNX messages in event order" hidden></div>
        <div id="ct-delays" hidden>
          <div class="ct-timing-head">
            <h2>Frame delay <small id="ct-count"></small></h2>
            <div><button type="button" id="ct-peak">Worst frame</button><button id="ct-late" type="button">Next late</button></div>
          </div>
          <div class="ct-latency">
            <canvas id="ct-latencies" role="img" aria-label="Scheduled time to QNX receipt by frame. Select a bar to inspect it."></canvas>
            <span id="ct-hover" hidden></span>
          </div>
          <div class="ct-times">
            <div><span>Before send</span><b id="ct-dispatch"></b></div>
            <div><span>Send to receipt</span><b id="ct-transit"></b></div>
            <div><span>Total delay</span><b id="ct-delay"></b></div>
            <button type="button" id="ct-message">View frame</button>
          </div>
        </div>
      </section>
      <section id="ct-compare" class="ct-panel" aria-label="Same publisher, two recovery paths">
        <div class="ct-heading"><h2>QNX handoff</h2>
          <select id="ct-case" aria-label="Publisher exit timing" title="Place the exit just after or just before a one-second check">
            <option value="early">After poll</option><option value="late">Before poll</option>
          </select>
          <button type="button" id="ct-step" aria-controls="ct-debug" title="Step through recorded C timestamps">Step C</button>
          <button type="button" id="ct-trace">Events <span aria-hidden="true">→</span></button>
        </div>
        <div class="ct-explain">
          <b id="ct-event"></b> <span id="ct-caption"></span>
        </div>
        <div class="ct-paths">
          ${["E","P"].map(id=>'<button type="button" class="ct-lane" data-ct-path="'+id+'">'+
            '<span class="ct-track-name">'+path(id)+'<small id="ct-detect'+id+'"></small></span>'+
            '<span class="ct-stream"><canvas id="ct-lane'+id+'" aria-hidden="true"></canvas></span>'+
            '<span class="ct-track-total"><b id="ct-lost'+id+'"></b><small id="ct-total'+id+'"></small></span></button>').join("")}
        </div>
        <div class="ct-micro">
          <button type="button" data-ct-stop="exit"><span>Primary exit</span><b id="ct-texit"></b></button>
          <button type="button" data-ct-stop="pulse"><span>Pulse received</span><b id="ct-tpulse"></b></button>
          <button type="button" data-ct-stop="backup"><span>First backup frame</span><b id="ct-tbackup"></b></button>
          <button type="button" data-ct-stop="poll"><span>Poll recovers</span><b id="ct-tpoll"></b></button>
        </div>
      </section>
    </div>
  </div>
  <div class="ct-transport ct-panel" role="group" aria-label="Replay controls">
    <div class="ct-run">
      <button id="ct-prev" type="button" aria-label="Previous received frame" title="Previous received frame (Left)">${icon("step")}</button>
      <button id="ct-play" type="button" class="primary" aria-label="Play" title="Play (Space)">${icon("play")}</button>
      <button id="ct-next" type="button" aria-label="Next received frame" title="Next received frame (Right)">${icon("step")}</button>
      <select id="ct-speed" aria-label="Playback speed">${[.1,.25,.5,1,2].map(v=>'<option value="'+v+'">'+v+'×</option>').join("")}</select>
    </div>
    <div class="ct-scrub">
      <canvas id="ct-overall" aria-hidden="true"></canvas>
      <input id="ct-position" type="range" aria-label="QNX replay time" step="1" min="0" max="8400000000">
    </div>
    <div class="ct-elapsed"><strong id="ct-time"></strong><span id="ct-relative"></span></div>
    <button id="ct-gap" type="button">Compare gap</button>
  </div>
</div>
<dialog id="ct-drawer" aria-labelledby="ct-drawer-heading"></dialog>`;

function context(id){
  const canvas=$(id),dpr=Math.min(window.devicePixelRatio||1,2);
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return null;
  if(canvas.width!==Math.round(w*dpr))canvas.width=Math.round(w*dpr);
  if(canvas.height!==Math.round(h*dpr))canvas.height=Math.round(h*dpr);
  const c=canvas.getContext("2d");
  c.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);c.clearRect(0,0,w,h);
  return {c,w,h};
}

function rule(c,a,b,x,y,color,width=1){
  c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(a,b);c.lineTo(x,y);c.stroke();
}
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const tick=(x,w)=>Math.round(x*w)+.5;
const divider="#274350";
const textStyle='11px Consolas, "SFMono-Regular", monospace';

function waveGraph(run,id,ns,ranges,hold){
  const model=context("signals");if(!model)return null;
  const {c,w,h}=model;
  const stream=run.workers[id];
  const span=Math.min(run.end,w>=615?5e9:w>=360?4e9:3e9);
  const start=hold?.start??clamp(ns-span*.711,0,run.end-span),end=start+span;
  const X=at=>w*(at-start)/span,Y=(h-21)/3;
  c.save();c.beginPath();c.rect(0,0,w,3*Y);c.clip();
  c.fillStyle="#071520";c.fillRect(0,0,w,h);
  for(let k=0;k<3;k++){
    const y=Y*k;
    for(let t=1;t<5;t++)rule(c,0,tick(k+t/5,Y),w,tick(k+t/5,Y),"#122733");
    if(k)rule(c,0,y,w,y,divider);
  }
  for(let t=Math.ceil(start/1e8);t*1e8<=end;t++){
    const x=Math.round(X(t*1e8))+.5;
    if(w<400&&t%2)continue;
    rule(c,x,0,x,3*Y,t%10?"#112630":"#26414b");
  }
  const split=X(run.mark),join=X(run.workers.P.first.received);
  if(stream.missed){
    const left=X(run.shared.received+period),right=X(stream.first.received);
    c.fillStyle="#b4703026";c.fillRect(left,0,right-left,Y*3);
    c.strokeStyle="#eeac6420";c.lineWidth=1;c.beginPath();
    for(let x=left;x<right+Y*3;x+=9){
      c.moveTo(Math.min(x,right),Math.max(0,x-right));
      c.lineTo(Math.max(left,x-Y*3),Math.min(Y*3,x-left));
    }
    c.stroke();
  }
  c.lineJoin=c.lineCap="round";
  const exact=frameAt(run,id,ns);
  for(const [n,color] of [...metrics.map((row,k)=>[k,row[3]]),[3,"#93baff"]]){
    const r=Math.min(n,2),[min,max]=ranges[r];
    const y=value=>r*Y+Y*.12+(Y*.76)*(1-(value-min)/(max-min));
    function trace(frames,opacity,from=-Infinity,until=Infinity){
      c.globalAlpha=opacity;c.lineWidth=w<390?1.4:1.8;c.strokeStyle=color;c.beginPath();
      let previous=-3;
      for(const f of frames){
        if(f.received<start-1e8||f.received<from)continue;
        if(f.received>end+1e8||f.received>until)break;
        const xx=X(f.received),yy=y(f.samples[n]);
        if(previous!==f.seq-1)c.moveTo(xx,yy);else c.lineTo(xx,yy);
        previous=f.seq;
      }
      c.stroke();c.globalAlpha=1;
    }
    trace(stream.frames,.42);
    c.save();c.beginPath();c.rect(0,0,X(ns),3*Y);c.clip();
    trace(stream.frames,1);c.restore();
    if(exact&&(!stream.missed||ns<run.shared.received+period||ns>=stream.first.received)){
      const cy=y(exact.samples[n]),cx=clamp(X(exact.received),2,w-2);
      c.beginPath();c.arc(cx,cy,3.3,0,Math.PI*2);c.fillStyle=color;c.fill();c.lineWidth=1.3;c.strokeStyle="#07151d";c.stroke();
    }
  }
  c.setLineDash([4,4]);
  if(split>=0&&split<w)rule(c,split,0,split,Y*3,"#f8b669bd");
  if(join>=0&&join<w&&run.workers.P.missed)rule(c,join,0,join,Y*3,"#f8b66968");
  c.setLineDash([]);
  rule(c,clamp(X(ns),.5,w-.5),0,clamp(X(ns),.5,w-.5),Y*3,"#cce5ea99");
  c.restore();
  c.font=textStyle;c.textAlign="center";c.fillStyle="#95afbc";c.textBaseline="middle";
  for(let i=Math.ceil(start/1e9);i*1e9<=end;i++){
    const x=X(i*1e9);
    if(x>15&&x<w-15)c.fillText(i+" s",x,h-9);
  }
  if(split>-12&&split<w+12){
    const label=stream.missed&&join-split>86?"NO FRAMES":"EXIT";
    const width=c.measureText(label).width+11;
    const x=clamp(label==="EXIT"?split:(split+join)/2,width/2,w-width/2);
    c.fillStyle="#473629";c.fillRect(x-width/2,1,width,16);
    c.fillStyle="#ffcc8e";c.fillText(label,x,9);
  }
  return {start,end};
}

function laneGraph(run,id,ns){
  const model=context("lane"+id);if(!model)return;
  const {c,w,h}=model,worker=run.workers[id];
  const start=run.mark-5e8,span=2e9,x=t=>(t-start)*w/span;
  const y=Math.floor(h/2);
  const left=x(run.mark),right=x(worker.first.received);
  c.fillStyle="#071723";c.fillRect(0,y-9,w,18);
  if(worker.missed){
    c.fillStyle="#4b3525";c.fillRect(left,y-9,right-left,18);

  }
  for(const f of worker.frames){
    const xx=x(f.received);
    if(xx<0||xx>=w)continue;
    const pre=f.id==="M";
    c.fillStyle=pre?"#7592a1":id==="E"?"#66dec4":"#efb271";
    c.fillRect(xx,y-7,clamp(w/100*.65,1.05,5.5),14);
  }
  rule(c,left,1,left,h-1,"#ffb572",1.4);
  if(ns>start&&ns<start+span)rule(c,x(ns),0,x(ns),h,"#f2fbfd",1.8);
  if(worker.missed&&right-left>70){
    const label=ms(worker.interval,1);
    c.font=textStyle;c.textAlign="center";
    const center=(left+right)*.5,width=c.measureText(label).width+7;
    c.fillStyle="#4b3525";c.fillRect(center-width/2,y-7,width,14);
    c.fillStyle="#ffcc90";c.fillText(label,center,y+4);
  }
}

function master(run,ns){
  const model=context("overall");if(!model)return;
  const {c,w,h}=model,x=t=>7+(w-14)*t/run.end,y=Math.floor(h*.5);
  c.fillStyle="#28404b";c.fillRect(7,y-2,w-14,4);
  c.fillStyle="#79d8c0";c.fillRect(7,y-2,x(ns)-7,4);
  const motion=$("shell").dataset.motion==="on";
  if(!motion){c.fillStyle="#dc9958";c.fillRect(x(run.mark),y-2,x(run.workers.P.first.received)-x(run.mark),4);}
  c.font=textStyle;c.textAlign="center";c.textBaseline="top";
  for(let i=0;i<=8;i++){
    if(w<390&&i%2)continue;
    const k=x(i*1e9);
    rule(c,k,y+4,k,y+7,"#698793");
    c.fillStyle="#9fbbc7";c.fillText(i+(i===0?" s":""),i?k:12,y+8);
  }
  const start=x(motion?run.workers.E.bySeq.get(300)?.received??6e9:run.mark);
  rule(c,start,y-9,start,y+5,"#fcc18a",1.4);
  c.fillStyle="#ffc987";c.fillText(motion?"Fault #300":"Exit",start,0);
}

export function graphDisplay(study,seek){
  const ranges=[0,1,2].map(n=>{
    const values=study.rows.flatMap(row=>n===2?row.slice(2):row[n]);
    return [Math.min(...values),Math.max(...values)];
  });
  let run,id,ns,view,drag=false;
  const canvas=$("signals"),tip=$("tooltip");
  function draw(){
    if(!run)return;
    if($("shell").dataset.motion!=="on"){
      view=waveGraph(run,id,ns,ranges,drag?hold:null);
      for(const k of ["E","P"])laneGraph(run,k,ns);
    }
    master(run,ns);
  }
  const observer=new ResizeObserver(draw);
  for(const item of ["signals","laneE","laneP","overall"])observer.observe($(item));
  let hold;
  function locate(e){
    if(!view)return;
    const box=canvas.getBoundingClientRect(),x=clamp(e.clientX-box.left,0,box.width);
    const range=drag?hold:view;
    const stamp=Math.round(range.start+x/box.width*(range.end-range.start));
    const value=frameAt(run,id,stamp);
    if(drag){seek(stamp);return;}
    if(e.pointerType==="touch"||!value){tip.hidden=true;return;}
    tip.hidden=false;
    tip.textContent=sec(stamp)+" · "+number(value.seq)+" · "+(stamp-value.received>=period*2?
      "held "+ms(stamp-value.received,0):(value.samples[0]/100).toFixed(2)+" mmHg");
    tip.style.left=clamp(x-tip.offsetWidth/2,0,Math.max(0,box.width-tip.offsetWidth))+"px";
    tip.style.top=clamp(e.clientY-box.top-37,3,box.height-29)+"px";
  }
  canvas.onpointerdown=e=>{
    if(!view||e.button!==0||!e.isPrimary)return;
    canvas.setPointerCapture(e.pointerId);tip.hidden=true;hold=view;drag=true;locate(e);
  };
  canvas.onpointermove=locate;
  canvas.onpointerleave=()=>{tip.hidden=true;};
  canvas.onlostpointercapture=()=>{drag=false;tip.hidden=true;};
  return (next,choice,at)=>{
    if(next!==run||choice!==id)tip.hidden=true;
    run=next;id=choice;ns=at;draw();
  };
}

// Stacked scheduled-to-send and send-to-receive intervals. Grey slots are
// absent messages, never zero-latency arrivals. Use the same scale for all
// recordings so a nearly empty plot still exposes the full 20 ms target.
export function delayDisplay(select){
  const host=$("latencies"),tip=$("hover");
  let worker,frame,area;
  function draw(){
    if(!worker||!frame)return;
    const model=context("latencies");if(!model)return;
    const {c,w,h}=model;
    const x0=w>390?55:39,width=w-x0-5,top=10,base=h-20;
    const max=Math.max(60,Math.ceil(worker.peak.delay/1e7)*10);
    const y=value=>base-(base-top)*value/max;
    const dx=width/420,x=seq=>x0+(seq+.5)*dx;
    area={x0,width};
    c.font=textStyle;c.textBaseline="middle";c.textAlign="right";
    for(const t of [0,20,max===60?40:max/2,max]){
      const yy=Math.round(y(t))+.5;
      c.fillStyle=t===20?"#f3c08a":"#95afbc";c.fillText(t+" ms",x0-6,yy);
      rule(c,x0,yy,w-4,yy,t===20?"#a87547":"#223846");
    }
    c.textAlign="center";c.fillStyle="#94afbd";
    for(const i of [0,100,200,300,400]){
      const xx=x(i);c.fillText("#"+i,Math.min(w-17,xx),h-7);
      rule(c,xx,top,xx,base,"#1a303b");
    }
    const missingStart=worker.first.seq-worker.missed;
    if(worker.missed){
      c.fillStyle="#334553";
      c.fillRect(x(missingStart)-dx/2,top,dx*worker.missed,base-top);
      if(dx*worker.missed>41){
        c.fillStyle="#d5dfe4";c.fillText("Gap",x(missingStart+worker.missed*.5),top+10);
      }
    }
    for(const f of worker.frames){
      const xx=x(f.seq),pub=y(f.dispatch/1e6),arr=y(f.delay/1e6),late=f.delay>period;
      const bw=Math.max(dx*.81,1);
      c.fillStyle=late?"#ff9f81":"#80b9ed";
      c.fillRect(xx-bw/2,pub,bw,Math.max(.8,base-pub));
      if(pub-arr>=.45){c.fillStyle="#75dec7";c.fillRect(xx-bw/2,arr,bw,pub-arr);}
      if(late){c.fillStyle="#ffc185";c.fillRect(xx-1.3,arr-1.6,2.6,2.6);}
    }
    const xx=x(frame.seq),yy=y(frame.delay/1e6);
    rule(c,xx,1,xx,base+2,"#f1f7f7",1.2);
    c.beginPath();c.arc(xx,yy,3.5,0,Math.PI*2);c.fillStyle="#f7fcfc";c.fill();
    c.lineWidth=1.6;c.strokeStyle="#112838";c.stroke();
    const label=number(frame.seq),center=clamp(xx,x0+17,w-23);
    c.fillStyle="#1c404f";c.fillRect(center-17,0,34,14);
    c.fillStyle="#dff7fa";c.fillText(label,center,7);
  }
  function cursor(e){
    if(!area)return;
    const bounds=host.getBoundingClientRect();
    const x=e.clientX-bounds.left;
    const seq=clamp(Math.floor((x-area.x0)*420/area.width),0,419);
    const target=worker.bySeq.get(seq);
    if(e.type==="pointerdown"){
      tip.hidden=true;select(seq);return;
    }
    if(e.pointerType==="touch")return;
    tip.hidden=false;
    tip.textContent=number(seq)+" · "+(target?ms(target.delay,3):"No frame");
    tip.style.left=clamp(x-tip.offsetWidth/2,0,bounds.width-tip.offsetWidth)+"px";
  }
  host.onpointermove=host.onpointerdown=cursor;
  host.onpointerleave=()=>{tip.hidden=true;};
  new ResizeObserver(draw).observe(host);
  return (w,f)=>{
    worker=w;frame=f;
    put("count",w.late.length+" over 20 ms");
    put("peak","Worst "+number(w.peak.seq));
    $("peak").title="Jump to the longest wait · "+ms(w.peak.delay,6);
    $("late").disabled=!w.late.length;
    $("delays").dataset.late=String(f.delay>period);
    put("dispatch",shortTime(f.dispatch));put("transit",shortTime(f.transit));
    put("delay",ms(f.delay,3));put("message","Frame "+number(f.seq)+" ↗");
    draw();
  };
}
