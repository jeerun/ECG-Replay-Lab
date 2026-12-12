import {SWEEP_THRESHOLDS,SWEEP_HOLDS,ruleSweepCsv} from "./rule-sweep-data.js";
import {createSweepControl} from "./rule-sweep-control.js";
import {createSweepWitness} from "./rule-sweep-witness.js";
import {createSweepBudget} from "./rule-sweep-budget.js";
import {loadMapUrl} from "./studio-load-link.js";

const root=document.querySelector("#rule-sweep");
const el=name=>document.getElementById("sw-"+name);
const matrix=el("matrix"),canvas=el("slice");
const metrics={unequal:"Unequal samples",stops75:"75% load stops",stops145:"145% load stops"};
const dirNames={absolute:"Absolute |ΔP|",above:"Positive ΔP",below:"Negative ΔP"};
const palette=[[21,46,53],[34,81,86],[63,119,112],[120,167,133],[193,195,130],[244,206,133]];
const url=new URLSearchParams(location.search);
const requestedT=Number(url.get("threshold")),requestedH=Number(url.get("hold"));
const hasSelection=url.has("threshold") && url.has("hold") && url.get("hold")!=="" &&
  SWEEP_THRESHOLDS.includes(requestedT) && SWEEP_HOLDS.includes(requestedH);
let ti=hasSelection?SWEEP_THRESHOLDS.indexOf(requestedT):SWEEP_THRESHOLDS.indexOf(6);
let hi=hasSelection?SWEEP_HOLDS.indexOf(requestedH):SWEEP_HOLDS.indexOf(20);
let grid,file,cellButtons=[],lastReceiptThreshold,selectedButton;
const caseKey="ecg-regression-case-input-v1";
const returning=url.get("from")==="case";
let caseInput,restoredSweep;
if(returning){
  try{caseInput=JSON.parse(sessionStorage.getItem(caseKey));}catch{caseInput=null;}
}
const budget=createSweepBudget(document.getElementById("sweep-budget"),{
  initialLimit:url.get("limit"),
  onSelect:(threshold,hold)=>selectRule(SWEEP_THRESHOLDS.indexOf(threshold),SWEEP_HOLDS.indexOf(hold)),
  onReview(nominal,worst){
    let proof=witness.proofFor(worst);
    if(!proof && file===restoredSweep && caseInput?.witness){
      const rule=caseInput.witness.rule;
      if(rule?.direction===grid.direction && rule.thresholdMmhg===worst.thresholdMmhg && rule.holdMs===worst.holdMs)proof=caseInput.witness;
    }
    sessionStorage.setItem(caseKey,JSON.stringify({sweep:file,nominal,witness:proof}));
    location.assign("/regression-case?from=sweep");
  }
});
const witness=createSweepWitness(document.getElementById("sweep-witness"));
const cellAt=(t,h)=>grid.cells[t*SWEEP_HOLDS.length+h];
const fmt=value=>value.toLocaleString("en-US");

function setUrl(cell){
  const target=new URL(location.href);
  target.searchParams.set("threshold",cell.thresholdMmhg);
  target.searchParams.set("hold",cell.holdMs);
  target.searchParams.set("direction",grid.direction);
  if(target.searchParams.get("from")==="case" && file!==restoredSweep)target.searchParams.delete("from");
  if(target.href!==location.href)history.replaceState(history.state,"",target);
}

function color(value,high){
  const f=high?Math.max(0,Math.min(1,value/high))*(palette.length-1):0;
  const from=palette[Math.floor(f)],to=palette[Math.ceil(f)],part=f%1;
  const rgb=from.map((v,i)=>Math.round(v+(to[i]-v)*part));
  const lum=rgb.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
  return {background:"rgb("+rgb.join(",")+")",ink:.2126*lum[0]+.7152*lum[1]+.0722*lum[2]>.178?"#081418":"#f3f7ed"};
}

