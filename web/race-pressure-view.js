import {racePressureWindow, pressureWindowCsv, pressureBounds} from "./race-pressure-data.js";

const nsPerMs=1e6;
const ms=ns=>Number((ns/nsPerMs).toFixed(6)).toString();
const svgNS="http://www.w3.org/2000/svg";
const lanes=[["source","#92a6ac"],["original","#8fc8fb"],["adjusted","#f5b875"]];

function svgNode(tag, properties, text) {
  const node=document.createElementNS(svgNS,tag);
  for (const [key,value] of Object.entries(properties)) node.setAttribute(key,String(value));
  if (text !== undefined) node.textContent=text;
  return node;
}

export function createRacePressure(host, getStudies, openAt, onLineageChange) {
  host.className="rp-panel";
  host.innerHTML=`<div class="rp-header"><div><h3>Heart and brain pressure</h3><p>Recorded solver samples and the frames held by each display · cerebral compliance 0.32 mL/mmHg</p></div>
    <div class="rp-tools"><label>Resistance <select id="rp-load"><option value="75">75%</option><option value="145">145%</option></select></label>
    <label>Time window <select id="rp-window"><option value="event">Around event</option><option value="beat">Full beat</option></select></label>
    <button type="button" id="rp-csv" disabled>Export pressure CSV</button></div></div>
    <p id="rp-message" role="status"></p>
    <div class="rp-legend"><span>Solver source</span><span>Original display</span><span>Retimed display</span><span>Valve disagreement</span></div>
    <div id="rp-channels"></div><label class="rp-transport">Pressure cursor <input id="rp-time" aria-label="Pressure cursor in nanoseconds" type="range" step="1" disabled><output id="rp-ns"></output></label>`;
  const el=id=>host.querySelector("#rp-"+id);
  let report,studies,windowData,ns=0,visible=false,load=75,loading=false;
  let clock,proof=null,lineageView,viewPromise,traceOpen=false,requestedNs=null;
  let traceHost,toggle,body,exportButton;
  if (onLineageChange) {
    traceHost=document.createElement("section");traceHost.id="fb-lineage";traceHost.className="rl-inspector";
    traceHost.innerHTML=`<div class="rl-header"><button id="rl-toggle" type="button" aria-expanded="false" aria-controls="rl-body" disabled>Trace displayed frames</button>
      <span id="rl-hint" hidden>Click a pressure trace to inspect a frame.</span>
      <button id="rl-export" type="button" hidden disabled>Export frame trace</button></div><div id="rl-body" hidden></div>`;
    host.append(traceHost);
    toggle=traceHost.querySelector("#rl-toggle");body=traceHost.querySelector("#rl-body");exportButton=traceHost.querySelector("#rl-export");
    toggle.onclick=()=>{
      if (traceOpen) {
        traceOpen=false;requestedNs=null;toggle.setAttribute("aria-expanded","false");
        body.hidden=exportButton.hidden=traceHost.querySelector("#rl-hint").hidden=true;
        onLineageChange(false);
      } else {
        const focus=windowData?ns:pressureBounds(report,el("window").value).focusNs;
        openLineage(focus,load);
      }
    };
    exportButton.onclick=()=>{
      if (!traceOpen || !lineageView || exportButton.disabled) return;
      const blob=new Blob([JSON.stringify(lineageView.record())+"\n"],{type:"application/json"});
      const url=URL.createObjectURL(blob),a=document.createElement("a");
      a.href=url;a.download="frame-lineage.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
  }
  function renderTrace() {
    if (!traceOpen || !report?.candidate || !lineageView) return;
    try {
      lineageView.update(clock,report,proof,requestedNs ?? ns);
      exportButton.disabled=false;
    } catch(error) {
      body.textContent="Could not trace the selected frames. "+error.message;
      exportButton.disabled=true;lineageView=null;viewPromise=null;
    }
  }
  function openLineage(t,requestedLoad) {
    if (!traceHost || !report?.candidate || !Number.isSafeInteger(t) || t<0 || t>report.beatEndNs) return;
    traceOpen=true;requestedNs=t;
    if ([75,145].includes(requestedLoad)) load=requestedLoad;
    el("load").value=load;
    const bounds=pressureBounds(report,el("window").value);
    if(t<bounds.startNs || t>bounds.endNs) el("window").value="beat";
    toggle.setAttribute("aria-expanded","true");
    body.hidden=exportButton.hidden=traceHost.querySelector("#rl-hint").hidden=false;
    if (lineageView) renderTrace();
    else if(!viewPromise) {
      exportButton.disabled=true;body.textContent="Tracing the recorded input and the modeled queue…";
      viewPromise=import("./race-lineage-view.js").then(module=>{
        lineageView=module.createRaceLineageView(body);renderTrace();
      }).catch(error=>{body.textContent="Could not open the frame trace. "+error.message;viewPromise=null;});
    }
    if(studies)render(false);else ensure();
    onLineageChange(true);
    requestAnimationFrame(()=>{
      if (traceOpen && location.hash==="#fb-lineage") {
        traceHost.scrollIntoView({block:"center"});toggle.focus({preventScroll:true});
      }
    });
  }
  const channels=[];
  for(const [key,title,view] of [["aorta","Aortic pressure","valve"],["brain","Cerebral bed pressure","section"]]) {
    const card=document.createElement("div");card.className="rp-channel";card.id="rp-"+key;
    card.innerHTML='<div class="rp-caption"><h4></h4><span class="rp-unit">mmHg</span><output></output><button type="button"></button></div>';
    card.querySelector("h4").textContent=title;
    const button=card.querySelector("button");button.textContent=key==="aorta"?"Open heart ↗":"Open brain ↗";button.disabled=true;
    button.onclick=()=>openAt(ns,load,view);
    const svg=svgNode("svg",{role:"img","aria-label":title+", source and two held displays over replay time"});
    card.append(svg);el("channels").append(card);
    svg.onclick=event=>{
      if(!windowData) return;
      const rect=svg.getBoundingClientRect(), x=Math.max(0,Math.min(1,(event.clientX-rect.left-45)/(rect.width-57)));
      seek(Math.round(windowData.startNs+x*(windowData.endNs-windowData.startNs)));
      if(traceOpen) onLineageChange(true); else openAt(ns,load,view);
    };
    channels.push({key,svg,card,button});
  }
  function draw() {
    if (!windowData) return;
    const {startNs,endNs,rows}=windowData;
    for(const channel of channels) {
      const {key,svg}=channel, width=Math.max(195,svg.clientWidth), left=45,right=width-12,top=11,bottom=78;
      svg.setAttribute("viewBox",`0 0 ${width} 100`);
      const values=rows.flatMap(row=>lanes.map(([lane])=>row[lane]?.[key]).filter(Number.isFinite));
      const min=Math.min(...values),max=Math.max(...values),padding=Math.max(.025,(max-min)*.08);
      const lo=min-padding,hi=max+padding;
      const x=t=>left+(right-left)*(t-startNs)/(endNs-startNs), y=v=>bottom-(bottom-top)*(v-lo)/(hi-lo);
      const elements=[];
      for(const span of report.exposure[load].intervals) {
        const a=Math.max(startNs,span.startNs),b=Math.min(endNs,span.endNs);
        if(b>a)elements.push(svgNode("rect",{x:x(a),y:top,width:Math.max(.7,x(b)-x(a)),height:bottom-top,fill:"#5e4b33",opacity:.35}));
      }
      for(let n=0;n<3;n++) {
        const v=lo+(hi-lo)*n/2,py=y(v);
        elements.push(svgNode("line",{x1:left,x2:right,y1:py,y2:py,stroke:"#345058"}));
        elements.push(svgNode("text",{x:left-5,y:py+3,"text-anchor":"end"},v.toFixed(2)));
      }
      for(const [i,anchor] of [[0,"start"],[.5,"middle"],[1,"end"]]) {
        const t=startNs+(endNs-startNs)*i;
        elements.push(svgNode("text",{x:x(t),y:94,"text-anchor":anchor},Number((t/nsPerMs).toFixed(2))+" ms"));
      }
      for(const [lane,color] of lanes) {
        let path="",started=false;
        for(const row of rows) {
          const value=row[lane]?.[key];
          if(value === undefined) {started=false;continue;}
          path+=started?" H"+x(row.ns).toFixed(2)+" V"+y(value).toFixed(2):" M"+x(row.ns).toFixed(2)+" "+y(value).toFixed(2);
          started=true;
        }
        elements.push(svgNode("path",{d:path,fill:"none",stroke:color,"stroke-width":lane==="original"?3:1.6,
          "stroke-dasharray":lane==="source"?"2 4":lane==="adjusted"?"6 3":"none"}));
      }
      const marker=svgNode("line",{x1:x(ns),x2:x(ns),y1:top,y2:bottom,stroke:"#e4efef","stroke-width":1,"stroke-dasharray":"4 3"});
      elements.push(marker);
      svg.replaceChildren(...elements);
      channel.marker=marker;channel.x=x;
    }
  }
  function seek(t,byUser=false) {
    if(!windowData) return;
    ns=Math.max(windowData.startNs,Math.min(windowData.endNs,t));
    const now=windowData.at(ns);
    renderTrace();
    if(byUser && traceOpen)onLineageChange(true);
    el("time").value=ns;el("ns").textContent=ms(ns)+" ms";
    for(const {key,card,button,marker,x} of channels) {
      const a=now.original?.[key],b=now.adjusted?.[key],delta=b-a;
      const value=v=>v===undefined?"—":v.toFixed(3);
      card.querySelector("output").textContent="Original "+value(a)+" · Retimed "+value(b)+(Number.isFinite(delta)?" · Δ "+(delta>0?"+":"")+delta.toFixed(3):"");
      card.dataset.original=a??"";card.dataset.adjusted=b??"";card.dataset.source=now.source[key];
      button.disabled=!now.original || !now.adjusted;
      if(marker) { marker.setAttribute("x1",x(ns));marker.setAttribute("x2",x(ns)); }
    }
  }
  function render(reset) {
    if(!studies || !report?.candidate) return;
    const {startNs,endNs,focusNs}=pressureBounds(report,el("window").value);
    windowData=racePressureWindow(report,studies[load],startNs,endNs);
    ns=Math.max(windowData.startNs,Math.min(requestedNs ?? (reset?focusNs:ns),windowData.endNs));
    requestedNs=null;
    el("time").min=windowData.startNs;el("time").max=windowData.endNs;el("time").disabled=false;
    el("csv").disabled=false;el("message").textContent="";host.dataset.ready="true";
    draw();seek(ns);
  }
  async function ensure() {
    if ((!visible && !traceOpen) || !report?.candidate || !getStudies || loading) return;
    if(studies){render(true);return;}
    loading=true;el("message").textContent="Loading verified cardiac and cerebral recordings…";
    try {studies=await getStudies();render(true);}
    catch(error){el("message").textContent="Could not load the pressure recordings. "+error.message;host.dataset.ready="error";}
    finally{loading=false;}
  }
  const observer=new IntersectionObserver(entries=>{
    visible=entries[0].isIntersecting;
    if(visible && !studies)ensure();
  },{rootMargin:"200px"});
  observer.observe(host);
  new ResizeObserver(draw).observe(el("channels"));
  el("time").oninput=()=>seek(el("time").valueAsNumber,true);
  el("time").onkeydown=event=>{
    const steps={ArrowLeft:-1,ArrowRight:1};
    if(windowData && Object.hasOwn(steps,event.key)){
      event.preventDefault();seek(ns+steps[event.key]*(event.shiftKey?1:nsPerMs),true);
    }
  };
  el("window").onchange=()=>{render(false);if(traceOpen)onLineageChange(true);};
  el("load").onchange=()=>{load=Number(el("load").value);render(false);if(traceOpen)onLineageChange(true);};
  el("csv").onclick=()=>{
    if(!windowData) return;
    const url=URL.createObjectURL(new Blob([pressureWindowCsv(report,windowData)],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download="receipt-race-pressure.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return {openLineage,setProof(value){proof=value;renderTrace();},link(params){
    if(traceOpen){params.set("traceNs",requestedNs ?? ns);params.set("load",load);}
  },update(next,nextClock) {
    report=next;clock=nextClock;
    if(traceOpen && !report?.candidate)toggle.click();
    if(toggle)toggle.disabled=!report?.candidate;
    windowData=null;host.hidden=!report?.candidate;
    if(host.hidden) return;
    if(!traceOpen)load=report.witness?.load ?? load;
    el("load").value=load;
    if(studies)render(!traceOpen);else ensure();
  }};
}
