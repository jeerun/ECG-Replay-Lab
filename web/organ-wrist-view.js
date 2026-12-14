// Three independent cameras follow a single selected monitor publication.
import {watchdogView} from "./organ-watchdog.js";
import {ipcView} from "./organ-monitor-view.js";
import {createStudioScene} from "./studio-scene.js";
import {bodyLayers,animatedLungs} from "./organ-body-layers.js";
import {manikinLayers,manikinMeshes} from "./organ-manikin.js";
import {strict} from "./organ-sensor-policy.js";
import {bodyFrame} from "./organ-body-data.js";
import {probes,human,reference,observe,reasonLabels,sensorParams} from "./organ-sensor-data.js";
import {packetLocation} from "./organ-sensor-diagnostics.js";
import {wristFile,wristSample,wristTime,wristBuild,repairs,wristKit,verifyWrist,breakAt,from,until,period,step} from "./organ-wrist-data.js";

const $=id=>document.getElementById("wr-"+id);
const put=(id,value)=>{if($(id).textContent!==String(value))$(id).textContent=value;};
const pressed=(id,on)=>$(id).setAttribute("aria-pressed",String(on));
const msLabel=ms=>ms.toLocaleString("en-US")+" ms";
const icon=id=>`<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const names=["Brain","Aorta","L lung","R lung","Wrist","Ankle"];
const vital=(k,title)=>`<div class="wr-vital" style="--ink:${probes[k].color}">
  <span>${title}</span><b id="wr-v${k}"></b><small>${probes[k].units}</small>
  <canvas id="wr-p${k}" aria-hidden="true"></canvas></div>`;
const camera=(id,name,tools,signals)=>`<section class="wr-panel" id="wr-${id}-panel">
  <div class="wr-lens"><strong>${name}</strong>${tools}</div>
  <div class="wr-projection"><div class="wr-cam" id="wr-${id}"></div>
    ${id==="wrist"?'<span id="wr-band-id"></span>':""}
    <span class="wr-loading" id="wr-${id}-status">Loading anatomy…</span></div>
  <div class="wr-signals">${signals}</div>
