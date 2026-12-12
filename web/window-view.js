import {drawTransit} from "./transit-scene.js";

const ink="#d9e7e7", faded="#a9bdc2", mint="#ace3d2", sand="#efbf8c", grid="#30454c";
const abs=value=>Math.abs(value).toFixed(8).replace(/0+$/,"").replace(/\.$/,"") || "0";
const secs=index=>(index*.02).toFixed(2)+" s";
const scenario=preset=>preset==="symmetric"?"Symmetric":"Left resistance ×4";
const clamp=(value,low,high)=>Math.max(low,Math.min(high,value));

function surface(canvas) {
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h) return null;
  const ratio=Math.min(2,devicePixelRatio||1);
  if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)) {
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  }
  const g=canvas.getContext("2d");g.setTransform(ratio,0,0,ratio,0,0);g.clearRect(0,0,w,h);
  g.font='11px Consolas,"Lucida Console",monospace';g.textBaseline="middle";g.lineCap="butt";
  return {g,w,h,x0:49,x1:w-22};
}
function line(g,x,y,xx,yy,color,width=1) {
  g.beginPath();g.moveTo(x,y);g.lineTo(xx,yy);g.lineWidth=width;g.strokeStyle=color;g.stroke();
}
function label(g,value,x,y,align="left",color=faded) {
  g.textAlign=align;g.fillStyle=color;g.fillText(value,x,y);
}
function drawBand(canvas,state) {
  const plane=surface(canvas);
  if(!plane) return;
  const {g,w,x0,x1}=plane,{origins,preset,reference,side,index}=state;
  const win=state.displayWindow,n=origins.sourceCount,step=(x1-x0)/n,top=21,bottom=62;
  const entries=Array.from({length:n},(_,i)=>origins.cell(preset,side,i,index)-origins.cell(reference.preset,side,i,index));
  const peak=Math.max(...entries.map(Math.abs))||.001;
  const min=Math.min(-peak*.13,...entries),max=Math.max(peak*.13,...entries);
  const y=value=>top+(max-value)/(max-min)*(bottom-top),zero=y(0);
  if(win&&win.end>win.start) {
    const x=x0+step*win.start,width=step*(win.end-win.start);
    g.fillStyle="#25413f";g.fillRect(x,top,width,bottom-top+1);
    line(g,x,top,x+width,top,mint);line(g,x,top,x,bottom+1,mint);line(g,x+width,top,x+width,bottom+1,mint);
    label(g,`${win.start*20}–${win.end*20} ms`,clamp(x,5,w-102),9,"left",mint);
  }
  label(g,"U",x0-8,9,"right");label(g,"0",x0-8,zero,"right");
  if(zero-top>13)label(g,"+"+max.toFixed(3),x0-8,top,"right");
  if(bottom-zero>13)label(g,"−"+Math.abs(min).toFixed(3),x0-8,bottom,"right");
  line(g,x0,zero,x1,zero,"#638089");
  entries.forEach((value,i)=>{
    const selected=win&&i>=win.start&&i<win.end;
    const yy=y(value);
    g.fillStyle=value<0?(selected?"#b8ebea":"#68aab9"):(selected?"#ffd6a4":"#cfaa7b");
    g.fillRect(x0+i*step+.3,Math.min(zero,yy),Math.max(.9,step-.7),Math.abs(zero-yy));
  });
  for(let i=0;i<=3;i++){
    const x=x0+(x1-x0)*i/3;line(g,x,bottom+2,x,bottom+6,grid);
    label(g,i===3?"1.80 s":(i*.6).toFixed(2),x,bottom+16,i===3?"right":i===0?"left":"center");
  }
}
function seriesGap(a,b,i){return Math.abs(a[i]-b[i]);}
function drawTrace(canvas,state) {
  const plane=surface(canvas);if(!plane)return;
  const {g,h,x0,x1}=plane,{series,preset,reference,index,previewIndex,budget}=state;
  const a=series[preset],b=series[reference.preset],length=a.full.length,valid=Boolean(state.displayWindow?.end);
  const top=19,bottom=h-24;
  let peak=0;
  for(let i=0;i<length;i++) {
    peak=Math.max(peak,seriesGap(a.full,b.full,i));
    if(valid)peak=Math.max(peak,seriesGap(a.post,b.post,i));
  }
  const rawScale=(peak||.01)/3,exp=10**Math.floor(Math.log10(rawScale));
  const step=([1,2,2.5,5,10].find(v=>v*exp>=rawScale)||10)*exp,high=3*step;
  const x=i=>x0+(x1-x0)*i/(length-1),y=value=>bottom-(bottom-top)*value/high;
  const gateY=Math.max(top,y(budget));
  g.fillStyle="#16342f";g.fillRect(x0,gateY,x1-x0,bottom-gateY);
  for(let i=0;i<=3;i++) {
    const yy=y(step*i);line(g,x0,yy,x1,yy,grid);label(g,String(Number((step*i).toPrecision(3))),x0-8,yy,"right");
  }
  label(g,"U",x0-8,top-11,"right");
  for(let i=0;i<=4;i++){
    const xx=x((length-1)*i/4);line(g,xx,top,xx,bottom,grid);
    label(g,i===4?"20 s":String(i*5),xx,bottom+14,i===0?"left":i===4?"right":"center");
  }
  if(budget<=high){g.setLineDash([2,4]);line(g,x0,gateY,x1,gateY,"#7eaaa1");g.setLineDash([]);}
  function trace(key,color,dash) {
    g.beginPath();g.setLineDash(dash);
    for(let i=0;i<length;i++){
      const xx=x(i),yy=y(seriesGap(a[key],b[key],i));
      if(i===0)g.moveTo(xx,yy);else g.lineTo(xx,yy);
    }
    g.lineWidth=key==="post"?2:1.6;g.strokeStyle=color;g.stroke();g.setLineDash([]);
  }
  trace("full",sand,[5,3]);if(valid)trace("post",mint,[]);
  if(state.robust) {
    const l=x(state.robust.start),r=x(state.robust.end);
    g.fillStyle="#97b9dd36";g.fillRect(l,top,r-l,bottom-top);
    line(g,l,top,l,bottom,"#8fa8bd");
    line(g,r,top,r,bottom,"#8fa8bd");
  }
  const targetX=x(index);
  line(g,targetX,top-3,targetX,bottom,"#d5e3e3");
  label(g,"Target "+secs(index),clamp(targetX+4,x0,x1-92),9,"left",ink);
  for(const key of valid?["full","post"]:["full"]) {
    const yy=y(seriesGap(a[key],b[key],index));g.beginPath();g.arc(targetX,yy,3.3,0,Math.PI*2);
    g.fillStyle=key==="full"?sand:mint;g.fill();g.strokeStyle="#102129";g.lineWidth=1;g.stroke();
  }
  if(previewIndex!==index) {
    const px=x(previewIndex);g.setLineDash([3,3]);line(g,px,top,px,bottom,"#c3a4e6");g.setLineDash([]);
    g.beginPath();g.moveTo(px-4,top);g.lineTo(px+4,top);g.lineTo(px,top+6);g.closePath();g.fillStyle="#d3b6ee";g.fill();
  }
}
// The full-replay chart locates the requested band. This detail view places
// every assessed sample on its own x coordinate, including both endpoints.
function drawReadoutBand(canvas,s) {
  const plane=surface(canvas);
  if(!plane || !s.robust)return;
  const {g,w,h}=plane,{start,end,worstIndex,source}=s.robust;
  const left=55,right=w-15,top=17,bottom=h-21;
  const x=i=>left+(i-start)*(right-left)/(end-start);
  const held=s.series[s.preset].post,peer=s.series[s.reference.preset].post;
  const host=i=>Math.abs(Math.round(held[i]*1e8)-Math.round(peer[i]*1e8))/1e8;
  const observed=i=>Math.abs(s.timing.gapTicks[i])/1e8;
  let low=Infinity, high=0;
  for(let i=start;i<=end;i++){
    low=Math.min(low,host(i),observed(i));high=Math.max(high,host(i),observed(i));
  }
  const spread=Math.max(high-low,high*.08,.000001);
  // A remote threshold would flatten the signal. Label it outside this scale.
  if(s.budget>=low-spread && s.budget<=high+spread){low=Math.min(low,s.budget);high=Math.max(high,s.budget);}
  low=Math.max(0,low-spread*.14);high+=spread*.14;
  const y=n=>bottom-(n-low)*(bottom-top)/(high-low);
  label(g,"|gap| U",left-6,8,"right");
  for(const [val,row] of [[high,top],[low,bottom]]){
    line(g,left,row,right,row,grid);label(g,Number(val.toPrecision(3)).toString(),left-7,row,"right");
  }
  if(s.budget>=low && s.budget<=high){
    g.setLineDash([3,3]);line(g,left,y(s.budget),right,y(s.budget),"#9eaf91");g.setLineDash([]);
  }
  line(g,x(s.index),top-3,x(s.index),bottom,"#667e86");
  label(g,"Target",x(s.index),8,"center",faded);
  g.beginPath();
  for(let i=start;i<=end;i++){if(i===start)g.moveTo(x(i),y(host(i)));else g.lineTo(x(i),y(host(i)));}
  g.strokeStyle="#cda77a";g.lineWidth=1.7;g.stroke();
  if(source==="qnx")for(let i=start;i<=end;i++){
    g.beginPath();g.arc(x(i),y(observed(i)),end-start>24?1.6:2.5,0,Math.PI*2);g.fillStyle=mint;g.fill();
  }
  const iy=y(observed(worstIndex));
  g.beginPath();g.arc(x(worstIndex),iy,5,0,Math.PI*2);g.lineWidth=1.5;g.strokeStyle="#ddc3ef";g.stroke();
  if(s.previewIndex>=start&&s.previewIndex<=end){
    const cursor=x(s.previewIndex);
    line(g,cursor,bottom+1,cursor,bottom+5,"#dfc2f0",2);
  }
  label(g,secs(start),left,bottom+14,"left");label(g,secs(end),right,bottom+14,"right");
}
const timingInset = 12;
const sampleTime = (timing,index) => (index*timing.sampleMs/1000).toFixed(2)+" s";
function signedGap(ticks) {
  return (ticks<0?"−":ticks>0?"+":"") + (Math.abs(ticks)/1e8).toFixed(8) + " U";
}

