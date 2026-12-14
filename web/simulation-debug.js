import {ipcWindow,eventDescription,signalTrace} from "./simulation-ipc.js";
import {icon} from "./simulation-ui.js";

const us=ns=>(ns/1000).toFixed(3)+" µs";
const sec=ms=>(ms/1000).toFixed(3)+" s";
const button=(name,title,shape)=>`<button id="sm-k-${name}" class="sm-icon" title="${title}" aria-label="${title}">${icon(shape)}</button>`;

export function mountDebugger(root,reduced){
  const dialog=document.createElement("dialog");
  dialog.id="sm-ipc";dialog.setAttribute("aria-labelledby","sm-k-title");
  dialog.innerHTML=`
    <div class="sm-k-top">
      <div>
        <p id="sm-k-run"></p><h2 id="sm-k-title">QNX message replay</h2>
      </div>
      ${button("close","Close message replay","close")}
    </div>
    <div class="sm-k-body">
      <div class="sm-k-summary"><b>Kernel time</b>
        <div id="sm-k-zoom" role="group" aria-label="Zoom to a message exchange">
          <button id="sm-k-both" title="Compare both exchanges">Both</button>
          <button id="sm-k-sensors" title="Zoom to the sensor exchange">Sensors</button>
          <button id="sm-k-optical" title="Zoom to the optical exchange">Optical</button>
        </div>
      </div>
      <div class="sm-k-plot" role="img" id="sm-k-plot">
        <div class="sm-k-labels">
          <strong>Sensors</strong><span id="sm-k-bus"></span>
          <strong>Optical</strong><span id="sm-k-band"></span>
        </div>
        <div class="sm-k-times">
          <div class="sm-k-axis"><span>0</span><span id="sm-k-mid"></span><span id="sm-k-end"></span></div>
          ${[0,1].map(k=>`<div class="sm-k-lane" id="sm-k-track-${k}">
            <i></i><span></span><b></b></div>`).join("")}
          <div id="sm-k-point"></div>
        </div>
      </div>
      <div id="sm-k-durations" hidden>
        <div>Send → Receive<b id="sm-k-before"></b></div>
        <div>Receive → Reply<b id="sm-k-after"></b></div>
      </div>
      <p class="sm-k-scale" id="sm-k-scale"></p>
      <div class="sm-k-buttons" role="group" aria-label="Recorded events in order" id="sm-k-steps"></div>
      <div class="sm-k-details" id="sm-k-detail">
        <div class="sm-k-at"><strong id="sm-k-event"></strong><b id="sm-k-span"></b></div>
        <p id="sm-k-explain"></p>
        <code id="sm-k-raw"></code>
      </div>
      <div class="sm-k-controls">
        ${button("back","Previous event","back")}
        <button id="sm-k-play"></button>
        ${button("next","Next event","next")}
        <div id="sm-k-step" aria-live="polite"></div>
      </div>
      <div class="sm-k-save">
        <span>Export this run · 2,200 exchanges</span><button id="sm-k-export">Perfetto JSON</button>
      </div>
    </div>`;
  root.append(dialog);
  const $=id=>dialog.querySelector("#sm-k-"+id);
  const text=(id,message)=>{$(id).textContent=message;};
  let run,windowData,index=0,timer;
  const last=()=>windowData.timeline.length-1;
  function play(enabled){
    clearInterval(timer);timer=null;
    if(enabled){
      if(index===last())show(0);
      timer=setInterval(()=>{
        show(index+1);
        if(index===last())play(false);
      },1450);
    }
    $("play").innerHTML=icon(enabled?"pause":"play")+(enabled?"Pause":index===last()?"Replay":"Play events");
  }
  function show(i){
    index=i;
    const {lane,entry,ns,pct}=windowData.timeline[i];
    const [title,description]=eventDescription(windowData,i);
    text("event",title);
    text("span","+"+us(ns));text("explain",description);
    text("raw","L"+entry.line+"  "+entry.raw);
    text("step","Event "+(i+1)+" of "+windowData.timeline.length);
    $("point").style.left=pct+"%";
    dialog.dataset.lane=lane;dialog.dataset.index=i;
    $("next").disabled=i===last();$("back").disabled=i===0;
    for(const [j,b] of [...$("steps").children].entries())b.setAttribute("aria-pressed",String(j===i));
  }
  function seek(i){
    show(Math.max(0,Math.min(last(),i)));play(false);
  }
  $("play").onclick=()=>play(!timer);
  $("back").onclick=()=>seek(index-1);$("next").onclick=()=>seek(index+1);
  $("close").onclick=()=>dialog.close();
  $("export").onclick=()=>{
    const blob=new Blob([JSON.stringify(signalTrace(run))],{type:"application/json"});
    const anchor=document.createElement("a");anchor.href=URL.createObjectURL(blob);
    anchor.download="qnx-signals-"+run.mode+".trace.json";
    root.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(anchor.href),15000);
  };
  dialog.addEventListener("close",()=>{play(false);});
  dialog.addEventListener("keydown",e=>{
    if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
      e.preventDefault();e.stopPropagation();seek(index+(e.key==="ArrowLeft"?-1:1));
    }else if(e.key==="Escape"){e.stopPropagation();}
  });
  document.addEventListener("visibilitychange",()=>{if(document.hidden&&dialog.open)play(false);});
  reduced.addEventListener("change",()=>{if(reduced.matches&&dialog.open)play(false);});

  const zoom=[null,0,1].map((focus,i)=>{
    const el=$(["both","sensors","optical"][i]);
    el.onclick=()=>plot(windowData.ms,focus,windowData.timeline[index].entry.line);
    return {el,focus};
  });
  function plot(ms,focus,keep){
    windowData=ipcWindow(run,ms,focus);
    const {timeline,span,lanes,intervening}=windowData;
    text("run","QNX 8.0 · "+(run.mode==="faults"?"Fault":"Clean")+" run · "+sec(ms)+" model time");
    text("bus",sec(lanes[0].ms));text("band",sec(lanes[1].ms));
    text("end",us(span));text("mid",us(span/2));
    dialog.dataset.zoom=focus===null?"both":String(focus);
    for(const button of zoom)button.el.setAttribute("aria-pressed",String(focus===button.focus));
    const alt=[];
    for(const [i,lane] of lanes.entries()){
      if(!lane.visible)continue;
      const [bar,received,reply]=$("track-"+i).children;
      bar.style.left=lane.start+"%";bar.style.width=(lane.end-lane.start)+"%";
      received.style.left=lane.receive+"%";reply.style.left=lane.end+"%";
      bar.style.setProperty("--receive",100*(lane.receive-lane.start)/(lane.end-lane.start)+"%");
      alt.push(lane.name+" at "+sec(lane.ms)+", "+us(lane.packet.span)+" from send to reply.");
    }
    $("plot").setAttribute("aria-label",alt.join(" "));
    $("durations").hidden=focus===null;
    if(focus!==null){
      text("before",us(lanes[focus].toReceive));text("after",us(lanes[focus].toReply));
    }
    const omitted=intervening?" "+intervening+" other "+(intervening===1?"event":"events")+" omitted.":"";
    const note=focus!==0&&lanes[1].ms!==ms?" Optical sample at "+sec(lanes[1].ms)+".":"";
    const legend=focus===null?"Bars start at send and end at reply. Select Sensors or Optical to zoom.":
      "Time from the "+(focus===0?"sensor":"optical")+" send. The marker in the bar shows receipt.";
    text("scale",legend+note+omitted);
    $("steps").replaceChildren(...timeline.map(({entry,phase,lane},i)=>{
      const b=document.createElement("button");
      const name=phase==="wait"?"Wait":phase[0].toUpperCase()+phase.slice(1);
      b.dataset.lane=lane;
      b.innerHTML=`<span>${i+1} · ${lane?"Optical":"Sensors"}</span><strong>${name}</strong>`;
      b.title="L"+entry.line+" · "+entry.name;
      b.onclick=()=>seek(i);return b;
    }));
    seek(timeline.findIndex(e=>e.entry.line===keep));
  }

  return (source,ms)=>{
    run=source;plot(ms,null,null);
    dialog.showModal();dialog.scrollTop=0;
    $("play").focus({preventScroll:true});
    if(!reduced.matches)play(true);
  };
}
