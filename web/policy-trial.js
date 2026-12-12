import {policyTrialDecision} from "./policy-trial-data.js";
import {pressureUnits,formatPressure} from "./pressure-residual-data.js";

import {sweepRequest} from "./rule-sweep-control.js";

let sources;
export function getTrialSources(){
  sources??=Promise.all(["/api/loadstep/archive","/api/brain/archive","/api/refresh/archive"].map(path=>sweepRequest(path)))
    .then(([heart,brain,refresh])=>({heart,brain,refresh})).catch(error=>{sources=null;throw error;});
  return sources;
}
export function policyTrialId(file){
  return [file.study.clock.stdout_sha256,file.study.audit.stdout_sha256,file.proofs.fifo.stdout_sha256,file.proofs.latest.stdout_sha256].join(".");
}
export function downloadTrialJson(name,value){
  const a=document.createElement("a"), url=URL.createObjectURL(new Blob([JSON.stringify(value)+"\n"],{type:"application/json"}));
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function capturePolicyProofs(study,run,costUs,atNs,progress) {
  const proofs={};
  for (const policy of ["fifo","latest"]) {
    progress(policy);
    proofs[policy]=await sweepRequest("/api/frame-budget/race",{
      clock:study.clock,run,policy,cost_us:costUs,at_ns:atNs
    });
  }
  return proofs;
}

export function openPolicyTrace(file,policy,beat,load,cursorNs) {
  const {study,proofs}=file,proof=proofs[policy];
  try {
    sessionStorage.setItem("ecg.frame-budget.study.v1."+study.clock.stdout_sha256+"."+study.audit.stdout_sha256,JSON.stringify(study));
    sessionStorage.setItem("ecg.policy-trial.job."+proof.stdout_sha256,JSON.stringify(proof));
  } catch {throw Error("This tab could not retain the study and native receipt for the frame trace.");}
  const params=new URLSearchParams({run:file.run,policy,beat,load,raceCost:file.costUs,raceAt:file.atNs,
    traceNs:cursorNs,capture:study.clock.stdout_sha256,audit:study.audit.stdout_sha256,trialProof:proof.stdout_sha256});
  location.assign("/frame-budget?"+params+"#fb-lineage");
}

const policies = ["fifo","latest"];
const names = {fifo:"FIFO",latest:"Keep latest"};
const colors = {fifo:"#8ac6f1",latest:"#efb779"};
const svgNS = "http://www.w3.org/2000/svg";
const ms = ns => String(Number((ns/1e6).toFixed(6)));
const clamp = (n,a,b) => Math.max(a,Math.min(n,b));
const safeInteger = s => /^\d+$/.test(s) && Number.isSafeInteger(Number(s));
const labelChannel = c => c==="brain" ? "Cerebral bed" : "Aortic";
const svg = (tag,attrs,text) => {
  const n=document.createElementNS(svgNS,tag);
  for (const [k,v] of Object.entries(attrs)) n.setAttribute(k,String(v));
  if (text!==undefined) n.textContent=text;
  return n;
};
function niceMax(x) {
  if (x<=0) return 1;
  const magnitude=10**Math.floor(Math.log10(x));
  return ([1,2,5,10].find(i=>i*magnitude>=x)??10)*magnitude;
}
const tick = v => v!==0 && (Math.abs(v)<.0001 || Math.abs(v)>=1e7) ? v.toExponential(1) : String(Number(v.toPrecision(4)));
function policyCard(id) {
  const card=document.createElement("article");
  card.className="pt-policy";card.id="pt-"+id;card.dataset.policy=id;
  card.innerHTML='<header class="pt-policy-head"><h3></h3><output></output></header>';
  card.querySelector("h3").textContent=names[id];
  for (const [type,title,unit] of [["pressure","Peak matched-valve |Δ|","mmHg"],["age","Maximum source age","ms"]]) {
    const metric=document.createElement("div");
    metric.className="pt-metric";metric.dataset.metric=type;
    metric.innerHTML='<span></span><div><strong></strong> <small></small></div><p></p><button type="button"></button>';
    metric.querySelector("span").textContent=title;metric.querySelector("small").textContent=unit;
    const button=metric.querySelector("button");button.dataset.action=type;
    button.textContent=type==="pressure"?"Inspect pressure peak":"Inspect oldest frame";
    card.append(metric);
  }
  return card;
}
function heldCard(id) {
  const card=document.createElement("article");card.id="pt-held-"+id;card.className="pt-held-card";card.dataset.policy=id;
  card.innerHTML='<header class="pt-held-head"><h3></h3><strong></strong></header><dl class="pt-held-values"></dl><footer><span></span><button type="button" data-action="lineage">Trace this frame ↗</button></footer>';
  card.querySelector("h3").textContent=names[id];
  for(const [key,name] of [["age","Source age"],["aorta","Aortic pressure"],["brain","Cerebral bed"]]){
    const box=document.createElement("div");
    const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=name;dd.dataset.field=key;
    box.append(dt,dd);card.querySelector("dl").append(box);
  }
  return card;
}

// Both policies use the same axes. The shaded lower-left region contains
// combinations which satisfy both inclusive budgets.
function budgetPlot(node,report,channel,pressureLimit,ageLimit) {
  const width=Math.max(230,node.clientWidth),height=Math.max(165,node.clientHeight);
  const left=53,top=20,right=width-15,bottom=height-41;
  const facts=policies.map(id=>({id,x:report.policies[id].age.maxNs/1e6,
    y:report.policies[id].pressure[channel].peak?.absUnits/1e8}));
  const maxX=niceMax(Math.max(ageLimit/1e6,...facts.map(p=>p.x))*1.04),
    maxY=niceMax(Math.max(pressureLimit/1e8,...facts.map(p=>Number.isFinite(p.y)?p.y:0))*1.04);
  const x=v=>left+v/maxX*(right-left), y=v=>bottom-v/maxY*(bottom-top);
  const items=[];
  const add=(tag,attrs,t)=>items.push(svg(tag,attrs,t));
  add("rect",{x:left,y:y(pressureLimit/1e8),width:x(ageLimit/1e6)-left,height:bottom-y(pressureLimit/1e8),fill:"#284942"});
  for(let i=0;i<=4;i++){
    const vx=i*maxX/4,vy=i*maxY/4,xx=x(vx),yy=y(vy);
    add("line",{x1:left,x2:right,y1:yy,y2:yy,stroke:"#385158"});
    add("line",{x1:xx,x2:xx,y1:top,y2:bottom,stroke:"#385158"});
    add("text",{x:xx,y:bottom+15,"text-anchor":"middle"},tick(vx));
    add("text",{x:left-6,y:yy+3,"text-anchor":"end"},tick(vy));
  }
  add("line",{x1:x(ageLimit/1e6),x2:x(ageLimit/1e6),y1:top,y2:bottom,stroke:"#a4c8ba","stroke-dasharray":"3 4"});
  add("line",{x1:left,x2:right,y1:y(pressureLimit/1e8),y2:y(pressureLimit/1e8),stroke:"#a4c8ba","stroke-dasharray":"3 4"});
  add("text",{x:left,y:13,class:"pt-axis-title"},"Peak |Δ| (mmHg)");
  add("text",{x:(left+right)/2,y:height-6,"text-anchor":"middle",class:"pt-axis-title"},"Maximum source age (ms)");
  facts.forEach(({id,x:vx,y:vy},index)=>{
    if(!Number.isFinite(vy))return;
    const xx=x(vx),yy=y(vy),flip=xx>right-70;
    if(id==="fifo")add("circle",{cx:xx,cy:yy,r:4,fill:colors[id],stroke:"#102127"});
    else add("path",{d:`M${xx} ${yy-5} l5 5 -5 5 -5 -5 z`,fill:colors[id],stroke:"#102127"});
    const near=facts.every(p=>Number.isFinite(p.y) && Math.abs(x(p.x)-xx)<60 && Math.abs(y(p.y)-yy)<16);
    const yText=near&&index?clamp(yy+15,top+10,bottom-2):clamp(yy-7,top+8,bottom-4);
    const text=svg("text",{x:xx+(flip?-7:7),y:yText,"text-anchor":flip?"end":"start"},names[id]);
    text.style.fill=colors[id];items.push(text);
  });
  node.setAttribute("viewBox",`0 0 ${width} ${height}`);
  node.replaceChildren(...items);
}

function agePlot(node,report) {
  const width=Math.max(235,node.clientWidth),height=Math.max(140,node.clientHeight);
  const left=48,right=width-16,top=21,bottom=height-29;
  const {startNs,endNs}=report,range=Math.max(1,endNs-1-startNs);
  const maxY=niceMax(Math.max(...policies.map(id=>report.policies[id].age.maxNs))/1e6);
  const x=t=>left+(t-startNs)/range*(right-left), y=age=>bottom-(age/1e6)/maxY*(bottom-top);
  const items=[],add=(tag,attrs,t)=>items.push(svg(tag,attrs,t));
  add("text",{x:4,y:12,class:"pt-axis-title"},"Age (ms)");
  const ticks=width<490?2:4;
  for(let i=0;i<=ticks;i++) {
    const t=startNs+Math.round(i*range/ticks),px=x(t);
    add("line",{x1:px,x2:px,y1:top,y2:bottom,stroke:"#314b52"});
    add("text",{x:px,y:height-9,"text-anchor":i===0?"start":i===ticks?"end":"middle"},String(Number((t/1e6).toFixed(2)))+" ms");
  }
  for(let i=0;i<=2;i++){
    const value=maxY*i/2,yy=y(value*1e6);
    add("line",{x1:left,x2:right,y1:yy,y2:yy,stroke:"#385158"});
    add("text",{x:left-6,y:yy+3,"text-anchor":"end"},tick(value));
  }
  for(const id of policies) {
    const holds=report.policies[id].holds;
    let d="";
    for(const h of holds) {
      const a=Math.max(startNs,h.startNs),b=Math.min(endNs,h.endNs)-1;
      if(b<a)continue;
      const sample=h.sourceMs*1e6;
      d+=(d?" L":"M")+x(a)+" "+y(a-sample)+" L"+x(b)+" "+y(b-sample);
    }
    add("path",{d,fill:"none",stroke:colors[id],"stroke-dasharray":id==="latest"?"5 2":"none","stroke-width":1.8});
  }
  const marker=svg("line",{y1:top-4,y2:bottom,stroke:"#ecf4e9","stroke-width":1.4});
  items.push(marker);node.setAttribute("viewBox",`0 0 ${width} ${height}`);node.replaceChildren(...items);
  return {mark(ns){marker.setAttribute("x1",x(ns));marker.setAttribute("x2",x(ns));},
    fromX(px){return Math.round(startNs+clamp((px-left)/(right-left),0,1)*range);}};
}

export function createPolicyTrial(host,{onOpenCase,onSaveCase,onExport,onCapture,onArchive,onInspect,onChange}={}) {
  const el=k=>host.querySelector("#pt-"+k), card={},held={};
  const state={channel:"brain",pressureLimit:"0.3",ageLimitNs:60000000,cursorNs:null,beat:9,load:75};
  let trial,plot,boundaries=[],busy=false,live=false;
  for(const id of policies) {
    card[id]=policyCard(id);el("policies").append(card[id]);
    held[id]=heldCard(id);el("held").append(held[id]);
    for (const button of card[id].querySelectorAll("[data-action]")) button.onclick=()=>{
      const policy=trial.report.policies[id],pressure=button.dataset.action==="pressure";
      const peak=pressure?policy.pressure[state.channel].peak:policy.age;
      if(!peak)return;
      if (pressure) {state.beat=peak.beat;state.load=peak.load;}
      setCursor(pressure?peak.startNs:peak.cursorNs);
    };
    held[id].querySelector("button").onclick=()=>inspect(id,"lineage");
  }
  for(let b=1;b<=13;b++)el("beat").add(new Option(String(b),String(b)));
  const controls=()=>{
    el("open").disabled=el("archive").disabled=busy;
    el("save").disabled=el("export").disabled=!trial||busy;
    el("capture").disabled=!live||busy;
    el("capture").title=live?"Acquire the receiver and replay both policies on QNX.":"Connect the QNX guest to capture new evidence.";
    for(const n of el("work").querySelectorAll("button,input,select")) {
      if(n.closest("#pt-anatomy"))continue;
      n.disabled=busy||!trial;
    }
    if(trial && !busy) {
      for (const id of policies) card[id].querySelector('[data-action="pressure"]').disabled=!trial.report.policies[id].pressure[state.channel].peak;
      el("prev").disabled=!boundaries.some(t=>t<state.cursorNs);
      el("next").disabled=!boundaries.some(t=>t>state.cursorNs);
    }
  };
  const notify=()=>onChange?.({...state});
  function inspect(id,view){if(trial&&!busy)onInspect?.(id,state.beat,state.load,state.cursorNs,view);}
  function updateDecision(){
    if(!trial)return;
    const report=trial.report;
    const limit=pressureUnits(state.pressureLimit);
    const gate=policyTrialDecision(report,state.channel,limit,state.ageLimitNs);
    const outcome=gate.eligible.length===2?"both":gate.eligible[0]??"neither";
    el("verdict").dataset.result=outcome;
    el("verdict").textContent=({both:"Both policies",neither:"Neither policy",fifo:"FIFO only",latest:"Keep latest only"})[outcome];
    for(const id of policies) {
      const policy=report.policies[id],g=gate.policies[id],o=card[id].querySelector(".pt-policy-head output");
      o.dataset.pass=String(g.eligible);o.textContent=g.eligible?"Eligible":"Outside budget";
      const pressure=policy.pressure[state.channel],peak=pressure.peak;
      const p=card[id].querySelector('[data-metric="pressure"]'),a=card[id].querySelector('[data-metric="age"]');
      p.querySelector("strong").textContent=peak?formatPressure(peak.absUnits):"—";
      p.querySelector("p").textContent=(g.pressurePass?"Within limit":peak?"Pressure limit exceeded":"No comparable hold")+" · "+pressure.scoredCells+" / 26 scored";
      a.querySelector("strong").textContent=ms(policy.age.maxNs);
      a.querySelector("p").textContent=(g.agePass?"Within limit":"Age limit exceeded")+" · tag #"+policy.age.slot;
    }
    budgetPlot(el("budget-chart"),report,state.channel,limit,state.ageLimitNs);
  }
  function cursor(){
    if(!trial)return;
    const {cursorNs,beat,load}=state,at=trial.at(cursorNs,beat,load);
    if(document.activeElement!==el("cursor-input"))el("cursor-input").value=String(cursorNs);
    el("beat").value=String(beat);el("load").value=String(load);
    el("age-chart").setAttribute("aria-valuenow",String(cursorNs));
    el("age-chart").setAttribute("aria-valuetext",ms(cursorNs)+" milliseconds");plot?.mark(cursorNs);
    for(const id of policies){
      const lane=at[id],node=held[id];
      node.dataset.slot=lane.slot;node.dataset.sourceMs=lane.sourceMs;
      node.querySelector("strong").textContent="Tag #"+lane.slot+" · "+lane.sourceMs+" ms sample";
      node.querySelector('[data-field="age"]').textContent=ms(lane.ageNs)+" ms";
      node.querySelector('[data-field="aorta"]').textContent=formatPressure(lane.aortaUnits)+" mmHg";
      node.querySelector('[data-field="brain"]').textContent=formatPressure(lane.brainUnits)+" mmHg";
      node.querySelector("footer span").textContent=(lane.open?"Valve open":"Valve closed")+" · stdout line "+lane.lineNumber;
      node.querySelector("footer span").title=lane.text;
    }
    el("prev").disabled=busy||cursorNs===boundaries[0];el("next").disabled=busy||cursorNs===boundaries.at(-1);
  }
  function setCursor(ns,changed=true){
    if(!trial||!Number.isSafeInteger(ns))return;
    state.cursorNs=clamp(ns,trial.report.startNs,trial.report.endNs-1);cursor();if(changed)notify();
  }
  function setLoad(load,changed=true){
    load=Number(load);if(![75,145].includes(load))return;
    state.load=load;cursor();if(changed)notify();
  }
  function setBeat(beat,changed=true){
    beat=Number(beat);if(!Number.isInteger(beat)||beat<1||beat>13)return;
    state.beat=beat;cursor();if(changed)notify();
  }
  function update(next){
    trial=next;
    if(!trial){host.dataset.ready="false";el("work").hidden=true;controls();return;}
    const r=trial.report,peak=r.policies.latest.pressure[state.channel].peak;
    if(state.cursorNs===null)state.cursorNs=peak?.startNs??r.startNs;
    state.cursorNs=clamp(state.cursorNs,r.startNs,r.endNs-1);
    boundaries=[...new Set([r.startNs,r.endNs-1,...policies.flatMap(id=>r.policies[id].holds.map(h=>h.startNs))])].filter(t=>t>=r.startNs&&t<r.endNs).sort((a,b)=>a-b);
    el("work").hidden=false;host.dataset.ready="true";
    el("channel").value=state.channel;
    el("age-limit").value=String(state.ageLimitNs);el("pressure-limit").value=state.pressureLimit;
    const digests=el("digests");digests.replaceChildren();
    const links=[["Receiver clock",r.clockSha256],["Frame-budget audit",r.auditSha256]];
    for(const id of policies){ const p=r.policies[id];links.push([names[id]+" · caller "+p.callerPid+" → worker "+p.workerPid,p.proofSha256]); }
    links.push(["Retimed input · both policies",r.policies.fifo.inputSha256],["Observed input · both policies",r.policies.fifo.observedInputSha256]);
    for(const [name,value] of links){const dl=document.createElement("dl"),dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=name;dd.textContent=value;dl.append(dt,dd);digests.append(dl);}
    const graph=el("age-chart");graph.setAttribute("aria-valuemin",String(r.startNs));graph.setAttribute("aria-valuemax",String(r.endNs-1));
    plot=agePlot(graph,r);updateDecision();cursor();controls();
  }
  el("limits").onsubmit=ev=>{
    ev.preventDefault();if(!trial||busy)return;
    const input=el("pressure-limit"),age=el("age-limit");
    let units;
    try{units=pressureUnits(input.value);}catch{input.setCustomValidity("Enter a nonnegative mmHg value with up to eight decimal places.");input.reportValidity();return;}
    if(!safeInteger(age.value)){age.setCustomValidity("Enter a nonnegative whole number of nanoseconds within the supported range.");age.reportValidity();return;}
    state.pressureLimit=formatPressure(units);state.ageLimitNs=Number(age.value);input.value=state.pressureLimit;age.value=String(state.ageLimitNs);
    updateDecision();notify();
  };
  for(const id of ["pressure-limit","age-limit","cursor-input"])el(id).oninput=()=>el(id).setCustomValidity("");
  el("channel").onchange=()=>{state.channel=el("channel").value;if(trial){updateDecision();controls();notify();}};
  el("seek-form").onsubmit=ev=>{
    ev.preventDefault();if(!trial||busy)return;
    const input=el("cursor-input"),n=Number(input.value);
    if(!safeInteger(input.value) || n<trial.report.startNs || n>=trial.report.endNs){input.setCustomValidity("Choose a whole nanosecond inside the plotted coverage.");input.reportValidity();return;}
    setCursor(n);
  };

  el("beat").onchange=()=>setBeat(el("beat").value);
  el("load").onchange=()=>setLoad(el("load").value);
  el("prev").onclick=()=>setCursor(boundaries.findLast(t=>t<state.cursorNs));
  el("next").onclick=()=>setCursor(boundaries.find(t=>t>state.cursorNs));
  el("open-brain").onclick=()=>inspect("latest","section");el("open-heart").onclick=()=>inspect("latest","valve");
  const graph=el("age-chart");
  graph.onclick=ev=>{if(plot&&!busy)setCursor(plot.fromX(ev.clientX-graph.getBoundingClientRect().left));};
  graph.onkeydown=ev=>{
    if(!trial||busy)return;
    const n=state.cursorNs,step=ev.shiftKey?1:1e6;
    const dest={ArrowLeft:n-step,ArrowRight:n+step,Home:trial.report.startNs,End:trial.report.endNs-1};
    if(Object.hasOwn(dest,ev.key)){ev.preventDefault();setCursor(dest[ev.key]);}
  };
  el("open").onclick=()=>el("file").click();el("file").onchange=()=>{
    const file=el("file").files[0];el("file").value="";if(file)onOpenCase?.(file);
  };
  el("save").onclick=()=>onSaveCase?.();el("capture").onclick=()=>onCapture?.();
  el("export").onclick=()=>onExport?.();el("archive").onclick=()=>onArchive?.();
  new ResizeObserver(()=>{if(trial){plot=agePlot(graph,trial.report);plot.mark(state.cursorNs);updateDecision();}}).observe(graph);
  function restore(params){
    const ch=params.get("channel");if(["brain","aorta"].includes(ch))state.channel=ch;
    try{state.pressureLimit=formatPressure(pressureUnits(params.get("pressureLimit")??state.pressureLimit));}catch{}
    for(const key of ["ageLimitNs","cursorNs","beat","load"]){
      const text=params.get(key);if(text===null||!safeInteger(text))continue;
      const n=Number(text);if(key==="beat"&&(n<1||n>13)||key==="load"&&![75,145].includes(n))continue;
      state[key]=n;
    }
    if(trial)update(trial);
  }
  function setStatus(message,{busy:waiting=false,live:connected=false,error=false}={}){
    busy=waiting;live=connected;el("status").textContent=message;el("status").dataset.error=String(error);controls();
  }
  return {update,restore,link(params){for(const [k,v] of Object.entries(state))if(v!==null)params.set(k,String(v));},
    setCursor,setBeat,setLoad,setStatus,get state(){return {...state};}};
}
