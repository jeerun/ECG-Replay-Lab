import {createStudioScene} from "./studio-scene.js";
import {manikinMeshes,manikinLayers} from "./organ-manikin.js";
import {bodyFrame} from "./organ-body-data.js";
import {sensorSource,sensorTables,sensorParams,human,full} from "./organ-sensor-data.js";
import {linkFile,verifyLinks,linkPosition,linkParams,channels,events,joins,eventAt,sourceMs,
  relationAt,latestGood,opticalAt,linkOf,blocked,step,endMs,PREROLL,BINDING,UPSTREAM} from "./signal-link-data.js";
import {names,plotRows,charts} from "./signal-link-plot.js";
import {pairLayout,pairView,copyLags} from "./signal-link-pairs.js";
import {evidenceDialog,setupProof} from "./signal-link-proof.js";

const $=id=>document.getElementById("sl-"+id);
const put=(id,text)=>{const el=$(id);if(el.textContent!==text)el.textContent=text;};
const icon=id=>`<svg aria-hidden="true" viewBox="0 0 24 24"><use href="#${id}"/></svg>`;
const pressed=(el,on)=>el.setAttribute("aria-pressed",String(on));
const camera=["brain","chest","chest","chest","wrist","ankle","wrist"];
const sec=ms=>(ms/1000).toFixed(3)+" s";
const clip=ms=>Math.max(0,Math.min(endMs,Math.round(ms/step)*step));
const trail=[
  [1244,1,"Aorta","The aortic publisher repeats an old packet."],
  [1296,4,"Wrist","The wrist refers back 48 ms to an invalid aortic sample."],
  [1344,6,"SpO₂","The optical packet looks valid, but the wrist it refers to has failed."],
  [1372,5,"Ankle","The slower ankle feed now reaches the same frozen interval."],
  [1456,1,"Recovery","All five links have fresh, matching inputs again."]
];
const layout=`<section id="sl-lab" aria-labelledby="sl-title">
  <div class="sl-heading">
    <div><h1 id="sl-title" tabindex="-1">Signal alignment</h1>
      <p>QNX 8.0 replay · 7 synthetic signals · 8.4 seconds</p></div>
    <div class="sl-actions">
      <div class="sl-toggle" role="group" aria-label="Replay profile">
        <button id="sl-faults">With faults</button><button id="sl-clean">Clean run</button>
      </div>
      <div class="sl-case">
        <select id="sl-case" aria-label="Jump to a test case">
          <option value="" disabled>Find a fault</option>
          ${events.map(e=>`<option value="${e.id}">${sec(e.start)} · ${e.title}</option>`).join("")}
        </select>
        <button type="button" id="sl-next" aria-label="Next fault" title="Next fault">${icon("step")}</button>
      </div>
      <button type="button" class="primary" id="sl-proof">${icon("inspect")}<span>QNX trace</span></button>
      <button type="button" id="sl-copy" aria-label="Copy link to this sample" title="Copy link">${icon("link")}</button>
    </div>
  </div>
  <div id="sl-notice" role="status" hidden></div>
  <div class="sl-content">
    <section class="sl-explain sl-panel" aria-labelledby="sl-selected">
      <div class="sl-cap">
        <h2 id="sl-selected"></h2>
        <div class="sl-views">
          <button id="sl-local">Close-up</button><button id="sl-inside" title="Look through the wrist surface">Inside</button><button id="sl-body">Body</button>
          <button id="sl-reset" aria-label="Reset view" title="Reset view">${icon("reset")}</button>
        </div>
      </div>
      <div class="sl-anatomy">
        <div id="sl-scene"></div><span id="sl-load">Loading anatomy…</span>
        <div class="sl-corner"><span id="sl-cam-note"></span><b id="sl-cam-value"></b></div>
        <span class="sl-credit">3D reference</span>
      </div>
      <div class="sl-summary">
        <div class="sl-kicker"><span id="sl-label"></span><button class="sl-skip" id="sl-down">All signals ↓</button><strong id="sl-flag"></strong></div>
        <h2 id="sl-headline"></h2>
        <p id="sl-story"></p>
        <div class="sl-pair">
          <button type="button" id="sl-a-btn"><small id="sl-a-label"></small><b id="sl-a"></b></button>
          <button type="button" id="sl-b-btn"><small id="sl-b-label"></small><b id="sl-b"></b></button>
        </div>
        <div class="sl-jump">
          <button id="sl-origin"></button><button id="sl-other"></button>
        </div>
      </div>
    </section>
    <section class="sl-panel sl-scope" aria-label="Aligned signals">
      <div class="sl-cap">
        <div class="sl-toggle" role="group" aria-label="Compare signals">
          <button id="sl-timeline" aria-controls="sl-rows">Timeline</button>
          <button id="sl-paired" aria-controls="sl-pairs">Pairs</button>
        </div>
        <button class="sl-skip" id="sl-up">Details ↑</button><span id="sl-health"></span>
      </div>
      <div id="sl-waves">
      <div class="sl-legend">
        <span>Select a raw reading or click a trace</span>
        <span><i></i>Withheld</span>
        <span><em></em>Reference</span>
      </div>
      <div id="sl-rows">${plotRows()}</div>
      <div class="sl-scale" aria-hidden="true"><span></span><div>${[0,2,4,6,8].map(s=>`<i style="left:${s/8.396*100}%">${s}s</i>`).join("")}</div></div>
      </div>
      ${pairLayout}
      <div class="sl-playback">
        <div class="sl-controls">
          <button type="button" id="sl-play" class="primary" aria-label="Play"><span>${icon("play")}</span><span hidden>${icon("pause")}</span></button>
          <button type="button" id="sl-prev" aria-label="Back 4 ms" title="Back 4 ms">${icon("step")}</button>
          <button type="button" id="sl-step" aria-label="Forward 4 ms" title="Forward 4 ms">${icon("step")}</button>
        </div>
        <output id="sl-time" for="sl-clock" aria-live="off"></output>
        <input id="sl-clock" type="range" min="0" step="4" max="8396" aria-label="Replay time in milliseconds">
        <select id="sl-speed" aria-label="Replay speed"><option value=".1">0.1×</option>
          <option value=".25" selected>0.25×</option><option value=".5">0.5×</option><option value="1">1×</option></select>
      </div>
    </section>
  </div>
  <div class="sl-route sl-panel">
    <div><h2>Follow a frozen sample</h2><p id="sl-route-note">Trace the effect of one missed update.</p></div>
    <div class="sl-chain" role="group" aria-label="Follow the source failure">
      ${trail.map(([ms,,title],i)=>`<button type="button" data-stop="${i}"><b>${title}</b><small>${ms} ms</small></button>`).join("")}
    </div>
    <button id="sl-guards">Compare checks</button>
  </div>
  <div class="sl-links">
    <a id="sl-back">Sensor lab</a><a id="sl-band">Wrist replay</a><a id="sl-inspector">Organ inspector</a>
    <span>Simulated SpO₂ · Wrist and ankle replay delayed aortic data</span>
  </div>
  ${evidenceDialog}
</section>`;