</section>`;

const layout=`<dialog id="wr-screen" aria-labelledby="wr-title">
  <div class="wr-stage">
    <div class="wr-head">
      <button id="wr-close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>Sensor lab</button>
      <div class="wr-heading"><h2 id="wr-title" tabindex="-1" autofocus>Wrist replay</h2><span>QNX 8.0 · Recorded IPC</span></div>
      <div class="sn-mode" role="group" aria-label="Wrist packet stream">
        <button id="wr-faults">Fault injection</button><button id="wr-clean">Clean control</button>
      </div>
      <div class="wr-tools">
        <button id="wr-reset" class="icon" title="Reset cameras" aria-label="Reset cameras">${icon("reset")}</button>
        <button id="wr-share" class="icon" title="Copy link to publication" aria-label="Copy link to publication">${icon("link")}</button>
        <button id="wr-compare" class="primary" disabled><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></svg>Compare C tests</button>
      </div>
    </div>
    <div class="wr-panels">
      ${camera("chest","Heart & lungs",'<span>4 / 20 ms</span>',vital(1,"Aorta")+vital(2,"Left lung"))}
      ${camera("brain","Brain",`<select id="wr-plane" aria-label="Brain section">
        <option value="coronal">Coronal</option><option value="axial">Axial</option>
        <option value="sagittal">Sagittal</option><option value="surface">Surface</option>
        </select>`,vital(0,"Cerebral"))}
      ${camera("wrist","Virtual band",'<button id="wr-flight" title="Follow the packet from the heart to the virtual wrist">Follow signal <span>↗</span></button>',vital(4,"Loopback · 12 ms"))}
    </div>
    <section class="wr-inspector" aria-label="Packet decision">
      <div class="wr-finding">
        <small id="wr-event"></small>
        <strong id="wr-reason"></strong>
        <span id="wr-values"></span>
      </div>
      <div class="wr-numbers">
        <div><span>Expected</span><b id="wr-expected"></b></div>
        <div><span>Received</span><button id="wr-received" title="Open sequence in packet trace"></button></div>
        <div><span>Sequence lag</span><b id="wr-lag"></b> ms</div>
      </div>
      <div class="wr-reply">
        <div><button id="wr-ipc" title="Inspect QNX message passing">QNX IPC ↗</button><span>MsgReply · Error masks</span></div>
        <div id="wr-masks">${names.map((s,i)=>`<div><span>${s}</span><b id="wr-m${i}"></b></div>`).join("")}</div>
      </div>
    </section>
    <div class="wr-transport">
      <div class="wr-play">
        <button class="primary" id="wr-play" aria-label="Play">${icon("play")}</button>
        <select id="wr-speed" aria-label="Replay speed"><option value=".125">⅛×</option><option value=".25" selected>¼×</option><option value=".5">½×</option><option value="1">1×</option></select>
        <button id="wr-prev" class="icon" aria-label="Previous publication">${icon("step")}</button>
        <output id="wr-clock" for="wr-time"></output>
        <button id="wr-next" class="icon" aria-label="Next publication">${icon("step")}</button>
      </div>
      <div class="wr-timeline">
        <input type="range" id="wr-time" min="${from}" max="${until-step}" step="${step}" aria-label="Wrist publication">
        <div><button id="wr-start">2,520 ms</button><button id="wr-break">3,360 ms</button><button id="wr-end">4,188 ms</button></div>
      </div>
      <button id="wr-match"></button>
      <button id="wr-trace">Open packet ↗</button>
    </div>
    <div class="wr-foot"><span id="wr-proof" role="status">Verifying Windows and QNX builds…</span>
      <a id="wr-links">Compare all signals · SpO₂ ↗</a><span>Synthetic signals · 140 publications</span></div>
    <div id="wr-note" role="status" hidden></div>
  </div>
  <dialog id="wr-tests" aria-labelledby="wr-test-name">
    <div class="wr-test-head"><div><h2 id="wr-test-name">Compare C tests</h2><span id="wr-case"></span></div>
      <button id="wr-back" autofocus>Back to replay</button></div>
    <div class="wr-test-body">
      <div class="wr-fix"><div><p>Toggle the three highlighted C lines to catch every mutation.</p>
        <strong role="status" id="wr-result"></strong></div><button id="wr-undo">Reset</button></div>
      <div class="wr-builds" id="wr-builds"></div>
      <details id="wr-logs"><summary>Windows and QNX output</summary>
        <div id="wr-log-grid"></div></details>
      <p id="wr-scope"></p>
    </div>
    <div class="wr-test-foot"><span id="wr-download-status" role="status"></span>
      <button id="wr-kit" class="primary">${icon("down")}Save C tests &amp; JUnit</button></div>
  </dialog>