function buildMatrix(){
  const heading=matrix.tHead.insertRow();
  const corner=document.createElement("th");corner.scope="col";corner.setAttribute("aria-label","Threshold in millimetres of mercury");heading.append(corner);
  for(const hold of SWEEP_HOLDS){
    const th=document.createElement("th");th.scope="col";th.textContent=hold;
    th.setAttribute("aria-label",hold+" millisecond hold");heading.append(th);
  }
  const body=matrix.tBodies[0];
  for(const [t,threshold] of SWEEP_THRESHOLDS.entries()){
    const tr=body.insertRow(),th=document.createElement("th");th.scope="row";th.textContent=threshold;
    th.setAttribute("aria-label",threshold+" millimetres of mercury");tr.append(th);
    for(const [h,hold] of SWEEP_HOLDS.entries()){
      const box=tr.insertCell(),button=document.createElement("button");
      button.type="button";button.tabIndex=-1;box.setAttribute("role","gridcell");box.setAttribute("aria-selected","false");
      button.dataset.threshold=threshold;button.dataset.hold=hold;
      button.onclick=()=>selectRule(t,h);
      button.onkeydown=e=>{
        const lastT=SWEEP_THRESHOLDS.length-1,lastH=SWEEP_HOLDS.length-1;
        const target={ArrowLeft:[t,Math.max(0,h-1)],ArrowRight:[t,Math.min(lastH,h+1)],
          ArrowUp:[Math.max(0,t-1),h],ArrowDown:[Math.min(lastT,t+1),h],
          Home:[e.ctrlKey?0:t,0],End:[e.ctrlKey?lastT:t,lastH]}[e.key];
        if(target){e.preventDefault();selectRule(...target);selectedButton.focus();}
      };
      box.append(button);cellButtons.push(button);
    }
  }
}

function paintMatrix(){
  const key=el("metric").value;
  const high=Math.max(...grid.cells.map(c=>c[key]));
  el("scale-name").textContent=metrics[key];el("scale-high").textContent=fmt(high);
  for(const [i,c] of grid.cells.entries()){
    const b=cellButtons[i],v=c[key],tone=color(v,high);
    b.style.setProperty("--cell",tone.background);b.style.setProperty("--cell-ink",tone.ink);
    b.textContent=v;b.setAttribute("aria-label",c.thresholdMmhg+" mmHg, "+c.holdMs+" ms, "+v+" "+metrics[key].toLowerCase());
    b.title=c.thresholdMmhg+" mmHg · "+c.holdMs+" ms · "+fmt(v)+" "+metrics[key].toLowerCase();
  }
}

function drawSlice(){
  if(!grid || !canvas.clientWidth || !canvas.clientHeight)return;
  const row=grid.cells.slice(ti*SWEEP_HOLDS.length,(ti+1)*SWEEP_HOLDS.length);
  const max=Math.max(5,Math.ceil(Math.max(...row.map(c=>Math.max(c.stops75,c.stops145)))/5)*5);
  const width=canvas.clientWidth,height=canvas.clientHeight,ratio=Math.min(2,devicePixelRatio||1);
  if(canvas.width!==Math.round(width*ratio) || canvas.height!==Math.round(height*ratio)){
    canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
  }
  const ctx=canvas.getContext("2d");
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
  const left=27,right=12,top=11,bottom=19;
  const x=time=>left+time/80*(width-left-right),y=n=>height-bottom-n/max*(height-top-bottom);
  ctx.font="10px Consolas,monospace";ctx.textBaseline="middle";
  function line(px,py,qx,qy){ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(qx,qy);ctx.stroke();}
  ctx.setLineDash([]);ctx.lineWidth=1;
  for(const n of [0,Math.round(max/2),max]){
    ctx.strokeStyle="#385054";line(left,y(n),width-right,y(n));ctx.fillStyle="#b6c8bd";ctx.textAlign="right";ctx.fillText(n,left-4,y(n));
  }
  for(const time of [0,20,40,60,80]){
    ctx.strokeStyle="#263e46";line(x(time),top,x(time),height-bottom);
    ctx.fillStyle="#b6c8bd";ctx.textAlign=time===80?"right":time===0?"left":"center";ctx.fillText(time+(time===80?" ms":""),x(time),height-7);
  }
  const current=row[hi];ctx.setLineDash([2,3]);ctx.strokeStyle="#e8dfbc";line(x(current.holdMs),top,x(current.holdMs),height-bottom);
  for(const [key,ink,dash,radius] of [["stops75","#78d8c5",[],3.6],["stops145","#f5bc87",[5,3],2.5]]){
    ctx.beginPath();ctx.strokeStyle=ink;ctx.lineWidth=1.7;ctx.setLineDash(dash);
    row.forEach((c,i)=>i?ctx.lineTo(x(c.holdMs),y(c[key])):ctx.moveTo(x(c.holdMs),y(c[key])));ctx.stroke();ctx.setLineDash([]);
    ctx.fillStyle=ink;for(const c of row){ctx.beginPath();ctx.arc(x(c.holdMs),y(c[key]),c===current?radius:1.6,0,Math.PI*2);ctx.fill();}
  }
  canvas.setAttribute("aria-label","Stop counts across hold times at "+current.thresholdMmhg+" mmHg. At "+current.holdMs+" ms, "+current.stops75+" stops at 75% and "+current.stops145+" stops at 145%.");
}