function describe(rows,r,k){
  const result=r.results[linkOf[k]],bad=blocked(result),peer=relationAt(r,k);
  const a=r.seen[k],expected=r.expected[k],at=sourceMs(r.ms,k);
  const info=(title,text,one,x,two,y)=>({title,text,one,x,two,y,peer});
  if(result===PREROLL)return info("Waiting for history","The source falls before the start of the replay. Wait for a complete pair.",
    "Source time",sec(k===6?-48:at),"First pair",sec(k===6?84:channels[k].lag));
  if(k===6){
    const {o,ref}=r;
    if(!o.valid){
      const last=latestGood(rows,r.ms,6);
      return info("Wrist contact lost","The quality flag is off. The last valid percentage stays hidden until a new valid packet arrives.",
        "Last good sample",last===null?"None":sec(last),"Time since then",last===null?"—":(r.ms-last)+" ms");
    }
    const delta=(ref.wristId-o.wristId)*12;
    const message=result===BINDING?
      ["Right value, wrong beat","The oxygen reading matches the expected "+o.pct+"%. Its wrist ID is one beat ("+delta+"\u00a0ms) too old."]:
      result===UPSTREAM?["Wrist check failed","The oxygen packet is valid on its own. Its wrist source failed, so the pair is withheld."]:
      ["Oxygen tag matches","The simulated "+o.pct+"% reading is tied to the wrist at "+sec(peer.ms)+". Newer wrist updates can arrive in between."];
    return info(...message,"Wrist ID received","#"+o.wristId,"Wrist ID expected","#"+ref.wristId);
  }
  if(k===4||k===5){
    const ch=channels[k],name=k===4?"wrist":"ankle";
    const src=rows[at/step]?.seen[1];
    if(!a)return info("Ankle packet missing","A new ankle packet was due. The old value is hidden to keep it from looking current.",
      "Expected ID","#"+expected.seq,"Last good sample",sec(latestGood(rows,r.ms,k)));
    if(r.masks[k])return info("One beat late","The "+name+" value still reads "+human(a.q)+" mmHg. The sample ID is "+((expected.seq-a.seq)*ch.step)+" ms behind.",
      "Received ID","#"+a.seq,"Expected ID","#"+expected.seq);
    if(result===UPSTREAM)return info("Aorta update missing","The "+name+" packet passed its own checks. Its aortic source was frozen "+ch.lag+" ms upstream.",
      "Aorta ID received","#"+src.seq,"Expected ID","#"+(at/4));
    return info("Delayed copy matches","The "+name+" loopback repeats an aortic sample after "+ch.lag+" ms. This is a software delay.",
      "Aorta at "+sec(at),human(src.q)+" mmHg",names[k]+" at "+sec(at+ch.lag),human(a.q)+" mmHg");
  }
  if(k===2||k===3){
    const l=r.seen[2],b=r.seen[3],slot=r.masks[2]?2:3;
    if(!bad)return info("Both lungs in step","Left and right volume changes share a breath sample. Together they add up to "+human(l.q+b.q)+" mL.",
      "Left lung",human(l.q)+" mL","Right lung",human(b.q)+" mL");
    const s=r.seen[slot],ref=r.expected[slot];
    if(s.slot!==slot)return info("Left and right swapped","The total still looks correct. Each channel came from the other side, so the pair is withheld.",
      "Left received","Right lung","Right received","Left lung");
    if(s.row!==ref.row)return info("Breath clock drift","Both sides used a 5.04 s reset. The breathing model repeats every 5.00 s.",
      "Received row","#"+s.row,"Expected row","#"+ref.row);
    return info("One bit changed","The right volume is off by 0.00000001 mL. A rounded display hides the test fault.",
      "Received mL",full(s.q),"Expected mL",full(ref.q));
  }
  if(bad){
    if(r.masks[0])return info("Wrong brain source","The brain pressure came from a different test worker. It cannot be paired with this aortic sample.",
      "Received PID",String(r.seen[0].pid),"Expected PID",String(r.expected[0].pid));
    return info("Aorta stopped updating","The aortic packet is "+(r.ms-r.seen[1].seq*4)+" ms old. Follow it to see which readings depend on it.",
      "Aorta ID received","#"+r.seen[1].seq,"Expected ID","#"+r.expected[1].seq);
  }
  return info("Same beat phase","Both channels are at "+r.seen[0].row*4+" ms in an 840 ms beat. Their pressures can differ.",
    "Aorta",human(r.seen[1].q)+" mmHg","Brain",human(r.seen[0].q)+" mmHg");
}