function drawTiming(canvas,timing,preview) {
  const plane=surface(canvas);
  if(!plane) return;
  const {g,w}=plane;
  const last=timing.sampleCount-1, left=timingInset, right=w-timingInset;
  const x=i=>left+(right-left)*i/Math.max(1,last);
  const top=23, bottom=40;
  for(const run of timing.ranges) {
    const a=x(Math.max(0,run.start-.5)), b=x(Math.min(last,run.end+.5));
    g.fillStyle=run.pass?"#296257":"#754e3b";
    g.fillRect(a,top,Math.max(1,b-a),bottom-top);
    if(!run.pass) {
      g.save();g.beginPath();g.rect(a,top,Math.max(1,b-a),bottom-top);g.clip();
      for(let j=a-18;j<b;j+=6) line(g,j,bottom,j+17,top,"#c89365",1);
      g.restore();
    }
  }
  const selected=timing.run;
  const a=x(Math.max(0,selected.start-.5)), b=x(Math.min(last,selected.end+.5));
  line(g,a,bottom,b,bottom,selected.pass?mint:sand,2);
  for(let n=0;n<=4;n++) {
    const i=Math.round(n*last/4), xx=x(i);
    line(g,xx,bottom+2,xx,bottom+6,grid);
    label(g,Number((i*timing.sampleMs/1000).toFixed(2))+" s",xx,bottom+16,n===0?"left":n===4?"right":"center");
  }
  const target=x(timing.target);
  line(g,target,top-5,target,bottom+1,"#eef6f5",1.5);
  const targetLabel="Target "+sampleTime(timing,timing.target);
  label(g,targetLabel,clamp(target+6,left,right-g.measureText(targetLabel).width),10,"left",ink);
  const cursor=x(preview);
  if(preview!==timing.target) {
    g.setLineDash([2,2]);line(g,cursor,top-3,cursor,bottom+2,"#e6d1f6",2);g.setLineDash([]);
  }
  g.fillStyle="#dcc2f0";g.beginPath();g.moveTo(cursor,top+2);g.lineTo(cursor-4,top-4);g.lineTo(cursor+4,top-4);g.closePath();g.fill();
}
function sweepScale(width) {
  return {left:46,right:width-17,top:17};
}
function drawSweep(canvas,frontier,selected,sampleMs) {
  const plane=surface(canvas);if(!plane)return;
  const {g,w,h}=plane,{rows}=frontier;
  const {left,right,top}=sweepScale(w),bottom=h-40;
  const x=i=>left+(right-left)*i/Math.max(1,rows.length-1);
  const durations=rows.map(row=>row.winner?(row.winner.end-row.winner.start)*sampleMs:null);
  const found=durations.filter(ms=>ms!==null),max=Math.max(0,...found),min=found.length?Math.min(...found):0;
  const span=Math.max(sampleMs,max-min);
  const exponent=10**Math.floor(Math.log10(span/3));
  const unit=([1,2,2.5,5,10].find(v=>v*exponent>=span/3)||10)*exponent;
  const tick=Math.max(sampleMs,Math.ceil(unit/sampleMs)*sampleMs);
  let lo=Math.max(0,Math.floor((min-sampleMs*.2)/tick)*tick);
  const hi=Math.max(lo+tick,Math.ceil((max+sampleMs*.2)/tick)*tick);
  const y=ms=>bottom-(bottom-top)*(ms-lo)/(hi-lo);
  for(let v=lo;v<=hi;v+=tick){
    line(g,left,y(v),right,y(v),grid);
    label(g,String(v),left-8,y(v),"right",faded);
  }
  for(let i=0;i<rows.length;i+=5) {
    line(g,x(i),top,x(i),bottom,"#233942");
    label(g,String(rows[i].marginSamples*sampleMs),x(i),bottom+20,i===0?"left":i===rows.length-1?"right":"center");
  }
  label(g,"ms",left-8,7,"right",faded);
  label(g,"Readout tolerance  ±ms",(left+right)/2,bottom+34,"center",faded);
  // Unscored and infeasible radii occupy distinct tracks. The line connects
  // only adjacent tested radii with complete, passing input windows.
  for(let i=0;i<rows.length;i++) {
    if(durations[i]!==null)continue;
    const clipped=rows[i].status==="outside-recording",a=x(Math.max(0,i-.5)),b=x(Math.min(rows.length-1,i+.5));
    g.fillStyle=clipped?"#34434f":"#744d39";g.fillRect(a,top,b-a,bottom-top);
    if(clipped) {
      g.save();g.beginPath();g.rect(a,top,b-a,bottom-top);g.clip();
      for(let j=a-(bottom-top);j<=b;j+=7)line(g,j,bottom,j+bottom-top,top,"#4c6070");
      g.restore();
    }
  }
  if(found.length) {
    for(let i=0;i<rows.length;i++){
      if(durations[i]===null)continue;
      const yi=y(durations[i]);
      if(i>0&&durations[i-1]!==null){
        const prior=y(durations[i-1]);
        line(g,x(i-1),prior,x(i),prior,mint,2);line(g,x(i),prior,x(i),yi,mint,2);
      }
      g.beginPath();g.arc(x(i),yi,2.4,0,Math.PI*2);g.fillStyle=mint;g.fill();
    }
    for(const c of frontier.transitions) {
      if(durations[c.rowIndex]===null)continue;
      const xx=x(c.rowIndex),yy=y(durations[c.rowIndex]);
      g.save();g.translate(xx,yy);g.rotate(Math.PI/4);
      g.fillStyle="#18282d";g.fillRect(-3.9,-3.9,7.8,7.8);g.strokeStyle=sand;g.lineWidth=1.5;g.strokeRect(-3.9,-3.9,7.8,7.8);g.restore();
    }
  } else {
    label(g,rows.every(row=>row.status==="outside-recording")?"All bands outside recording":"No passing omission",.5*(left+right),.5*(top+bottom),"center",ink);
  }
  if(selected>=0) {
    const xx=x(selected);
    g.setLineDash([2,3]);line(g,xx,top,xx,bottom+6,"#e5ccf3");g.setLineDash([]);
    if(durations[selected]!==null) {
      g.beginPath();g.arc(xx,y(durations[selected]),6.4,0,Math.PI*2);g.strokeStyle="#e5ccf3";g.lineWidth=1.6;g.stroke();
    }
    const name="±"+rows[selected].marginSamples*sampleMs+" ms";
    label(g,name,clamp(xx+4,left,right-g.measureText(name).width),8,"left","#e6d7eb");
  }
}

