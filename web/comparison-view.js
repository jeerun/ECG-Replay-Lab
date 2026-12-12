import {drawTransit} from "./transit-scene.js";

const unit=100_000_000;
const mint="#8ce2d0", amber="#efba85", grid="#30444e", muted="#9cb0b8";
const seconds=(i,ms)=>(i*ms/1000).toFixed(2)+" s";
const signed=t=>(t<0?"−":t>0?"+":"")+(Math.abs(t)/unit).toFixed(8)+" U";
const names={previous:"Previous",next:"New",tie:"Equal"};
const sourceNames={recorded:"Recorded QNX",live:"Fresh QNX",opened:"Imported QNX",baseline:"Original QNX"};

function plotBounds(w,h) {
  return {left:w<410?58:69,right:w-13,top:10,bottom:h-24};
}

function paintTrace(canvas,model,low,high,dpr) {
  const w=canvas.clientWidth,h=canvas.clientHeight;
  const b=plotBounds(w,h), span=high-low;
  const surface=document.createElement("canvas");
  surface.width=Math.round(w*dpr); surface.height=Math.round(h*dpr);
  const g=surface.getContext("2d"); g.scale(dpr,dpr);
  const x=i=>b.left+(i-low)/span*(b.right-b.left);
  let peak=1;
  for(let i=low;i<=high;i++) peak=Math.max(peak,Math.abs(model.advantageTicks[i]));
  const decade=10**Math.floor(Math.log10(peak));
  const limit=(Math.ceil(peak/decade*2)/2)*decade;
  const y=value=>b.top+(1-value/limit)*(b.bottom-b.top)/2;
  const baseline=y(0);
  const bandL=x(Math.max(low,model.bandStart)),bandR=x(Math.min(high,model.bandEnd));
  g.fillStyle="#152632";g.fillRect(bandL,b.top,Math.max(1,bandR-bandL),b.bottom-b.top);
  g.strokeStyle="#50626b";g.setLineDash([2,3]);
  for(const i of [model.bandStart,model.bandEnd]) if(i>=low && i<=high) {
    g.beginPath();g.moveTo(x(i),b.top);g.lineTo(x(i),b.bottom);g.stroke();
  }
  g.setLineDash([]);g.font="11px Consolas, monospace";
  const tickU=new Intl.NumberFormat("en-US",{maximumSignificantDigits:3,useGrouping:false});
  for(const level of [limit,limit/2,0,-limit/2,-limit]) {
    const yy=y(level);g.strokeStyle=level===0?"#82929a":grid;g.lineWidth=level===0?1:0.6;
    g.beginPath();g.moveTo(b.left,yy);g.lineTo(b.right,yy);g.stroke();
    if(Math.abs(level)===limit || level===0) {
      g.textAlign="right";g.fillStyle=muted;
      g.fillText((level<0?"−":level>0?"+":"")+tickU.format(Math.abs(level)/unit),b.left-6,yy+3);
    }
  }
  const tickCount=w<450?2:4;
  for(let j=0;j<=tickCount;j++) {
    const i=Math.round(low+j*span/tickCount),xx=x(i);
    g.strokeStyle=grid;g.beginPath();g.moveTo(xx,b.top);g.lineTo(xx,b.bottom);g.stroke();
    g.textAlign=j===tickCount?"right":j===0?"left":"center";
    g.fillStyle=muted;g.fillText((i*model.sampleMs/1000).toFixed(span*model.sampleMs<2000?2:0)+" s",xx,b.bottom+16);
  }
  // Clip the same measured polyline at zero so each colored area has the exact same scale.
  for(const [top,bottom,color,fill] of [[b.top,baseline,mint,"#76d9c12e"],[baseline,b.bottom,amber,"#f1ab702b"]]) {
    g.save();g.beginPath();g.rect(b.left,top,b.right-b.left,bottom-top);g.clip();
    g.beginPath();
    for(let i=low;i<=high;i++) {
      const px=x(i),py=y(model.advantageTicks[i]);
      if(i===low)g.moveTo(px,py);else g.lineTo(px,py);
    }
    g.lineWidth=1.75;g.strokeStyle=color;g.stroke();
    g.lineTo(x(high),baseline);g.lineTo(x(low),baseline);g.closePath();g.fillStyle=fill;g.fill();g.restore();
  }
  for(const sw of model.switches) {
    if(sw.after<low || sw.after>high)continue;
    const px=x(sw.after);
    g.fillStyle="#e8ddba";g.beginPath();g.moveTo(px,baseline-4);g.lineTo(px+4,baseline);
    g.lineTo(px,baseline+4);g.lineTo(px-4,baseline);g.closePath();g.fill();
  }
  if(low<=model.target && model.target<=high) {
    const px=x(model.target);
    g.strokeStyle="#b4a6d1";g.setLineDash([4,3]);g.beginPath();g.moveTo(px,b.top);g.lineTo(px,b.bottom);g.stroke();g.setLineDash([]);
  }
  return {surface,x,y,b,w,h,low,high,dpr,model};
}