function anatomy(data){
  const host=$("scene"),reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let scene,last;
  function ready(){
    const {anatomy,overview}=host.dataset;
    const error=anatomy==="error"||overview==="unavailable";
    const ok=["ready","fallback"].includes(anatomy)&&overview==="ready";
    $("load").hidden=ok;
    put("load",error?"3D unavailable. The signal checks still work.":"Loading anatomy…");
  }
  try{
    const layers=manikinLayers(null);
    // Keep the sensor face readable while orbiting its registered hand surface.
    layers.views.wrist={...layers.views.wrist,target:[249,-713,27],direction:[.57,.2,1],up:[.52,1,0],field:126,width:169};
    scene=createStudioScene(host,{layers,loadOverview:manikinMeshes});
    host.querySelector("canvas").setAttribute("aria-label","3D replay reference. Drag to orbit, plus or minus to zoom.");
    host.addEventListener("keydown",event=>{
      if(event.key==="0"){event.preventDefault();event.stopPropagation();$("reset").click();}
    },true);
    new MutationObserver(ready).observe(host,{attributes:true,attributeFilter:["data-anatomy","data-overview"]});
    ready();
  }catch{
    put("load","3D unavailable. The signal checks still work.");
    return ()=>{};
  }
  return (row,slot,wide,inside,reset=false)=>{
    const view=wide?"figure":camera[slot];
    if(last!==view||reset){
      scene.setView(view,{animate:Boolean(last&&!reset&&!reduced.matches)});
      last=view;
    }
    scene.setReveal(view!=="wrist"||inside);
    const pose=bodyFrame(data,{ms:row.ms,arm:"high",preset:"obstructed",mode:"time",flow:true});
    pose.packets=row.seen.map((seen,k)=>({seen,bad:Boolean(row.masks[k])||blocked(row.results[linkOf[k]])}));
    scene.update(pose);
  };
}