</dialog>`;

function makeCameras(){
  const rigs=["chest","brain","wrist"].map(id=>{
    const el=$(id),wrist=id==="wrist",brain=id==="brain";
    const scene=createStudioScene(el,{
      layers:wrist?manikinLayers(null):bodyLayers(null),
      loadOverview:wrist?manikinMeshes:brain?undefined:animatedLungs
    });
    const status=$(id+"-status");
    el.querySelector("canvas").setAttribute("aria-label",el.closest(".wr-panel").querySelector("strong").textContent+
      ". Drag to orbit, plus or minus to zoom, zero to reset.");
    function ready(){
      const {anatomy,overview,section}=el.dataset;
      const failed=anatomy==="error"||overview==="unavailable"||section==="error";
      const sectionReady=!brain||$("plane").value==="surface"||section==="ready";
      const ok=["ready","fallback"].includes(anatomy)&&(brain||overview==="ready")&&sectionReady;
      status.hidden=ok;
      status.textContent=failed?"View unavailable. Packet checks still work.":"Loading anatomy…";
      el.dataset.state=ok?"ready":failed?"error":"loading";
    }
    const check=new MutationObserver(ready);
    check.observe(el,{attributes:true,attributeFilter:["data-anatomy","data-overview","data-section"]});
    function reset(){
      const axis=$("plane").value;
      if(brain&&axis!=="surface")scene.setSection({axis,offset:axis==="coronal"?6:0},{animate:false,refocus:true});
      else scene.setView(id,{animate:false});
      ready();
    }
    el.addEventListener("keydown",e=>{
      if(e.key!=="0")return;
      e.preventDefault();e.stopPropagation();reset();
    },true);
    if(brain)$("plane").onchange=reset;
    reset();
    return {scene,reset};
  });
  $("reset").onclick=()=>{for(const r of rigs)r.reset();};
  return frame=>{for(const r of rigs)r.scene.update(frame);};
}

function graphSeries(tables){
  const cache=new Map();
  return ({ms,mode,packets})=>{
    for(const k of [1,2,0,4]){
      const key=mode+k,c=$("p"+k),p=probes[k],packet=packets[k];
      const formatted=human(packet.seen.q);
      put("v"+k,formatted);
      const readout=c.parentNode;
      readout.classList.toggle("wr-flag",packet.bad);
      readout.title=packet.bad?"Received "+formatted+". Expected "+human(packet.expected.q)+". "+
        reasonLabels(packet.mask).join(", "):"Matches the recorded reference.";
      if(!cache.has(key)){
        const data=[];
        for(let t=from;t<until;t+=4){
          const expected=reference(tables,t,k),seen=observe(tables,t,mode,k,expected);
          data.push([expected.q,seen.q]);
        }
        const flat=data.flat(),lo=Math.min(...flat),range=Math.max(...flat)-lo||1;
        cache.set(key,data.map(row=>row.map(q=>.88-.76*(q-lo)/range)));
      }
      const rows=cache.get(key),dpr=Math.min(2,window.devicePixelRatio||1);
      const w=Math.round(c.clientWidth*dpr),h=Math.round(c.clientHeight*dpr);
      if(!w||!h)continue;
      if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
      const ctx=c.getContext("2d"),x=i=>i*(w-1)/(rows.length-1),now=(ms-from)/4;
      ctx.clearRect(0,0,w,h);
      ctx.fillStyle="#05141e";ctx.fillRect(0,0,w,h);
      if(mode==="faults"&&k===4){
        ctx.fillStyle="#e9854925";ctx.fillRect(w/2,0,w/2,h);
      }
      ctx.fillStyle="#30607845";
      for(let j=1;j<6;j++)ctx.fillRect(w*j/6,0,1,h);
      for(let j=1;j<4;j++)ctx.fillRect(0,h*j/4,w,1);
      const line=(which,color,dash)=>{
        ctx.beginPath();
        for(const [i,row] of rows.entries())ctx.lineTo(x(i),h*row[which]);
        ctx.strokeStyle=color;ctx.lineWidth=1.35*dpr;ctx.setLineDash(dash);ctx.stroke();
      };
      if(k===2&&mode==="faults")line(0,"#aac4d5",[2*dpr,2*dpr]);
      line(1,p.color,[]);
      ctx.fillStyle="#aac6d5";ctx.fillRect(x(now),0,dpr,h);
      ctx.beginPath();ctx.arc(x(now),h*rows[now][1],2.9*dpr,0,Math.PI*2);
      ctx.fillStyle=p.color;ctx.fill();
    }
  };
}

function showTests(tables,sample,verified,choice,select){
  const builds=[choice,strict].map(bits=>wristBuild(tables,sample,verified,bits));
  const edited=choice!==verified.fitted;
  put("case",msLabel(sample.ms)+" · "+(sample.mode==="faults"?"Fault injection":"Clean control")+
    " · Received "+sample.seen.seq+" / Expected "+sample.expected.seq);
  $("builds").replaceChildren();$("log-grid").replaceChildren();
  for(const [i,build] of builds.entries()){
    const {source,receipt:r,missed,log}=build,node=document.createElement("section");
    const heading=i?"All fields":edited?"Your guard":"Fit this replay";
    const flags=source.split("\n").map((line,j)=>[line,j+1]).filter(([s])=>s.startsWith("#define CHECK_"));
    const errors=repairs.filter(r=>missed.includes(r.id)).map(r=>r.label.toLowerCase().replace("pid","PID"));
    const status=errors.length?"Missed "+errors.join(", "):"All eight cases pass";
    const code=flags.map(([s,line],j)=>{
      const bit=2<<j,fix=repairs.find(f=>f.bit===bit),on=Boolean(build.bits&bit);
      if(!fix)return `<code><span>${line}</span>${s}</code>`;
      const html=`<span>${line}</span>${s.slice(0,-1)}<b>${Number(on)}</b>`;
      if(i)return `<code class="wr-diff">${html}</code>`;
      return `<button class="wr-diff" aria-pressed="${on}" aria-label="Check ${fix.label}" data-repair="${fix.id}">
        <code>${html}</code><i aria-hidden="true"></i></button>`;
    }).join("");
    node.classList.toggle("wr-passed",!missed.length);
    node.innerHTML=`<h3>${heading}<b>${8-missed.length}/8</b></h3>
      <div class="wr-code">${code}</div><div class="wr-outcome">${status}</div>
      <table><thead><tr><th>Exit code</th><th>Windows</th><th>QNX 8</th></tr></thead>
      <tbody>${["Packet only","Full test","Strict override"].map((label,j)=>
        `<tr class="${r.exit[j]?"wr-fail":""}"><th>${label}</th><td>${r.exit[j]}</td><td>${r.exit[j]}</td></tr>`).join("")}</tbody></table>
      <small>ELF SHA-256 · ${r.elf_sha256.slice(0,16)}…</small>`;
    $("builds").append(node);
    for(const btn of node.querySelectorAll("[data-repair]")){
      const fix=repairs.find(f=>f.id===btn.dataset.repair);
      btn.onclick=()=>select(choice^fix.bit,fix.id);
    }
    for(const key of ["host","qnx"]){
      const details=document.createElement("div"),pre=document.createElement("pre"),label=document.createElement("strong");
      label.textContent=heading+" · "+(key==="qnx"?"QNX 8":"Windows");
      pre.textContent=log[key];details.append(label,pre);$("log-grid").append(details);
    }
  }
  $("undo").disabled=!edited;
  put("result",(8-builds[0].missed.length)+" of 8 cases pass on Windows and QNX.");
  put("scope","Recorded C runs. Exit 0 means the guard agrees with the reference, including when it rejects a stale packet. "+
    (builds[0].shared?"Both streams share byte-identical wrist code at this time.":"The two streams use different wrist inputs."));
  put("download-status","Source, verified logs, hashes and XML");
}

export function wristView({data,tables,proof,read,download,replaceURL,url,onTrace,onReturn}){
  document.getElementById("sn-lab").insertAdjacentHTML("afterend",layout);
  const screen=$("screen"),reduced=matchMedia("(prefers-reduced-motion: reduce)");
  const graph=graphSeries(tables);
  let sample,frame=0,begin,origin,playing=false,draw,verified,verifyTask,choice,failed=false;
  const link=()=>{
    const loc=url();
    loc.search=sensorParams({...sample,cam:"wrist"}).toString();loc.searchParams.set("replay","wrist");
    return loc;
  };
  function stamp(){if(!playing&&screen.open)replaceURL(link());}
  function note(text){put("note",text);$("note").hidden=!text;}
  function paint(ms,mode=sample.mode){
    const snap=wristSample(tables,proof,ms,mode);
    sample=snap;
    $("links").href=document.getElementById("to-sync").getAttribute("href")+"&channel=wrist&ms="+ms+"&mode="+mode;
    const {expected,seen,lag,packets}=snap;
    const pose=bodyFrame(data,{ms,arm:"high",preset:"obstructed",mode:"time",flow:true});
    pose.packets=packets;
    draw(pose);graph(snap);
    screen.dataset.late=lag?"yes":"no";
    screen.dataset.tick=ms;
    screen.dataset.mode=mode;
    pressed("faults",mode==="faults");pressed("clean",mode==="clean");
    put("clock",msLabel(ms));
    put("expected",expected.seq);put("received",seen.seq);put("band-id","Packet ID  "+String(seen.seq).padStart(5,"0"));put("lag",lag);
    put("event",mode==="clean"?"Clean control · Wrist":"Fault injection · Wrist");
    put("reason",lag?"One beat late":"Wrist matches");
    put("values","Expected "+human(expected.q)+" · Received "+human(seen.q)+"\u00a0mmHg");
    for(const [i,{mask}] of packets.entries()){
      const cell=$("m"+i);
      put("m"+i,mask);
      cell.parentNode.classList.toggle("wr-flag",Boolean(mask));
      cell.parentNode.title=probes[i].name+" · "+(mask?reasonLabels(mask).join(", "):"Match");
    }
    const issue=packets[2].bad?"Lung channels swapped · ":"";
    put("proof",issue+(verified?"Windows ↔ QNX · 28,560 verdicts agree":failed?"C runs unavailable":"Checking C runs…"));
    const prior=ms>=breakAt;
    put("match",(prior?"← ":"")+msLabel(ms+(prior?-period:period))+(prior?"":" →"));
    $("match").title=lag?"Find this packet one beat earlier":prior?"Go back one beat":"Go forward one beat";
    const spot=packetLocation(ms,4,packets.map(p=>p.seen),8);
    $("trace").title="Sequence at line "+spot.line+", column "+spot.column;
    $("time").value=String(ms);$("time").setAttribute("aria-valuetext",msLabel(ms)+", packet "+seen.seq);
    $("prev").disabled=ms===from;$("next").disabled=ms===until-step;
    stamp();
  }

  function controls(){
    $("play").setAttribute("aria-label",playing?"Pause":"Play");
    $("play").querySelector("use").setAttribute("href",playing?"#pause":"#play");
    $("speed").disabled=playing;
  }
  function pause(){
    if(!playing)return;
    playing=false;cancelAnimationFrame(frame);controls();stamp();
  }
  function jump(ms,mode=sample.mode){
    pause();note("");paint(Math.min(until-step,Math.max(from,ms)),mode);
  }
  function tick(now){
    if(!playing||!screen.open)return;
    const current=origin+Math.max(0,now-begin)*Number($("speed").value);
    const hit=sample.mode==="faults"&&origin<breakAt&&current>=breakAt;
    const ms=hit?breakAt:Math.min(until-step,Math.floor(current/step)*step);
    if(ms!==sample.ms)paint(ms);
    if(hit||ms===until-step){pause();return;}
    frame=requestAnimationFrame(tick);
  }
  $("play").onclick=()=>{
    if(playing)return pause();
    if(sample.ms===until-step)jump(from);
    origin=sample.ms;begin=performance.now();playing=true;controls();frame=requestAnimationFrame(tick);
  };
  for(const [id,time] of [["start",from],["end",until-step],["break",breakAt]])$(id).onclick=()=>jump(time);
  for(const mode of ["faults","clean"])$(mode).onclick=()=>jump(sample.ms,mode);
  $("prev").onclick=()=>jump(sample.ms-step);$("next").onclick=()=>jump(sample.ms+step);
  $("time").oninput=e=>jump(Number(e.target.value));
  $("match").onclick=()=>jump(sample.ms+(sample.ms>=breakAt?-period:period));
  $("share").onclick=async()=>{
    pause();
    const href=link().href;
    try{await navigator.clipboard.writeText(href);note("Copied link to this publication.");}
    catch{note(href);}
  };
  function select(bits,focus){
    choice=bits;
    showTests(tables,sample,verified,bits,select);
    if(focus)$("builds").querySelector('[data-repair="'+focus+'"]').focus({preventScroll:true});
  }
  $("undo").onclick=()=>select(verified.fitted,"channel");
  $("compare").onclick=()=>{
    pause();select(choice??verified.fitted);
    $("logs").open=false;$("tests").showModal();$("tests").scrollTop=0;
  };
  $("kit").onclick=async()=>{
    const snapshot=sample,bits=choice;
    $("kit").disabled=true;
    try{
      const bytes=await wristKit(tables,proof,snapshot,verified,bits);
      const name="wrist-"+snapshot.mode+"-"+snapshot.ms+"-"+bits+".zip";
      download(bytes,name,"application/zip");
      if(bits===choice&&snapshot===sample)put("download-status","Saved "+name);
    }catch{put("download-status","Could not verify the C tests. Reload and try again.");}
    finally{$("kit").disabled=false;}
  };
  const openIPC=ipcView({tables,proof,read,download,change(mode){jump(sample.ms,mode);return sample;},
    openTrace(ms,slot,field){close(true,ms,slot,field);}});
  $("ipc").onclick=()=>{pause();openIPC(sample);};
  $("back").onclick=()=>$("tests").close();
  function close(openTrace,ms=sample.ms,slot=4,field=2){
    pause();screen.close();
    document.body.classList.remove("wr-open");
    if(openTrace)onTrace(ms,sample.mode,slot,field);else onReturn();
  }
  $("received").onclick=$("trace").onclick=()=>close(true);
  $("close").onclick=()=>close(false);
  screen.addEventListener("cancel",e=>{
    if(e.target===screen){e.preventDefault();close(false);}
  });
  screen.addEventListener("keydown",e=>{
    if(screen.querySelector("dialog[open]")||e.ctrlKey||e.metaKey||e.altKey||e.target.closest("select,input,.wr-cam"))return;
    if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
      e.preventDefault();jump(sample.ms+(e.key==="ArrowLeft"?-step:step));
    }else if(e.key===" "&&!e.target.closest("button")){e.preventDefault();$("play").click();}
  });
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
  window.addEventListener("pagehide",pause);
  reduced.addEventListener("change",()=>{if(reduced.matches)pause();});
  new ResizeObserver(()=>{if(screen.open&&sample)graph(sample);}).observe($("p4"));
  async function verify(){
    if(verified)return;
    if(!verifyTask)verifyTask=read(wristFile).then(raw=>verifyWrist(tables,proof.runs[0].report,raw));
    try{
      verified=await verifyTask;$("compare").disabled=false;
      if(screen.open)paint(sample.ms);
    }catch{
      failed=true;verifyTask=null;
      note("Paired C results unavailable. The sensor monitor still works. Reopen to retry.");
      put("proof","C results unavailable");
    }
  }
  let fly;
  function launch(query){
    if(!fly)fly=watchdogView({data,tables,read,download,replaceURL,url,
      onBack(){
        if(screen.open){stamp();$("flight").focus();}
        else open({ms:breakAt,mode:"clean"});
      }});
    fly(query);
  }
  $("flight").onclick=()=>{pause();launch();};
  function open(position,query){
    if(query?.get("replay")==="watchdog"){launch(query);return;}
    const at=wristTime(position.ms)?position.ms:breakAt;
    screen.showModal();document.body.classList.add("wr-open");screen.scrollTop=0;
    if(!draw)draw=makeCameras();
    failed=false;choice=null;note("");paint(at,position.mode==="clean"?"clean":"faults");
    verify();
  }
  return open;
}
