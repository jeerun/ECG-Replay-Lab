// The display clock determines which verified pose reaches each screen.
// Read the projected free edge from the same membrane meshes as the viewer.
// This is an engineering check of a synthetic display, not a valve measurement.
import * as THREE from "./three.module.js";
import {aorticOpening,leafletAssembly} from "./pump-heart.js";
import {cuspShape} from "./continuity-valve.js";
import {motionHash as motionId} from "./motion-data.js";
import {displayImpact} from "./continuity-data.js";

function signedArea(points){
  let sum=0;
  for(let i=0,j=points.length-1;i<points.length;j=i++)
    sum+=points[j][0]*points[i][1]-points[j][1]*points[i][0];
  return sum/2;
}
function membrane(){
  const origin=new THREE.Vector3(),up=new THREE.Vector3(0,1,0),axis=new THREE.Vector3(0,0,1);
  const shell=leafletAssembly(origin,axis,up,3,.108,.104,true,cuspShape);
  const leaves=shell.group.children[0].children.filter(m=>m.geometry.hasAttribute("uv")&&m.geometry.hasAttribute("color"));
  // Exclude only the duplicate point at each of the three commissures.
  const sections=leaves.map(({geometry:g})=>{
    const {position:p,uv}=g.attributes;
    const free=[],hinge=[];
    for(let i=0;i<p.count;i++)if(uv.getX(i)!==1){
      if(uv.getY(i)===0)free.push(i);
      if(uv.getY(i)===1)hinge.push(i);
    }
    return {free,hinge,p};
  });
  const path=key=>sections.flatMap(o=>o[key].map(i=>[o.p.getX(i),o.p.getY(i)]));
  return {project(rate){
    shell.update(aorticOpening({aortic_open:rate>0,aortic_ml_s:rate/100}));
    const free=path("free"),hinge=path("hinge");
    const fraction=Math.abs(signedArea(free)/signedArea(hinge));
    if(free.length!==126||!Number.isFinite(fraction)||fraction>1)throw Error("Inconsistent projected valve geometry.");
    return {free,hinge,bp:Math.round(fraction*10000)};
  },dispose(){
    shell.group.traverse(m=>{if(m.isMesh){m.geometry.dispose();m.material.dispose();}});
  }};
}

export function valveStudy(display,run,batch){
  if(!display.runs.includes(run))throw Error("Unknown display run.");
  const {segments,begin,end}=displayImpact(run),shapes=new Map(),model=membrane();
  const sample=f=>{
    if(!display.rows[f.seq].every((x,i)=>x===f.samples[i]&&x===batch.rows[f.seq][i]))
      throw Error("Display inputs do not match the motion batch.");
    const tx=batch.poses[f.seq].H;
    if(!shapes.has(tx.rate))shapes.set(tx.rate,model.project(tx.rate));
    return {frame:f,tx,shape:shapes.get(tx.rate),open:tx.rate>0};
  };
  let split=0,count=0,peak=0;
  const rows=[];
  try{
    for(const {ns,until,a,b} of segments){
      const pulse=sample(a),poll=sample(b);
      const different=pulse.open!==poll.open,delta=Math.abs(pulse.tx.rate-poll.tx.rate);
      if(different){split+=until-ns;count++;}
      const prev=rows[peak];
      if(!prev||Number(different)>Number(prev.different)||different===prev.different&&delta>prev.delta)peak=rows.length;
      rows.push({ns,until,pulse,poll,different,delta});
    }
  }finally{model.dispose();}
  if(!rows.length)throw Error("No valid display interval.");
  return {display,batch,run,begin,end,rows,peak,count,split};
}