function scenePane(which,title) {
  return `<article class="pair-scan" aria-labelledby="pair-name-${which}">
    <header><h3 id="pair-name-${which}">${title} input</h3><strong id="pair-window-${which}"></strong></header>
    <div class="pair-anatomy-views">
      <canvas class="pair-scene-surface" id="pair-scene-${which}" role="img" tabindex="0" aria-label="${title} omission cerebral replay"></canvas>
      <figure class="pair-slice-pane" data-pair-section-only hidden>
        <figcaption>Cross section</figcaption>
        <canvas id="pair-slice-${which}" role="img" aria-label="${title} input. Anatomical cross section at the linked plane and offset"></canvas>
      </figure>
    </div>
    <div class="pair-readouts"><div><span>Retained tracer</span><strong id="pair-amount-${which}"></strong></div>
      <div><span>Airway gap</span><strong id="pair-gap-${which}"></strong></div></div>
    <div class="pair-provenance"><span id="pair-source-${which}"></span><span id="pair-pids-${which}"></span></div>
  </article>`;
}

export function createComparisonView(host,actions) {
  host.classList.add("pair-workstation");host.setAttribute("aria-labelledby","pair-heading");
  host.innerHTML=`<header class="pair-head"><div><h2 id="pair-heading">Paired cerebral replay</h2><span id="pair-case"></span></div>
    <div class="pair-evidence-actions"><button id="pair-example" type="button">Open equal-duration case</button><button id="pair-run" type="button">Rerun both inputs on QNX</button><button id="pair-csv" type="button">Export comparison CSV</button><button id="pair-ci-toggle" type="button" aria-controls="paired-ci" aria-expanded="false" hidden>CI inspector</button><button id="pair-fullscreen" type="button" aria-pressed="false" hidden>Full screen</button></div></header>
    <p id="pair-empty" hidden></p><div id="pair-data" hidden>
    <div class="pair-anatomy-bar"><div><span>Shared replay clock</span><strong id="pair-time"></strong><span class="pair-scale" title="Vessel brightness uses the retained tracer in the whole cerebral pool, on one shared scale for both replays.">Shared cerebral tracer scale</span><a class="pair-credits" href="/brain-credits">Atlas credits</a></div>
      <div class="pair-view-tools"><div id="pair-camera" hidden><span>Linked cameras</span><button id="pair-cortex" type="button" aria-pressed="false">Cortex</button><button id="pair-cutaway" type="button" aria-pressed="true">Cutaway</button><label id="pair-opacity-field" class="pair-opacity-label">Right cortex opacity <input id="pair-opacity" type="range" min="0" max="100" value="8" step="1"></label><button id="pair-spin" type="button" aria-pressed="false">Auto orbit</button><button id="pair-reset" type="button">Reset view</button></div><button id="pair-section" type="button" aria-pressed="false" hidden>Section</button></div></div>
    <div id="pair-section-controls" role="group" aria-label="Linked section plane" hidden>
      <label class="pair-plane-field" for="pair-plane">Section plane
        <select id="pair-plane"><option value="axial">Axial</option><option value="coronal">Coronal</option><option value="sagittal">Sagittal</option></select>
      </label>
      <div class="pair-depth-field"><label for="pair-depth">Plane offset</label>
        <div class="pair-depth-controls"><button id="pair-depth-back" type="button" title="Decrease offset by 1 mm" aria-label="Decrease offset by one millimeter">−</button>
          <input id="pair-depth" type="range" min="-1" max="1" value="0" step="1">
          <button id="pair-depth-forward" type="button" title="Increase offset by 1 mm" aria-label="Increase offset by one millimeter">+</button>
          <output id="pair-depth-value" for="pair-depth">0 mm</output>
        </div>
      </div><button id="pair-section-sweep" type="button" aria-pressed="false">Sweep plane</button><div class="pair-slice-key" aria-label="Section colors"><span>Tissue</span><span>Arterial intersection</span></div><span id="pair-slice-info"></span>
    </div>
    <div class="pair-scans">${scenePane("previous","Previous")}${scenePane("next","New")}</div>
    <section id="paired-ci" role="region" aria-labelledby="pair-ci-heading" hidden></section>
    <div class="pair-analysis"><div class="pair-trace"><div class="pair-trace-head"><h3>Difference in absolute airway gap <small>U</small></h3>
      <div class="pair-zoom"><button type="button" id="pair-zoom-full" aria-pressed="true">Full replay</button><button type="button" id="pair-zoom-band" aria-pressed="false">Target band</button></div></div>
      <canvas id="pair-plot" tabindex="0" role="slider" aria-label="Comparison replay cursor" aria-describedby="pair-plot-help" aria-valuemin="0"></canvas>
      <div class="pair-key"><span class="key-new">New smaller (+)</span><span class="key-old">Previous smaller (−)</span><span class="key-band">Target band</span><span class="key-reversal">Reversal</span></div>
      <span id="pair-plot-help" class="pair-sr">Choose a sampled time. Arrow keys step a sample. Home and End move to the displayed endpoints.</span>
    </div><aside class="pair-stat"><div class="pair-lead"><span>At replay cursor</span><strong id="pair-leader"></strong><output id="pair-advantage"></output><small id="pair-current-run"></small></div>
      <h3 id="pair-band-heading"></h3><div class="pair-band-bar" aria-hidden="true"><i></i><i></i><i></i></div>
      <p id="pair-band-count"></p><p id="pair-band-gate"></p>
    </aside></div>
    <footer class="pair-controls"><div class="pair-transport"><button id="pair-play" type="button" aria-pressed="false">Play replay</button><button id="pair-back" type="button">−20 ms</button><button id="pair-forward" type="button">+20 ms</button></div>
      <div class="pair-nav"><span id="pair-crossings"></span><button id="pair-prev-switch" type="button">Previous reversal</button><button id="pair-next-switch" type="button">Next reversal</button></div>
      <div class="pair-extrema"><button id="pair-gain" type="button">Largest gain in band</button><button id="pair-loss" type="button">Largest loss in band</button></div>
    </footer></div>`;
  const el=id=>host.querySelector("#pair-"+id);
  const plot=el("plot"), children={};
  for(const node of host.querySelectorAll("[id^=pair-]")) children[node.id.slice(5)]=node;
  const text=(k,value)=>{const node=children[k];if(node.textContent!==value)node.textContent=value;};
  const disable=(k,value)=>{children[k].disabled=Boolean(value);};
  let state,graph,zoom="full",priorBounds;
  const go=index=>{
    if(state?.busy || !state?.comparison || index==null) return;
    const last=state.comparison.advantageTicks.length-1;
    actions.onPreview(Math.min(last,Math.max(0,index)));
  };
  const inspector=actions.createGateInspector?.(host,{onPreview:go,onGatePreview:actions.onGatePreview,
    onGateClose:actions.onGateClose,onJunit:actions.onJunit,onSaveGateCase:actions.onSaveGateCase,
    onOpenGateCase:actions.onOpenGateCase,onSaveBundle:actions.onSaveBundle,onSaveJob:actions.onSaveJob,onAskJob:actions.onAskJob,repeatActions:actions.repeatActions,initiallyOpen:actions.gateInitiallyOpen});
  function bounds(c,idx) {
    let before=null,after=null;
    for(const sw of c.switches) {
      if(sw.before<idx)before=sw;
      if(sw.after>idx && !after)after=sw;
    }
    return {before,after};
  }
  if(document.fullscreenEnabled && host.requestFullscreen) {
    const fullscreen=children.fullscreen;
    fullscreen.hidden=false;
    fullscreen.onclick=async()=>{
      try {
        if(document.fullscreenElement===host)await document.exitFullscreen();
        else await host.requestFullscreen();
      } catch {
        const full=document.fullscreenElement===host;
        text("fullscreen",full?"Retry exit full screen":"Retry full screen");
      }
    };
    document.addEventListener("fullscreenchange",()=>{
      const full=document.fullscreenElement===host;
      fullscreen.setAttribute("aria-pressed",String(full));
      text("fullscreen",full?"Exit full screen":"Full screen");
    });
  }
  for(const [button,direction] of [["depth-back",-1],["depth-forward",1]]) {
    el(button).onclick=()=>{
      const depth=children.depth;
      if(depth.disabled)return;
      const previous=depth.value;
      if(direction<0)depth.stepDown();else depth.stepUp();
      if(depth.value!==previous)depth.dispatchEvent(new Event("input",{bubbles:true}));
    };
  }
  el("example").onclick=()=>actions.onExample();
  el("run").onclick=()=>actions.onRun();el("csv").onclick=()=>actions.onCsv();
  el("play").onclick=()=>actions.onPlay();
  el("back").onclick=()=>go(state.previewIndex-1);el("forward").onclick=()=>go(state.previewIndex+1);
  el("prev-switch").onclick=()=>go(priorBounds?.before?.before);
  el("next-switch").onclick=()=>go(priorBounds?.after?.after);
  el("loss").onclick=()=>go(state.comparison?.lossIndex);el("gain").onclick=()=>go(state.comparison?.gainIndex);
  el("zoom-full").onclick=()=>{zoom="full";render(state);};
  el("zoom-band").onclick=()=>{
    zoom="band";const c=state.comparison;
    if(state.previewIndex<c.bandStart || state.previewIndex>c.bandEnd)go(c.target);
    else render(state);
  };
  plot.addEventListener("pointerdown",e=>{
    if(state?.busy || !graph || e.button!==0)return;
    const px=e.clientX-plot.getBoundingClientRect().left;
    const f=Math.max(0,Math.min(1,(px-graph.b.left)/(graph.b.right-graph.b.left)));
    go(Math.round(graph.low+f*(graph.high-graph.low)));
  });
  plot.addEventListener("keydown",e=>{
    if(!graph || state?.busy)return;
    const i=state.previewIndex,jump=Math.round(1000/state.comparison.sampleMs);
    const keys={ArrowLeft:i-1,ArrowRight:i+1,ArrowDown:i-1,ArrowUp:i+1,Home:graph.low,End:graph.high,PageDown:i-jump,PageUp:i+jump};
    if(!Object.hasOwn(keys,e.key))return;
    e.preventDefault();go(Math.min(graph.high,Math.max(graph.low,keys[e.key])));
  });
  function updatePlot(c,idx) {
    const last=c.advantageTicks.length-1;
    if(zoom==="band" && (idx<c.bandStart || idx>c.bandEnd || c.bandStart===c.bandEnd))zoom="full";
    const low=zoom==="band"?c.bandStart:0,high=zoom==="band"?c.bandEnd:last;
    const w=plot.clientWidth,h=plot.clientHeight;
    if(!w||!h||high<=low)return;
    const dpr=Math.min(devicePixelRatio||1,2);
    if(!graph || graph.model!==c || graph.low!==low || graph.high!==high || graph.w!==w || graph.h!==h || graph.dpr!==dpr) {
      graph=paintTrace(plot,c,low,high,dpr);
      plot.width=graph.surface.width;plot.height=graph.surface.height;
    }
    const ctx=plot.getContext("2d");ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,plot.width,plot.height);ctx.drawImage(graph.surface,0,0);
    ctx.setTransform(dpr,0,0,dpr,0,0);const x=graph.x(idx),y=graph.y(c.advantageTicks[idx]);
    ctx.strokeStyle="#ebf5f2";ctx.beginPath();ctx.moveTo(x,graph.b.top);ctx.lineTo(x,graph.b.bottom);ctx.stroke();
    ctx.fillStyle="#101d25";ctx.beginPath();ctx.arc(x,y,3.8,0,2*Math.PI);ctx.fill();ctx.stroke();
    children["zoom-full"].setAttribute("aria-pressed",String(zoom==="full"));children["zoom-band"].setAttribute("aria-pressed",String(zoom==="band"));
    plot.setAttribute("aria-valuemin",String(low));plot.setAttribute("aria-valuemax",String(high));plot.setAttribute("aria-valuenow",String(idx));
    plot.setAttribute("aria-valuetext",seconds(idx,c.sampleMs)+", "+signed(c.advantageTicks[idx]));
  }
  function render(s) {
    state=s;
    if(!s?.active)return;
    inspector?.render(s);
    const c=s.comparison,idx=s.previewIndex;
    disable("example",s.busy || !s.canOpenExample);disable("run",s.busy || !s.canRun || !s.live);disable("csv",s.busy || !c);
    children.empty.hidden=Boolean(c);
    children.data.hidden=!c && !actions.onSaveBundle;
    host.classList.toggle("pair-ci-empty",!c && Boolean(actions.onSaveBundle));
    const preset=s.preset==="obstructed"?"Left resistance ×4":"Symmetric";
    text("case",preset+" · "+({both:"Both lungs",left:"Left lung",right:"Right lung"}[s.side]||""));
    if(!c) {
      text("empty",s.step?"Verified QNX readouts are needed for both input choices. Open the recorded case or rerun the selected change.":"Choose the recorded equal-duration case to inspect its paired QNX replays.");
      graph=null;return;
    }
    const {step}=s,ms=c.sampleMs;
    for(const [which,window,row,ticks,kind,pids] of [
      ["previous",step.previous,s.previousRow,c.previousTicks,step.previousKind,step.previousPids],
      ["next",step.next,s.nextRow,c.nextTicks,step.nextKind,step.nextPids]]) {
      text("window-"+which,window.start===window.end?"Baseline":window.start*ms+"–"+window.end*ms+" ms");
      text("gap-"+which,signed(ticks[idx]));text("amount-"+which,row.brain_u.toFixed(8)+" U");
      text("source-"+which,sourceNames[kind]||"QNX readouts");text("pids-"+which,"PIDs "+(pids||[]).join(" / "));
      drawTransit(children["scene-"+which],{...s.normalize(row),focus:"brain",timeMs:idx*ms});
    }
    const advantage=c.advantageTicks[idx],leader=advantage>0?"next":advantage<0?"previous":"tie";
    text("time",seconds(idx,ms));
    text("leader",leader==="tie"?"Equal gap":names[leader]+" has smaller gap");
    children.advantage.dataset.leader=leader;text("advantage",signed(advantage));
    text("band-heading","Required band · "+seconds(c.bandStart,ms)+" – "+seconds(c.bandEnd,ms));
    const counts=c.bandCounts,total=c.bandEnd-c.bandStart+1;
    text("band-count","New "+counts.next+" · Previous "+counts.previous+" · Equal "+counts.tie);
    text("band-gate","Pointwise QNX gate · "+(counts.previous===0?"Pass":"Fail"));
    children["band-gate"].dataset.pass=String(counts.previous===0);
    for(const [i,k] of ["next","previous","tie"].entries()) host.querySelectorAll(".pair-band-bar i")[i].style.width=100*counts[k]/total+"%";
    const currentRun=c.runs.find(run=>idx>=run.start && idx<=run.end);
    text("current-run",currentRun?"Run "+seconds(currentRun.start,ms)+" – "+seconds(currentRun.end,ms):"");
    const only=c.switches.length===1?c.switches[0]:null;
    text("crossings",only?"Reversal · "+seconds(only.before,ms)+" → "+seconds(only.after,ms):c.switches.length+" reversals");
    priorBounds=bounds(c,idx);
    disable("prev-switch",s.busy || !priorBounds.before);disable("next-switch",s.busy || !priorBounds.after);
    disable("back",s.busy || idx===0);disable("forward",s.busy || idx===c.previousTicks.length-1);
    disable("gain",s.busy || c.gainIndex===null);disable("loss",s.busy || c.lossIndex===null);
    disable("zoom-full",s.busy);disable("zoom-band",s.busy || c.bandStart===c.bandEnd);
    disable("play",s.busy);text("play",s.playing?"Pause replay":"Play replay");children.play.setAttribute("aria-pressed",String(s.playing));
    children["prev-switch"].title=priorBounds.before?"Last "+names[priorBounds.before.from].toLowerCase()+"-leading readout at "+seconds(priorBounds.before.before,ms):"No earlier reversal";
    children["next-switch"].title=priorBounds.after?"First "+names[priorBounds.after.to].toLowerCase()+"-leading readout at "+seconds(priorBounds.after.after,ms):"No later reversal";
    plot.setAttribute("aria-disabled",String(Boolean(s.busy)));
    updatePlot(c,idx);
  }
  new ResizeObserver(()=>{if(state?.active && state.comparison && host.offsetWidth)render(state);}).observe(plot);
  return {render,openInspector:()=>inspector?.open(),
    showRepeat:(report,label,reveal)=>inspector?.showRepeat(report,label,reveal),
    startRepeatExample:()=>inspector?.startRepeatExample(),
    showBundle:result=>inspector?.showBundle(result),bundleError:message=>inspector?.showError(message)};
}