function showReceipts(){
  if(lastReceiptThreshold===ti)return;
  lastReceiptThreshold=ti;
  const host=el("native-list");host.replaceChildren();
  for(const [index,load] of [75,145].entries()){
    const proof=file.proofs[2*ti+index],r=proof.receipt;
    const row=document.createElement("div"),title=document.createElement("strong"),times=document.createElement("small"),fingerprint=document.createElement("small");
    row.className="native-row";title.textContent=load+"% · "+proof.rule.thresholdMmhg+" mmHg · zero hold";
    times.textContent="PID "+r.caller_pid+" → "+r.worker_pid+" · "+(r.roundtrip_ns/1e6).toFixed(3)+" ms round trip";
    fingerprint.textContent="Pressure pair FNV-1a · "+proof.pair_fnv64;
    row.append(title,times,fingerprint);host.append(row);
  }
}

function selectRule(t,h){
  if(!grid || t<0 || h<0 || t>=SWEEP_THRESHOLDS.length || h>=SWEEP_HOLDS.length)return;
  if(selectedButton){
    selectedButton.tabIndex=-1;selectedButton.parentElement.setAttribute("aria-selected","false");
    matrix.tHead.rows[0].cells[hi+1].classList.remove("marked");matrix.tBodies[0].rows[ti].cells[0].classList.remove("marked");
  }
  el("link-note").hidden=true;
  ti=t;hi=h;
  const cell=cellAt(t,h),first=cell.firstDifference;
  selectedButton=cellButtons[t*SWEEP_HOLDS.length+h];selectedButton.tabIndex=0;
  selectedButton.parentElement.setAttribute("aria-selected","true");
  matrix.tHead.rows[0].cells[h+1].classList.add("marked");matrix.tBodies[0].rows[t].cells[0].classList.add("marked");
  el("threshold").textContent=cell.thresholdMmhg;el("hold").textContent=cell.holdMs;
  for(const key of ["stops75","stops145","unequal"])el(key).textContent=fmt(cell[key]);
  el("selected-direction").textContent=dirNames[grid.direction];el("slice-label").textContent=cell.thresholdMmhg+" mmHg";
  el("first").textContent=first?"Beat "+first.beat+" · "+first.timeMs+" ms":"No unequal samples";
  const rule={direction:grid.direction,thresholdMmhg:cell.thresholdMmhg,holdMs:cell.holdMs};
  el("map").href=loadMapUrl(first?.mask===2?145:75,first?.beat??1,first?.timeMs??0,rule);
  el("map").textContent="Open beat map ↗";el("map").hidden=false;
  root.dataset.threshold=cell.thresholdMmhg;root.dataset.hold=cell.holdMs;root.dataset.direction=grid.direction;
  drawSlice();showReceipts();budget.setCell(grid,cell);witness.setCell(grid,file,cell);setUrl(cell);
}

el("metric").onchange=()=>{if(grid)paintMatrix();};
el("csv").onclick=()=>{
  if(!grid)return;
  const src=URL.createObjectURL(new Blob([ruleSweepCsv(grid)],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=src;a.download="qnx-rule-sensitivity-"+grid.direction+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(src),30000);
};
new ResizeObserver(drawSlice).observe(canvas);
createSweepControl(document.getElementById("sweep-proof"),{caseReturn:returning?{input:caseInput}:null,onGrid:(newGrid,newFile)=>{
  if(newFile===caseInput?.sweep)restoredSweep=newFile;
  grid=newGrid;file=newFile;lastReceiptThreshold=undefined;
  const initial=!cellButtons.length;
  if(initial)buildMatrix();
  paintMatrix();selectRule(ti,hi);
  el("metric").disabled=false;el("csv").disabled=false;el("pending").hidden=true;
  if(initial && (url.has("threshold") || url.has("hold")) && !hasSelection){
    el("link-note").textContent="The linked rule is outside the sampled grid. Showing 6 mmHg and 20 ms.";
    el("link-note").hidden=false;
  }
  root.dataset.ready="true";
}});