export function valveCheck(test,limit=0){
  if(!Number.isSafeInteger(limit)||limit<0||limit>10000000)throw Error("Use a budget from 0 to 10000000 microseconds.");
  const {display,batch,run,begin,end,rows,peak,count,split}=test;
  const shot=rows[peak];
  const evidence=({frame,tx,shape,open})=>({frame:frame.seq,display_line:frame.line,
    motion_line:tx.line,kernel_send_line:tx.trace.start.line,worker_pid:tx.w.pid,
    open,rate_centi_ml_s:tx.rate,projected_open_basis_points:shape.bp});
  return {schema:"ecg-valve-display/v1",recording:display.recording,display_sha256:display.identity,
    motion_sha256:batch.identity,case:run.name,start_ns:begin,end_ns:end,intervals:rows.length,
    disagreement_intervals:count,disagreement_ns:split,budget_us:limit,pass:split<=limit*1000,
    selected_ns:shot.ns,pulse:evidence(shot.pulse),poll:evidence(shot.poll)};
}
export function valveCSV(test){
  const pair=({frame,tx,shape,open})=>[frame.seq,frame.line,tx.line,tx.trace.start.line,tx.rate,+open,shape.bp];
  const side=k=>["frame","display_line","tx_line","send_line","centi_ml_s","open","projected_bp"].map(x=>k+"_"+x);
  return [["start_ns","end_ns","duration_ns","different",...side("pulse"),...side("poll")],
    ...test.rows.map(r=>[r.ns,r.until,r.until-r.ns,+r.different,...pair(r.pulse),...pair(r.poll)])]
    .map(row=>row.join(",")).join("\n")+"\n";
}
export function valveJUnit(report){
  const {pass,disagreement_ns:split,budget_us:limit,pulse,poll}=report;
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="qnx.display.valve" tests="1" failures="${+!pass}" errors="0">
  <testcase classname="QNX.Display" name="valve states within ${limit} us">${pass?"":
    `<failure message="Displayed valve states differed for ${split} ns">Pulse frame ${pulse.frame}, display line ${pulse.display_line}. Poll frame ${poll.frame}, display line ${poll.display_line}. Inspect ${report.selected_ns} ns.</failure>`}</testcase>
  <system-out>Display ${report.display_sha256}, case ${report.case}. Motion ${report.motion_sha256}. Synthetic samples, last delivered frame held.</system-out>
</testsuite>
`;
}

const $=id=>document.getElementById("mv-v-"+id);
const time=ns=>(ns/1e6).toFixed(3)+" ms";
const title={pulse:"QNX pulse",poll:"1 s poll"};
const layout=`<dialog id="mv-v-audit" class="mv-modal" aria-labelledby="mv-v-title">
<div class="mv-modal-title">
  <div><span id="mv-v-tag"></span><h2 id="mv-v-title">Valve display check</h2></div>
  <button id="mv-v-close" type="button">Close</button>
</div>
<div id="mv-v-body">
  <div class="mv-v-status">
    <div><strong id="mv-v-total"></strong><p id="mv-v-count"></p></div>
    <div><label for="mv-v-limit">Budget (µs)</label>
    <input id="mv-v-limit" type="number" inputmode="numeric" min="0" max="10000000" step="1" value="0" required>
    <b id="mv-v-verdict" role="status"></b></div>
  </div>
  <canvas id="mv-v-chart" width="1512" height="310" role="img" aria-label="Last delivered aortic flow on each path from the exit to the second standby"></canvas>
  <div class="mv-v-slider">
    <button type="button" id="mv-v-peak">Peak gap</button>
    <input id="mv-v-select" type="range" aria-label="Select a receipt interval" min="0" step="1">
    <output for="mv-v-select" id="mv-v-time"></output>
  </div>
  <div id="mv-v-pair">${Object.entries(title).map(([id,name])=>`<div>
    <canvas id="mv-v-${id}" aria-hidden="true" width="224" height="224"></canvas>
    <div><b>${name}</b> <span id="mv-v-${id}-seq"></span>
      <strong id="mv-v-${id}-state"></strong>
      <span id="mv-v-${id}-rate"></span>
      <small id="mv-v-${id}-source"></small>
    </div>
  </div>`).join("")}</div>
  <p id="mv-v-info">Amber marks intervals where the screens disagree on open vs closed. The clock uses recorded QNX arrivals. Percentages show the free-edge opening projected onto the simulated valve ring.</p>
  <div id="mv-v-files">
    <button type="button" id="mv-v-csv">CSV</button>
    <button type="button" id="mv-v-xml">JUnit</button>
    <button type="button" id="mv-v-json">JSON</button>
    <button type="button" id="mv-v-jump" class="primary">Compare in 3D</button>
  </div>
  <details id="mv-v-evidence"><summary>Selected receipts and CLI</summary><pre id="mv-v-source"></pre></details>
</div></dialog>`;

function edge(canvas,shape){
  const c=canvas.getContext("2d"),w=canvas.width,h=canvas.height;
  c.clearRect(0,0,w,h);c.save();c.translate(w/2,h/2);c.scale(935,-935);c.rotate(-.56);
  const trace=points=>{
    c.beginPath();
    for(const [x,y] of points)c.lineTo(x,y);
    c.closePath();
  };
  trace(shape.hinge);
  const g=c.createRadialGradient(.013,.015,.019,0,0,.108);
  g.addColorStop(0,"#efc897");g.addColorStop(.8,"#bd795c");g.addColorStop(1,"#783c36");
  c.fillStyle=g;c.fill();c.lineWidth=.0035;c.strokeStyle="#ea9672";c.stroke();
  for(let j=0;j<3;j++){
    const a=shape.hinge[j*42],b=shape.free[j*42];
    c.beginPath();c.moveTo(...a);c.quadraticCurveTo(.66*a[0]+.16*a[1],.66*a[1]-.16*a[0],...b);
    c.strokeStyle="#623632";c.lineWidth=.0026;c.stroke();
  }
  trace(shape.free);c.fillStyle="#261717";c.fill();c.strokeStyle="#8b4a3f";c.lineWidth=.003;c.stroke();
  c.restore();
}

// The cursor is at the left edge of the selected half-open interval.
function graph(test,row){
  const canvas=$("chart"),c=canvas.getContext("2d");
  const narrow=canvas.clientWidth<500,w=Math.max(270,Math.round(canvas.clientWidth)),h=narrow?142:155;
  if(canvas.width!==w*2||canvas.height!==h*2){canvas.width=w*2;canvas.height=h*2;}
  c.setTransform(2,0,0,2,0,0);c.clearRect(0,0,w,h);
  const x0=narrow?69:104,dx=w-x0-14,x=ns=>x0+dx*(ns-test.begin)/(test.end-test.begin);
  c.fillStyle="#0a1923";c.fillRect(0,0,w,h);
  c.fillStyle="#f6a35225";
  for(const r of test.rows)if(r.different)c.fillRect(x(r.ns),9,x(r.until)-x(r.ns),h-34);
  c.lineWidth=1;c.strokeStyle="#26404f";
  for(let i=0;i<=8;i++){
    const u=x0+i*dx/8;c.beginPath();c.moveTo(u,10);c.lineTo(u,h-25);c.stroke();
  }
  for(const [k,label] of Object.entries(title)){
    const first=k==="pulse",y0=first?h/2-12:h-26,y=rate=>y0-(h/2-31)*rate/42000;
    const color=first?"#85edd3":"#95bff8";
    c.fillStyle=color;c.textAlign="left";c.font=(narrow?"11px":"13px")+" system-ui";
    c.fillText(label,6,y0-15);
    c.fillStyle="#90aebb";c.font=(narrow?"9.5px":"11px")+" system-ui";c.fillText("0–420 mL/s",6,y0);
    c.strokeStyle="#405866";c.lineWidth=1;c.beginPath();c.moveTo(x0,y0);c.lineTo(x(test.end),y0);c.stroke();
    c.beginPath();
    for(const r of test.rows){
      c.lineTo(x(r.ns),y(r[k].tx.rate));c.lineTo(x(r.until),y(r[k].tx.rate));
    }
    c.strokeStyle=color;c.lineWidth=2;c.stroke();
    c.lineTo(x(test.end),y0);c.lineTo(x0,y0);c.closePath();c.fillStyle=color+"18";c.fill();
    c.beginPath();c.arc(x(row.ns),y(row[k].tx.rate),4.5,0,Math.PI*2);
    c.fillStyle=color;c.fill();c.strokeStyle="#07181f";c.stroke();
  }
  c.lineWidth=1;c.strokeStyle="#eafaff";
  c.beginPath();c.moveTo(x(row.ns),9);c.lineTo(x(row.ns),h-19);c.stroke();
  c.fillStyle="#b9d1db";c.font="11px system-ui";c.textAlign="left";c.fillText("Exit",x0,h-6);
  c.textAlign="right";c.fillText("+"+time(test.end-test.begin),w-12,h-6);
  return u=>test.begin+(test.end-test.begin)*(u-x0)/dx;
}

export function mountValveAudit({download,compare,pause}){
  document.getElementById("ct-shell").insertAdjacentHTML("beforeend",layout);
  let test,row,nsAt,canPair;
  const modal=$("audit"),chart=$("chart"),cursor=$("select"),limit=$("limit");
  const put=(id,t)=>$(id).textContent=t;
  function budget(){
    const us=limit.valueAsNumber;
    const ok=limit.validity.valid&&Number.isSafeInteger(us);
    const check=ok?valveCheck(test,us):null;
    const verdict=check?check.pass?"PASS":"FAIL":"—";
    put("verdict",verdict);$("verdict").dataset.result=verdict;
    $("xml").disabled=$("json").disabled=!ok;
    return check;
  }
  function select(i){
    cursor.value=String(i);row=test.rows[i];
    nsAt=graph(test,row);
    put("time","+"+time(row.ns-test.begin));
    cursor.setAttribute("aria-valuetext",time(row.ns-test.begin)+" after exit. Pulse "+row.pulse.frame.seq+", poll "+row.poll.frame.seq);
    const {display,batch,run}=test;
    const args=(display.bundled?" --recording "+display.recording:" --display display.json")+
      (batch.identity===motionId?"":" --motion qnx-motion.json");
    const source=["Display interval ["+row.ns+", "+row.until+") ns after the QNX run epoch."];
    for(const k of Object.keys(title)){
      const {tx,frame,open,shape}=row[k];edge($(k),shape);
      put(k+"-seq","#"+frame.seq);put(k+"-state",open?"Open · "+(shape.bp/100).toFixed(2)+"%":"Closed · 0%");
      put(k+"-rate",(tx.rate/100).toFixed(2)+" mL/s");
      put(k+"-source","Display L"+frame.line+" · TX L"+tx.line);
      source.push("",title[k],"L"+frame.line+"  "+run.lines[frame.line-1],"L"+tx.line+"  "+batch.lines[tx.line-1],
        "L"+tx.trace.start.line+"  "+tx.trace.start.raw);
    }
    source.push("","The independent recordings share an input table and frame index. The time axis uses display receipts only.",
      "Display SHA-256  "+display.identity,"Motion SHA-256   "+batch.identity,
      "","node tools/check_valve_delivery.mjs"+args+" --case "+run.name+" --budget-us "+(budget()?.budget_us??0));
    put("source",source.join("\n"));
    $("jump").disabled=!canPair;
  }
  const pointer=e=>{
    if(e.buttons!==1&&e.type!=="pointerdown")return;
    const ns=nsAt(e.clientX-chart.getBoundingClientRect().left);
    const choice=test.rows.findIndex(r=>ns<r.until);
    select(choice<0?test.rows.length-1:choice);
  };
  chart.onpointerdown=e=>{if(e.button===0){chart.setPointerCapture(e.pointerId);pointer(e);}};
  chart.onpointermove=e=>{if(chart.hasPointerCapture(e.pointerId))pointer(e);};
  new ResizeObserver(()=>{if(modal.open&&row)nsAt=graph(test,row);}).observe(chart);
  cursor.oninput=()=>select(+cursor.value);
  limit.oninput=()=>select(+cursor.value);
  $("close").onclick=()=>modal.close();
  $("peak").onclick=()=>select(test.peak);
  $("jump").onclick=()=>{modal.close();compare(row.ns);};
  $("csv").onclick=()=>download(valveCSV(test),"valve-intervals.csv","text/csv");
  $("xml").onclick=()=>download(valveJUnit(budget()),"valve-check.xml","application/xml");
  $("json").onclick=()=>download(JSON.stringify(budget(),null,2)+"\n","valve-check.json","application/json");
  return (display,run,batch,hasGap)=>{
    pause();canPair=hasGap;
    test=valveStudy(display,run,batch);
    const origin=display.bundled&&batch.identity===motionId?"Recording "+display.recording:"Local · unverified origin";
    put("tag",origin+" · QNX 8.0 · exit after #"+run.last);
    put("total",time(test.split)+" of mismatch");
    put("count",test.count+" of "+test.rows.length+" intervals show different valve states");
    $("peak").textContent=test.count?"Peak gap":"First interval";
    $("evidence").open=false;limit.value="0";cursor.max=String(test.rows.length-1);
    modal.showModal();$("body").scrollTop=0;select(test.peak);
  };
}