export async function mountSignalLinks(data,query,{read,download,replaceURL,offline}){
  const state=linkPosition(query),tables=sensorTables(data);
  const imported=document.getElementById("links-import");
  const external=offline&&Boolean(imported?.textContent);
  const [raw,guard]=await Promise.all([external?atob(imported.textContent):read(linkFile),read(sensorSource)]);
  const proof=await verifyLinks(raw,guard,tables,{bundled:!external});
  if(external&&proof.hash!==imported.dataset.digest)throw Error("Unexpected imported signal capture.");
  const main=document.querySelector("main"),footer=main.querySelector("footer");
  for(const el of main.children)if(el!==footer)el.hidden=true;
  for(const id of ["bit-launch","trace-launch","prio-launch"])document.getElementById(id).hidden=true;
  document.getElementById("to-organs").removeAttribute("aria-current");
  document.getElementById("to-sync").setAttribute("aria-current","page");
  document.body.classList.add("sl-theme");
  document.title="Signal alignment · ECG Replay Lab";
  footer.insertAdjacentHTML("beforebegin",layout);
  if(external){
    document.querySelector(".sl-heading p").textContent="Imported capture · 7 synthetic signals · QNX IPC verified";
    $("copy").hidden=true;
  }
  const href=params=>(offline?"#":"/organ-lab?")+params;
  $("inspector").href=href("view=continuity&guide=1");
  const publicLink=()=>{
    const url=new URL("/organ-lab",offline?"https://ecg-replay-judges.ember-hosted-preview.workers.dev":location.origin);
    url.search=linkParams(state);return url;
  };
  const run=()=>proof.runs[state.mode],current=()=>run().rows[state.ms/step];
  const controls=[...document.querySelectorAll("[data-stop]")].filter(b=>b.closest(".sl-chain"));
  let wide=false,inside=false,playing=false,raf=0,zero=0,start=0,shown=-1,back=null,clear;
  const draw=anatomy(data);
  const showPairs=pairView($("pairs"),(ms,k)=>move(ms,k));
  const copy=copyLags(proof.runs.clean.rows,4);
  put("dupes","In the clean run, all "+copy.count+" wrist values match at both "+copy.delays_ms.join(" and ")+" ms.");
  const graph=charts($("rows"),run(),k=>move(state.ms,k),(k,ms)=>move(ms,k));
  function stamp(){
    replaceURL(publicLink());
    const slot=state.slot===6?4:state.slot;
    $("back").href=href(sensorParams({...state,slot,cam:wide?"figure":camera[slot]}));
    const wristMS=state.ms>=2520&&state.ms<4200?state.ms-state.ms%12:3360;
    $("band").href=href(sensorParams({...state,slot:4,ms:wristMS,cam:"wrist"})+"&replay=wrist");
  }
  function paint(reset=false){
    const {slot:k,mode,ms}=state,r=current(),status=r.results[linkOf[k]];
    const item=describe(run().rows,r,k),peer=item.peer;
    const denied=blocked(status),event=eventAt(ms),isBad=mode==="faults";
    const limit=r.results.filter(s=>s===0).length,count=r.masks.filter(m=>!m).length;
    $("lab").dataset.ms=ms;$("lab").dataset.mode=mode;$("lab").dataset.channel=channels[k].id;
    $("lab").dataset.verdict=denied?"bad":status?"wait":"ok";
    $("time").value=sec(ms);
    $("clock").value=ms;
    $("clock").setAttribute("aria-valuetext",sec(ms));
    $("prev").disabled=ms===0;$("step").disabled=ms===endMs;
    $("case").value=event?.id??"";
    $("health").dataset.ok=Number(limit===5);
    put("health",count+"/7 packets · "+limit+"/5 links valid");
    $("health").title=count+" of 7 packets and "+limit+" of 5 links pass";
    pressed($("faults"),isBad);pressed($("clean"),!isBad);
    $("inside").hidden=camera[k]!=="wrist";
    pressed($("inside"),!wide&&inside);pressed($("local"),!wide&&(!inside||camera[k]!=="wrist"));pressed($("body"),wide);
    put("selected",names[k]);put("label",joins[linkOf[k]].name);
    put("flag",denied?"Withheld":status?"Waiting":"Matched");
    put("headline",item.title);put("story",item.text);
    for(const [id,s] of [["a-label",item.one],["a",item.x],["b-label",item.two],["b",item.y]])put(id,s);
    if(k===6||k===4||k===5){
      const b=k===5?5:4;
      put("cam-note",wide?"Reference view":"Band packet ID");
      put("cam-value",wide?"Whole body":r.seen[b]?"#"+r.seen[b].seq:"Missing");
    }else{
      put("cam-note",k<=1?"Beat phase":"Breath phase");
      put("cam-value",(k<=1?ms%840:Math.floor(ms%5000/20)*20)+" ms");
    }
    const binding=k===6&&status===BINDING;
    for(const id of ["a-btn","b-btn"]){
      const btn=$(id);
      btn.disabled=!binding;
      btn.title=binding?"Go to the wrist sample at "+sec(12*(id==="a-btn"?r.o.wristId:r.ref.wristId)):"";
    }
    const prior=peer.ms<0;
    $("origin").disabled=prior;
    put("origin",binding?"Inspect both IDs":prior?"No earlier source":"See "+names[peer.k].toLowerCase()+" · "+sec(peer.ms));
    put("other",back?"Back to sample":isBad?"Compare clean":"Show faults");
    const stop=trail.findIndex(([t,s])=>t===ms&&s===k);
    for(const [i,b] of controls.entries())pressed(b,stop===i&&isBad);
    put("route-note",stop===-1||!isBad?"Trace the effect of one missed update.":trail[stop][3]);
    draw(r,k,wide,inside,reset);
    const paired=state.display==="pairs";
    $("waves").hidden=paired;$("pairs").hidden=!paired;
    pressed($("paired"),paired);pressed($("timeline"),!paired);
    if(paired)showPairs(run(),r,k);
    else graph(run(),r,k,peer);
    if(!playing)stamp();
  }
  function playback(on){
    playing=on;
    $("play").children[0].hidden=on;$("play").children[1].hidden=!on;
    $("play").setAttribute("aria-label",on?"Pause":"Play");
    $("play").title=on?"Pause":"Play";
  }
  function pause(){
    cancelAnimationFrame(raf);
    if(!playing)return;
    playback(false);stamp();
  }
  function move(ms,k=state.slot,mode=state.mode,undo=null){
    pause();back=undo;state.mode=mode;state.ms=clip(ms);state.slot=k;
    paint();
  }
  function jump(event){move(event.start,event.slot,"faults");}
  function loop(time){
    if(!playing)return;
    state.ms=clip(start+(time-zero)*Number($("speed").value));
    if(state.ms===endMs)pause();
    if(state.ms!==shown){shown=state.ms;paint();}
    if(playing)raf=requestAnimationFrame(loop);
  }
  function play(){
    if(playing){pause();return;}
    back=null;start=state.ms===endMs?0:state.ms;shown=-1;zero=performance.now();
    playback(true);raf=requestAnimationFrame(loop);
  }
  const goMode=mode=>move(state.ms,state.slot,mode);
  $("up").onclick=()=>$("selected").closest("section").scrollIntoView({block:"start"});
  $("down").onclick=()=>$("health").closest("section").scrollIntoView({block:"start"});
  $("faults").onclick=()=>goMode("faults");$("clean").onclick=()=>goMode("clean");
  for(const id of ["a-btn","b-btn"])$(id).onclick=()=>{
    const r=current(),seq=id==="a-btn"?r.o.wristId:r.ref.wristId;
    move(seq*12,4,state.mode,{...state});
  };
  $("origin").onclick=()=>{
    if(state.slot===6&&current().results[4]===BINDING){pause();showProof("inputs");return;}
    const peer=relationAt(current(),state.slot);
    if(peer.ms>=0)move(peer.ms,peer.k,state.mode,{...state});
  };
  $("other").onclick=()=>back?move(back.ms,back.slot,back.mode):goMode(state.mode==="faults"?"clean":"faults");
  $("case").onchange=e=>jump(events.find(t=>t.id===e.target.value));
  $("next").onclick=()=>jump(events.find(t=>t.start>state.ms)??events[0]);
  for(const [i,b] of controls.entries())b.onclick=()=>move(trail[i][0],trail[i][1],"faults");
  $("play").onclick=play;
  $("speed").onchange=()=>{if(playing){start=state.ms;zero=performance.now();}};
  $("prev").onclick=()=>move(state.ms-step);$("step").onclick=()=>move(state.ms+step);
  $("clock").oninput=e=>move(+e.target.value);
  $("paired").onclick=()=>{state.display="pairs";paint();};
  $("timeline").onclick=()=>{state.display="timeline";paint();};
  $("find").onclick=()=>{pause();showProof("delays");};
  $("body").onclick=()=>{wide=true;paint();};
  $("local").onclick=()=>{wide=false;inside=false;paint();};
  $("inside").onclick=()=>{wide=false;inside=true;paint();};
  $("reset").onclick=()=>paint(true);
  $("copy").onclick=async()=>{
    pause();
    clearTimeout(clear);
    const url=publicLink().href;
    $("notice").hidden=false;
    try{await navigator.clipboard.writeText(url);put("notice","Copied link to "+sec(state.ms));}
    catch{put("notice",url);}
    clear=setTimeout(()=>{$("notice").hidden=true;},4800);
  };
  const showProof=setupProof({proof,download,move,state,stamp});
  $("proof").onclick=()=>{pause();showProof("trace");};
  $("guards").onclick=()=>{pause();showProof("checks");};
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
  window.addEventListener("pagehide",pause);
  $("lab").addEventListener("keydown",e=>{
    if(e.defaultPrevented||e.altKey||e.metaKey||e.ctrlKey||e.target.closest("select,dialog,input,canvas"))return;
    if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
      e.preventDefault();move(state.ms+(e.key==="ArrowLeft"?-step:step));
    }
  });
  paint(true);
  if(query.get("panel")==="checks"||query.get("panel")==="trace")showProof(query.get("panel"));
}