export function createWindowView(host,actions) {
  host.innerHTML=`<section class="win-screen" aria-labelledby="win-heading">
  <div class="win-title"><div><h2 id="win-heading">Minimum input window</h2><p>Find the shortest omission that brings the two cerebral readouts within budget.</p></div>
  <div class="win-search-controls"><div id="win-margin-field" hidden><label for="win-margin">Readout tolerance</label><select id="win-margin"><option value="0">Single readout</option><option value="40">±40 ms</option><option value="80">±80 ms</option><option value="100">±100 ms</option><option value="200">±200 ms</option><option value="500">±500 ms</option></select></div><form class="win-budget" novalidate><label for="win-budget">Gap budget</label><span class="unit"><input id="win-budget" type="text" inputmode="decimal" autocomplete="off" maxlength="26" aria-describedby="win-invalid" value="0.1"><small>U</small></span><button id="win-apply" type="submit">Apply</button><span id="win-invalid" class="win-invalid" hidden></span></form></div></div>
  <div class="win-grid"><div class="win-graphs"><div class="win-pane-head"><h3>Entry effect · selected − reference</h3><span id="win-side"></span></div><canvas id="win-band" role="img" aria-label="Signed cerebral contribution per 20 ms interval at the target time. Selected omission outlined."></canvas>
  <div class="win-chart"><div class="win-pane-head"><h3>Absolute cerebral gap</h3><span>Click to set target</span></div><canvas id="win-trace" role="slider" aria-label="Optimization target on the cerebral gap trace" aria-valuemin="0" aria-valuemax="20" tabindex="0"></canvas><div class="win-key"><span><i></i>Original</span><span id="win-post-key"><i></i>With omission</span><span><i></i>Within budget</span></div></div></div>
  <div class="win-anatomy"><div class="win-pane-head"><h3>Cerebral tracer replay</h3><div class="win-layer" role="group" aria-label="Replay input"><button id="win-full">Original</button><button id="win-muted">With omission</button></div></div><div class="win-anatomy-viewport"><canvas id="win-scene" role="img" aria-label="Tracer distribution in the cerebral circulation"></canvas></div>
  <div class="win-scan-caption"><span id="win-case"></span><output id="win-brain"></output></div></div></div>
  <div class="win-outcomes"><div><span>Minimum omission</span><strong id="win-range"></strong><small id="win-span"></small></div><div><span>Original gap</span><strong id="win-baseline"></strong><small id="win-at"></small></div><div><span>Gap after omission</span><strong id="win-residual"></strong><small>Reconstructed · U</small></div><div><span>Best shorter gap</span><strong id="win-shorter"></strong><small id="win-shorter-count"></small></div></div>
  <section id="win-robust" aria-labelledby="win-robust-heading" hidden>
    <div class="robust-detail"><header><div><h3 id="win-robust-heading">Gap across requested readouts</h3><span id="win-robust-band"></span></div><div id="win-robust-legend"><span>Host</span><span id="win-robust-key">QNX</span></div></header><canvas id="win-robust-plot" role="img" aria-label="Absolute cerebral gap at each requested readout in tracer units"></canvas></div>
    <div class="robust-limits"><div><span>Host worst gap</span><strong id="win-robust-host"></strong><small id="win-robust-host-at"></small></div><div><span>QNX worst gap</span><strong id="win-robust-native"></strong><small id="win-robust-native-at"></small></div><button id="win-worst" type="button">Preview worst</button></div>
  </section>
  <div class="win-native-bar"><span id="win-state"></span><span id="win-count"></span></div>
  <div class="win-tools"><button id="win-play" aria-pressed="false">Play replay</button><label for="win-seek">Replay time</label><input type="range" id="win-seek" min="0" max="1000" step="1"><output id="win-preview" for="win-seek"></output><button id="win-use-preview">Use replay time as target</button></div></section>
  <section id="tolerance-sweep" class="win-sweep" aria-labelledby="win-sweep-heading" tabindex="-1" hidden>
    <header class="sweep-heading"><div><h2 id="win-sweep-heading">Tolerance sweep</h2><span id="win-sweep-context"></span></div><output id="win-sweep-setting"></output></header>
    <div class="sweep-grid"><div class="sweep-graph">
      <div class="sweep-plot-head"><h3>Minimum input duration</h3><span id="win-sweep-steps"></span></div>
      <canvas id="win-sweep-plot" role="slider" tabindex="0" aria-label="Readout tolerance for the shortest passing omission" aria-valuemin="0" aria-valuemax="500"></canvas>
      <div class="sweep-key"><span>Shortest omission</span><span id="win-sweep-key-change">Window change</span><span id="win-sweep-key-none" hidden>No passing omission</span><span id="win-sweep-key-out" hidden>Outside recording</span></div>
      <div class="sweep-graph-actions"><button type="button" id="win-sweep-example">Open equal-duration case</button><button type="button" id="win-sweep-csv">Export sweep CSV</button></div>
    </div><div class="sweep-comparison">
      <div class="sweep-compare-head"><h3>At a window change</h3><select id="win-sweep-changes" aria-label="Choose a tolerance transition"></select></div>
      <p id="win-sweep-none" hidden></p>
      <div id="win-sweep-evidence"><div class="sweep-witness"><span>Same readout</span><strong id="win-sweep-witness"></strong><button id="win-sweep-inspect" type="button">Inspect change</button></div>
      <div class="sweep-pair">
        <div><span id="win-sweep-old-range"></span><strong id="win-sweep-old"></strong><small id="win-sweep-old-source"></small><small id="win-sweep-old-pids" class="sweep-pids"></small></div>
        <div><span id="win-sweep-new-range"></span><strong id="win-sweep-new"></strong><small id="win-sweep-new-source"></small><small id="win-sweep-new-pids" class="sweep-pids"></small></div>
      </div><p id="win-sweep-reason"></p></div>
      <div class="sweep-actions"><button id="win-sweep-run" type="button">Rerun change on QNX</button><button id="win-sweep-save" type="button">Save change</button><button id="win-sweep-open" type="button">Open change…</button></div>
    </div></div>
  </section>
  <section id="timing-margin" class="win-timing" aria-labelledby="win-timing-heading" tabindex="-1" hidden>
    <header class="timing-head"><div><h2 id="win-timing-heading">Readout timing margin</h2><span id="win-timing-window"></span></div><span id="win-timing-source"></span></header>
    <div class="timing-body">
      <div class="timing-survey">
        <div class="timing-line-head"><span id="win-timing-count"></span><div class="timing-legend"><span>Within budget</span><span>Over budget</span></div></div>
        <canvas id="win-timing-plot" role="slider" aria-label="Preview time on fixed-omission timing margin" aria-describedby="win-timing-bounds" aria-valuemin="0" tabindex="0"></canvas>
        <div class="timing-metrics">
          <div><span id="win-timing-run-label">Passing run at target</span><strong id="win-timing-bounds"></strong></div>
          <div><span>Earlier margin</span><strong id="win-timing-earlier"></strong></div>
          <div><span>Later margin</span><strong id="win-timing-later"></strong></div>
        </div>
        <div class="timing-controls" role="group" aria-label="Preview a timing boundary">
          <button type="button" id="win-timing-before">Previous breach</button><button type="button" id="win-timing-first">Run start</button>
          <button type="button" id="win-timing-last">Run end</button><button type="button" id="win-timing-after">Next breach</button>
        </div>
      </div>
      <div class="timing-reading"><span id="win-timing-at"></span><strong id="win-timing-value"></strong><div><span id="win-timing-verdict"></span><span id="win-timing-budget"></span></div><button type="button" id="win-timing-csv">Export sample table</button></div>
    </div>
  </section>
  <details id="win-proof"><summary><strong>QNX window verification</strong><span id="win-verdict">Host reconstruction</span></summary><div class="proof-body">
  <p class="win-proof-notes">Two QNX workers replay the same input omission. Their cerebral readouts independently check the reconstructed gap at the target time.</p><dl class="win-evidence"></dl>
  <div class="win-evidence-actions"><button id="win-capture" class="acquire">Verify window on QNX</button><button id="win-save">Export investigation</button><button id="win-open">Open investigation…</button><input id="win-file" type="file" accept=".json,application/json" hidden><button id="win-map">Inspect source map</button><a href="/transit-credits">Atlas credits</a></div></div></details><p id="win-msg" role="status"></p>`;
  const el=id=>host.querySelector("#win-"+id),text=(id,value)=>{const e=el(id);if(e.textContent!==value)e.textContent=value;};
  const evidence=host.querySelector(".win-evidence");
  let current,busy=false,live=false,showMuted=true,budgetValue,priorEvidence,priorBudgetInvalid=false;
  const btn=(key,fn)=>el(key).addEventListener("click",fn);
  function validation(message=""){
    priorBudgetInvalid=Boolean(message);el("budget").setAttribute("aria-invalid",String(priorBudgetInvalid));
    el("invalid").hidden=!message;text("invalid",message);
  }
  host.querySelector("form").addEventListener("submit",e=>{
    e.preventDefault();if(busy)return;
    const v=el("budget").value.trim(),num=Number(v);
    if(!/^(?:\d+(?:\.\d{0,8})?|\.\d{1,8})$/.test(v)||!Number.isSafeInteger(Math.round(num*1e8))){
      validation("Enter a nonnegative value with up to 8 decimal places.");el("budget").focus();return;
    }
    validation();actions.onBudget(num);
  });
  el("budget").addEventListener("input",()=>{if(priorBudgetInvalid)validation();});
  el("margin").addEventListener("change",()=>{if(!busy)actions.onMargin(Number(el("margin").value));});
  btn("worst",()=>{if(!busy && current?.robust)actions.onPreview(current.robust.worstIndex);});
  btn("play",actions.onPlay);btn("use-preview",actions.onUsePreview);btn("capture",actions.onCapture);btn("save",actions.onSave);
  btn("map",()=>{if(current?.displayWindow.end && actions.onSource) actions.onSource(current.displayWindow.start);else actions.onMap();});
  btn("open",()=>el("file").click());el("file").addEventListener("change",()=>{const file=el("file").files[0];if(file)actions.onOpen(file);el("file").value="";});
  el("seek").addEventListener("input",()=>actions.onPreview(Number(el("seek").value)));
  el("trace").addEventListener("pointerdown",event=>{
    if(busy||!current)return;
    const box=el("trace").getBoundingClientRect();
    actions.onSeek(Math.round(clamp((event.clientX-box.left-49)/(box.width-71),0,1)*1000));
  });
  el("trace").addEventListener("keydown",e=>{
    if(busy||!current)return;
    const keys={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,PageDown:-50,PageUp:50,Home:-1000,End:1000};
    if(!Object.hasOwn(keys,e.key))return;e.preventDefault();actions.onSeek(clamp(current.index+keys[e.key],0,1000));
  });
  for(const [key,value] of [["full",false],["muted",true]])btn(key,()=>{showMuted=value;if(current)render(current);});
  const sweepPanel=host.querySelector("#tolerance-sweep"),sweepPlot=el("sweep-plot"),changes=el("sweep-changes");
  let displayedFrontier=null,paintedSweep=null;
  function selectSweep(i) {
    const rows=current?.frontier?.rows;
    if(!busy && rows && i>=0 && i<rows.length)actions.onMargin(rows[i].marginSamples*current.origins.sampleMs);
  }
  function changeRow() {
    if(current?.step)return current.step;
    return current?.frontier?.transitions[0];
  }
  sweepPlot.addEventListener("pointerdown",e=>{
    if(e.button!==0 || !current?.frontier || busy)return;
    const rect=sweepPlot.getBoundingClientRect(), scale=sweepScale(rect.width);
    const last=current.frontier.rows.length-1;
    selectSweep(Math.round(clamp((e.clientX-rect.left-scale.left)/(scale.right-scale.left),0,1)*last));
  });
  sweepPlot.addEventListener("keydown",e=>{
    if(!current?.frontier || busy)return;
    const step=current.origins.sampleMs,i=current.marginMs/step,last=current.frontier.rows.length-1;
    const keys={ArrowLeft:i-1,ArrowDown:i-1,ArrowRight:i+1,ArrowUp:i+1,Home:0,End:last,PageUp:i+5,PageDown:i-5};
    if(!Object.hasOwn(keys,e.key))return;
    e.preventDefault();selectSweep(clamp(keys[e.key],0,last));
  });
  changes.addEventListener("change",()=>{if(!busy && changeRow())actions.onStep(Number(changes.value));});
  btn("sweep-inspect",()=>{const step=changeRow();if(!busy && step)actions.onStep(step.rowIndex);});
  btn("sweep-run",()=>{const step=changeRow();if(!busy && live && step)actions.onSweepRun(step.rowIndex);});
  btn("sweep-save",()=>{if(!busy && changeRow())actions.onSaveChange();});
  btn("sweep-open",()=>{if(!busy)el("file").click();});
  btn("sweep-example",()=>{if(!busy && current?.frontier)actions.onSweepExample();});
  btn("sweep-csv",()=>{if(!busy && current?.frontier)actions.onSweepCsv();});
  function sweepView(s) {
    const f=s.frontier;
    sweepPanel.hidden=s.sweepAvailable===false || !f;
    if(sweepPanel.hidden)return;
    const step=s.origins.sampleMs,rows=f.rows,c=changeRow(),i=rows.findIndex(row=>row.marginSamples*step===s.marginMs);
    const radius=row=>row.marginSamples*step,setting=rows[i];
    function changeName(rowIndex) {
      const old=rows[rowIndex-1],next=rows[rowIndex];
      return "±"+radius(old)+" → ±"+radius(next)+" ms";
    }
    if(displayedFrontier!==f) {
      displayedFrontier=f;
      changes.replaceChildren(...f.transitions.map(k=>new Option(changeName(k.rowIndex),String(k.rowIndex))));
      el("sweep-key-none").hidden=!rows.some(row=>row.status==="no-solution");
      el("sweep-key-out").hidden=!rows.some(row=>row.status==="outside-recording");
      el("sweep-key-change").hidden=!f.transitions.length;
    }
    text("sweep-context","Target "+secs(s.index)+" · limit "+abs(s.budget)+" U");
    text("sweep-steps",rows.length+" settings · "+step+" ms steps");
    const span=setting?.winner?(setting.winner.end-setting.winner.start)*step+" ms omission":setting?.status==="outside-recording"?"Outside recording":"No passing omission";
    text("sweep-setting","±"+s.marginMs+" ms · "+span);
    sweepPlot.setAttribute("aria-valuemax",String(radius(rows.at(-1))));
    sweepPlot.setAttribute("aria-valuenow",String(s.marginMs));
    sweepPlot.setAttribute("aria-valuetext","Plus or minus "+s.marginMs+" milliseconds. "+span);
    const width=sweepPlot.clientWidth,ratio=devicePixelRatio||1;
    if(!paintedSweep || paintedSweep.f!==f || paintedSweep.i!==i || paintedSweep.width!==width || paintedSweep.ratio!==ratio) {
      drawSweep(sweepPlot,f,i,step);paintedSweep={f,i,width,ratio};
    }
    changes.hidden=!c;
    el("sweep-evidence").hidden=!c;el("sweep-none").hidden=Boolean(c);
    if(!c) {
      text("sweep-none","No change between adjacent passing input windows in this sweep.");
      return;
    }
    changes.value=String(c.rowIndex);
    text("sweep-witness",secs(c.witnessIndex));
    const nativeKinds={recorded:"Recorded QNX",live:"Fresh QNX",opened:"Imported QNX",baseline:"Original QNX"};
    for(const [id,entry,value,native,kind,pids,label] of [
      ["old",c.previous,c.previousGap,c.nativePrevious,c.previousKind,c.previousPids,"Previous"],
      ["new",c.next,c.nextGap,c.nativeNext,c.nextKind,c.nextPids,"New"]
    ]) {
      const measured=Number.isFinite(native),gap=measured?native:value;
      const pass=Math.abs(Math.round(gap*1e8))<=Math.round(s.budget*1e8);
      text("sweep-"+id+"-range",label+" · "+entry.start*step+"–"+entry.end*step+" ms");
      text("sweep-"+id,signedGap(Math.round(gap*1e8)));
      text("sweep-"+id+"-source",(measured?(nativeKinds[kind]||"QNX readout"):"Host prediction")+" · "+(pass?"Pass":"Over budget"));
      el("sweep-"+id+"-source").dataset.pass=String(pass);
      text("sweep-"+id+"-pids",measured&&pids?.length?"PIDs "+pids.join(", "):"");
    }
    let reason="The previous window exceeds the limit at this readout in the host search.";
    if(c.kind==="tie-break"){
      const winner=rows[c.rowIndex].winner;
      const previousTicks=Math.abs(Math.round(c.previousGap*1e8)),nextTicks=Math.abs(Math.round(winner.worstGap*1e8));
      reason=previousTicks===nextTicks?
        "Both windows reach the same worst |gap| of "+abs(winner.worstGap)+" U. The earlier entry wins the tie.":
        "Same duration. Across the full band, worst |gap| falls from "+abs(c.previousGap)+" U at "+secs(c.witnessIndex)+
          " to "+abs(winner.worstGap)+" U at "+secs(winner.worstIndex)+".";
    }
    text("sweep-reason",reason);
  }

  const timingPanel=host.querySelector("#timing-margin");
  const timingPlot=el("timing-plot");
  btn("timing-csv",()=>{if(!busy && current?.timing)actions.onTimingCsv();});
  const timingButtons=["before","first","last","after"].map(key=>[key,el("timing-"+key)]);
  function boundary(key,timing) {
    if(key==="first") return timing.run.start;
    if(key==="last") return timing.run.end;
    return timing[key];
  }
  for(const [key,button] of timingButtons) button.addEventListener("click",()=>{
    const timing=current?.timing;
    if(!busy && timing && boundary(key,timing)!==null) actions.onPreview(boundary(key,timing));
  });
  timingPlot.addEventListener("pointerdown",e=>{
    if(busy || !current?.timing || e.button!==0) return;
    const rect=timingPlot.getBoundingClientRect(),last=current.timing.sampleCount-1;
    const x=clamp((e.clientX-rect.left-timingInset)/(rect.width-2*timingInset),0,1);
    actions.onPreview(Math.round(x*last));
  });
  timingPlot.addEventListener("keydown",e=>{
    if(busy || !current?.timing)return;
    const last=current.timing.sampleCount-1, i=current.previewIndex;
    const jump=Math.round(1000/current.timing.sampleMs);
    const moves={ArrowLeft:i-1,ArrowDown:i-1,ArrowRight:i+1,ArrowUp:i+1,Home:0,End:last,PageUp:i+jump,PageDown:i-jump};
    if(!Object.hasOwn(moves,e.key))return;
    e.preventDefault();actions.onPreview(clamp(moves[e.key],0,last));
  });
  function timingMargin(s) {
    const t=s.timing;
    timingPanel.hidden=!t || s.result.status==="outside-recording";
    if(timingPanel.hidden)return;
    const native=t.source==="qnx", last=t.sampleCount-1,win=s.displayWindow;
    const fixed=win.end>win.start?(s.result.status==="no-solution"?"Closest omission":"Fixed omission")+" "+win.start*t.sampleMs+"–"+win.end*t.sampleMs+" ms":"Original input";
    text("timing-window",fixed+" · "+t.sampleMs+" ms grid");
    const evidenceNames={baseline:"Original QNX readouts",recorded:"Recorded QNX readouts",live:"Fresh QNX readouts",opened:"Imported QNX readouts"};
    text("timing-source",native?(evidenceNames[t.sourceDetail]||"QNX readouts"):"Host prediction");
    timingPanel.dataset.source=t.source;
    text("timing-count",t.passingCount.toLocaleString("en-US")+" / "+t.sampleCount.toLocaleString("en-US")+" samples pass");
    text("timing-run-label",t.pass?"Passing run at target":"Breach run at target");
    text("timing-bounds",sampleTime(t,t.run.start)+" – "+sampleTime(t,t.run.end));
    text("timing-earlier",t.pass?((t.target-t.run.start)*t.sampleMs).toLocaleString("en-US")+" ms":"—");
    text("timing-later",t.pass?((t.run.end-t.target)*t.sampleMs).toLocaleString("en-US")+" ms":"—");
    const cursor=s.previewIndex,gap=t.gapTicks[cursor],pass=Math.abs(gap)<=t.budgetTicks;
    text("timing-at",(native?"QNX gap":"Predicted gap")+" at "+sampleTime(t,cursor));
    text("timing-value",signedGap(gap));
    text("timing-verdict",pass?"Within budget":"Over budget");el("timing-verdict").dataset.pass=String(pass);
    text("timing-budget","|gap| ≤ "+abs(t.budgetTicks/1e8)+" U");
    timingPlot.setAttribute("aria-valuemax",String(last*t.sampleMs/1000));
    timingPlot.setAttribute("aria-valuenow",String(cursor*t.sampleMs/1000));
    timingPlot.setAttribute("aria-valuetext",sampleTime(t,cursor)+", "+signedGap(gap)+", "+(pass?"within budget":"over budget"));
    for(const [key,button] of timingButtons) {
      const dest=boundary(key,t);
      const desc=dest!==null ? "Preview "+sampleTime(t,dest) : key==="before"?"No earlier sample exceeds budget":"No later sample exceeds budget";
      button.title=desc;
      button.setAttribute("aria-label",button.textContent+". "+desc);
    }
    drawTiming(timingPlot,t,cursor);
  }
  function controls(){
    const canVerify=current?.result.status==="found",step=changeRow(),hasSweep=Boolean(current?.frontier);
    changes.disabled=busy||!step;
    el("sweep-inspect").disabled=busy||!step;el("sweep-csv").disabled=busy||!hasSweep;
    el("sweep-run").disabled=busy||!live||!step;
    el("sweep-save").disabled=busy||!step||!Number.isFinite(step.nativePrevious)||!Number.isFinite(step.nativeNext);
    el("sweep-open").disabled=busy||!current;
    el("sweep-example").disabled=busy||!hasSweep;
    sweepPlot.setAttribute("aria-disabled",String(busy||!hasSweep));
    for(const [key,button] of timingButtons) button.disabled=busy||!current?.timing||boundary(key,current.timing)===null;
    el("worst").disabled=busy||!current?.robust;
    el("margin").disabled=busy||!current||current.robustAvailable===false;
    el("timing-csv").disabled=busy||!current?.timing||current.result.status==="outside-recording";
    timingPlot.setAttribute("aria-disabled",String(busy||!current?.timing));
    for(const key of ["budget","apply","play","seek","open","map","full"])el(key).disabled=busy||!current;
    el("muted").disabled=busy||!current?.displayWindow?.end;el("capture").disabled=busy||!live||!canVerify;el("save").disabled=busy||!current?.proof||!canVerify;
    el("use-preview").disabled=busy||!current||current.index===current.previewIndex;
    el("trace").setAttribute("aria-disabled",String(busy||!current));
  }
  function bandDetail(s) {
    const margin=s.marginMs||0, field=el("margin-field"),select=el("margin");
    field.hidden=s.robustAvailable===false || typeof actions.onMargin!=="function";
    const custom=select.querySelector("[data-custom]");
    if(custom && Number(custom.value)!==margin)custom.remove();
    if(![...select.options].some(o=>Number(o.value)===margin)){
      const opt=new Option("±"+margin+" ms",String(margin));opt.dataset.custom="true";select.add(opt);
    }
    select.value=String(margin);
    const panel=el("robust");
    panel.hidden=!margin;
    if(!margin)return;
    const band=s.robust;
    panel.dataset.covered=String(Boolean(band));
    const step=s.origins.sampleMs;
    if(!band){
      text("robust-band",secs(s.index-margin/step)+" – "+secs(s.index+margin/step)+" · outside the 0–20 s recording");
      return;
    }
    const predicted=s.displayWindow,native=band.source==="qnx";
    const samples=band.end-band.start+1;
    text("robust-band",secs(band.start)+" – "+secs(band.end)+" · "+samples+" samples");
    text("robust-host",signedGap(Math.round(predicted.worstGap*1e8)));
    text("robust-host-at","At "+secs(predicted.worstIndex));
    text("robust-native",native?signedGap(Math.round(band.worstGap*1e8)):"—");
    const nativeName={recorded:"Recorded",live:"Fresh",opened:"Imported",baseline:"Original"};
    text("robust-native-at",native?(nativeName[s.timing.sourceDetail]||"Verified")+" · "+secs(band.worstIndex):"Awaiting paired readouts");
    el("robust-key").hidden=!native;
    const label=(native?"QNX":"Host")+" worst gap at "+secs(band.worstIndex);
    el("worst").title=label;el("worst").setAttribute("aria-label","Preview "+label);
    el("robust-plot").setAttribute("aria-label",samples+" samples. Absolute host gap and "+(native?"QNX samples":"host prediction")+". "+label+".");
    drawReadoutBand(el("robust-plot"),s);
  }
  function receipts(s) {
    if(priorEvidence && priorEvidence[0]===s.proof && priorEvidence[1]===s.index && priorEvidence[2]===s.preset && priorEvidence[3]===s.result && priorEvidence[4]===s.proofKind)return;
    priorEvidence=[s.proof,s.index,s.preset,s.result,s.proofKind];
    const kinds={live:"Fresh QNX verification",recorded:"Recorded QNX verification",opened:"Opened QNX verification"};
    const outside=s.result.status==="outside-recording";
    const robust=s.robust;
    host.querySelector(".win-proof-notes").textContent=s.marginMs?
      "The QNX workers repeat the selected omission. Each retained cerebral readout in the requested band is checked against the gap budget.":
      "Two QNX workers replay the same input omission. Their cerebral readouts independently check the reconstructed gap at the target time.";
    text("verdict",outside?"Band outside recording":s.proof?kinds[s.proofKind]||"QNX verification":"Host reconstruction");
    const fields=[["Search",robust?`Absolute gap ≤ ${abs(s.budget)} U for every readout from ${secs(robust.start)} to ${secs(robust.end)}`:
      outside?"Requested readout band extends beyond the recorded samples.":`Absolute gap ≤ ${abs(s.budget)} U at ${secs(s.index)}`]];
    if(robust)fields.push(["Host worst",signedGap(Math.round(s.displayWindow.worstGap*1e8))+" at "+secs(s.displayWindow.worstIndex)]);
    if(robust?.source==="qnx")fields.push(["Band check",signedGap(Math.round(robust.worstGap*1e8))+" at "+secs(robust.worstIndex)+" · "+(robust.pass?"all samples within budget":"exceeds budget")]);
    if(s.proof&&s.nativeGap!==null){
      const pass=Math.abs(Math.round(s.nativeGap*1e8))<=Math.round(s.budget*1e8);
      fields.push([robust?"Native gap at target":"Native gap",`${abs(s.nativeGap)} U · ${pass?"within budget":"exceeds budget"}`]);
      for(const c of s.proof.cases){
        fields.push([scenario(c.preset),`${s.nativeAmounts[c.preset].toFixed(8)} U · worker PID ${c.receipt.worker_pid}`],
          ["stdout SHA-256",c.receipt.stdout_sha256]);
      }
    }else if(!outside && robust?.source!=="qnx")fields.push(["Native check",s.result.status==="found"?"No receipt for this interval.":"A nonempty passing interval is required."]);
    evidence.replaceChildren(...fields.flatMap(([term,value])=>{const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=term;dd.textContent=value;return[dt,dd];}));
  }
  function render(s){
    current=s;
    const {result:r,index,previewIndex,budget,run}=s,win=r.winner,found=r.status==="found",already=r.status==="already-passes";
    host.dataset.status=r.status;host.dataset.target=String(index);host.dataset.preview=String(previewIndex);
    if(budgetValue!==budget){budgetValue=budget;el("budget").value=abs(budget);validation();}
    text("side",({left:"Left lung",right:"Right lung",both:"Both lungs"})[s.side]+" · 20 ms bins");
    const outside=r.status==="outside-recording", band=s.robust;
    text("range",outside?"—":found?`${(win.end-win.start)*20} ms`:already?"0 ms":"No window");
    text("span",outside?"Unassessed band":found?`${win.start*20}–${win.end*20} ms from entry`:already?"Original input retained":"On the selected side");
    el("baseline").previousElementSibling.textContent=band?"Gap at target":"Original gap";
    text("baseline",outside?"—":abs(band?s.timing.gapTicks[index]/1e8:r.baselineGap));text("at","At "+secs(index)+" · U");
    const predicted=band?s.displayWindow.worstGap:s.displayWindow.gap;
    text("residual",outside?"—":abs(predicted));el("residual").dataset.pass=String(Boolean(win));
    el("residual").previousElementSibling.textContent=s.marginMs?(win?"Worst gap in band":"Closest worst gap"):win?"Gap after omission":"Closest gap";
    const measured=band?(band.source==="qnx"?band.worstGap:null):s.proof?s.nativeGap:null;
    const nativeTicks=measured===null?null:Math.abs(Math.round(measured*1e8));
    const confirmed=nativeTicks!==null && nativeTicks===Math.abs(Math.round(predicted*1e8));
    const missed=nativeTicks!==null && nativeTicks>Math.round(budget*1e8);
    el("residual").nextElementSibling.textContent=outside?"Recording limit":confirmed?"QNX confirmed · U":measured!==null?"QNX measured "+abs(measured)+" U":"Host reconstruction · U";
    el("shorter").previousElementSibling.textContent=s.marginMs?"Best shorter worst gap":"Best shorter gap";
    text("shorter",r.bestShorter?abs(band?r.bestShorter.worstGap:r.bestShorter.gap):"—");
    text("shorter-count",outside?"Band unavailable":r.bestShorter?`${r.shorterCount.toLocaleString("en-US")} shorter candidates · U`:"No shorter interval");
    let verdict=found?"Minimum window passes":already?"Original gap already within budget":"Budget unreachable on this side";
    if(band)verdict=found?"Minimum window passes every readout":already?"Original input passes the full band":"No omission passes the full band";
    if(missed && win)verdict="Host minimum · QNX gap exceeds budget";
    if(outside)verdict="Requested band extends beyond the recording";
    text("state",verdict);
    el("state").dataset.pass=String(Boolean(win)&&!missed);
    text("count",outside?"Move the target or reduce the tolerance.":`${r.passingCount.toLocaleString("en-US")} / ${r.candidateCount.toLocaleString("en-US")} nonempty intervals pass`);
    el("post-key").style.opacity=s.displayWindow.end?"1":".45";
    el("seek").value=previewIndex;el("seek").setAttribute("aria-valuetext",secs(previewIndex));
    text("preview",secs(previewIndex));text("play",s.playing?"Pause replay":"Play replay");el("play").setAttribute("aria-pressed",String(s.playing));
    el("trace").setAttribute("aria-valuenow",String(index*.02));el("trace").setAttribute("aria-valuetext",secs(index));
    const omitted=s.displayWindow.end>0&&showMuted,row=omitted?s.retained(previewIndex):run.samples[previewIndex];
    el("full").setAttribute("aria-pressed",String(!omitted));el("muted").setAttribute("aria-pressed",String(omitted));
    text("case",scenario(s.preset)+(omitted?(found?" · window omitted":" · closest omission"):" · original input"));text("brain",row.brain_u.toFixed(5)+" U");
    drawBand(el("band"),s);drawTrace(el("trace"),s);
    drawTransit(el("scene"),{...s.normalize(row),timeMs:row.time_ms,focus:"brain"});
    bandDetail(s);sweepView(s);timingMargin(s);receipts(s);controls();
  }
  new ResizeObserver(()=>{if(current&&host.offsetWidth)render(current);}).observe(el("band"));
  controls();
  return {render,status(message,{busy:pending=false,live:online=false,error=false}={}){
    busy=pending;live=online;text("msg",message||"");el("msg").dataset.error=String(error);controls();
  }};
}
