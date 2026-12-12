import {lungContext} from "./organ-lungs.js";
import {samples} from "./organ-data.js";
import {pressed} from "./organ-panel.js";
import {createStudioScene} from "./studio-scene.js";

const $=id=>document.getElementById(id);
const x=i=>44+i/210*578, y=p=>203-(p-70)/70*177;
const colors=["#ff9982","#7ce6cb","#94bfff"];
const ticks=[0,200,400,600,840];

function graph(heart,low,high){
  const grid=$("pair-grid");
  function svg(tag,attrs,text){
    const n=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
    if(text)n.textContent=text;
    grid.append(n);return n;
  }
  const label=(xx,yy,text,align="middle")=>svg("text",{x:xx,y:yy,"text-anchor":align},text);
  for(let p=70;p<=140;p+=10){
    svg("line",{x1:44,y1:y(p),x2:622,y2:y(p),stroke:"#213945"});
    if(p%20===0 || p===70)label(36,y(p)+5,p,"end");
  }
  for(const ms of ticks){
    svg("line",{x1:x(ms/4),x2:x(ms/4),y1:26,y2:203,stroke:"#213945"});
    label(x(ms/4),226,String(ms),ms===840?"end":"middle");
  }
  const span=svg("rect",{y:25,height:178,fill:"#85edd71b"});
  const range=svg("path",{fill:"none",stroke:"#a3d9d3","stroke-width":1.4});
  const period=label(0,16," ");
  const rows=heart.map((r,i)=>[r.ao_mmhg,low[i].bed_mmhg,high[i].bed_mmhg]);
  const curves=colors.map((stroke,j)=>svg("path",{d:"M"+rows.map((r,i)=>x(i).toFixed(2)+","+y(r[j]).toFixed(2)).join("L"),
    fill:"none",stroke,"stroke-width":2.6,"stroke-linejoin":"round"}));
  const cursor=svg("line",{y1:25,y2:203,stroke:"#f1f8ff","stroke-dasharray":"4 3"});
  const dots=colors.map(fill=>svg("circle",{fill,stroke:"#0a1722",r:5,"stroke-width":2}));
  return {draw(i){
    cursor.setAttribute("x1",x(i));cursor.setAttribute("x2",x(i));
    dots.forEach((dot,n)=>{dot.setAttribute("cx",x(i));dot.setAttribute("cy",y(rows[i][n]));});
  },highlight(m,arm){
    const a=x(m.aoPeakMs/4),b=x(m.bedPeakMs/4);
    span.setAttribute("x",a);span.setAttribute("width",b-a);
    range.setAttribute("d",`M${a} 33 V24 H${b} V33`);
    period.setAttribute("x",(a+b)/2);period.textContent=m.peakLagMs+" ms";
    curves[1].setAttribute("opacity",arm==="low"?1:.55);
    curves[2].setAttribute("opacity",arm==="high"?1:.55);
  }};
}

const segments=[
  ["both","One beat, two experiments","An aortic waveform from one cardiac worker drives two cerebral workers."],
  ["valve","Aortic valve opening","The valve opens at 254.25 ms. The first published sample after opening is 256 ms."],
  ["heart","Aortic pressure peaks","Both cerebral workers receive the same aortic pressure at every recorded step."],
  ["both","Follow the arteries","Compare the two pressure responses while the cardiac input stays fixed."],
  ["brain","Cerebral pressure peaks",""],
  ["section","Inspect the same sample","The cut changes the anatomical view. Both pressure traces keep their original values."]
];
export function mountCircuit(data,initial,actions){
  const heart=samples(data.pulse.heart),low=samples(data.pulse.low),high=samples(data.pulse.high);
  const plot=graph(heart,low,high);
  let st=initial,view="both",elapsed=0,segment=-1,raf=0,started=0,reveal=true,lastArm;
  const host=$("route-scene");
  const scene=createStudioScene(host,{loadOverview:lungContext,valveCloseup:true,onManualCamera:()=>stopTour()});
  const cameras=[...document.querySelectorAll("[data-camera]")];
  const arms=[...document.querySelectorAll("[data-arm]")];
  const buttons=[...document.querySelectorAll("[data-event]")];
  scene.setReveal(true);
  const context=$("context");
  const updateContext=()=>{
    context.hidden=host.dataset.overview!=="ready"||view!=="both";
    $("static-context").hidden=context.hidden||context.getAttribute("aria-pressed")!=="true";
  };
  context.onclick=()=>{
    const show=context.getAttribute("aria-pressed")!=="true";
    pressed(context,show);context.textContent=show?"Hide lungs":"Show lungs";
    scene.setOverview(show);updateContext();
  };
  new MutationObserver(updateContext).observe(host,{attributes:true,attributeFilter:["data-overview"]});
  const scrub=$("pair-scrub"),tour=$("tour");
  const compact=matchMedia("(max-width:980px)");
  const band=$("tour-band"),stage=$("vascular");
  const intro=$("chapter").textContent,summary=$("description").textContent;
  function positionBand(){
    if(compact.matches)stage.before(band);
    else stage.after(band);
  }
  positionBand();compact.addEventListener("change",positionBand);
  function camera(key,animate=true){
    view=key;updateContext();
    for(const b of cameras)pressed(b,b.dataset.camera===key);
    if(key==="section")scene.setSection({axis:"coronal",offset:6},{animate});
    else scene.setView(key,{animate});
    $("reveal").disabled=key==="section"||key==="valve";
  }
  function selectArm(state){
    const marks=data.marks[state.arm];
    plot.highlight(marks,state.arm);
    for(const btn of arms){
      const m=data.marks[btn.dataset.arm];
      pressed(btn,btn.dataset.arm===state.arm);
      btn.querySelector("b").textContent="+"+m.peakLagMs+" ms";
      btn.querySelector("small").textContent="Brain peak at "+m.bedPeakMs+" ms";
    }
    [marks.openMs,marks.aoPeakMs,marks.bedPeakMs].forEach((n,i)=>buttons[i].querySelector("b").textContent=n+" ms");
    $("path-note").textContent="Peaks are "+marks.peakLagMs+" ms apart in model time. The selected cerebral worker took "+
      (data.pulse[state.arm].receipt.compute_ns/1e6).toFixed(3)+" ms of guest time.";
    lastArm=state.arm;
  }
  function update(state){
    st=state;
    const i=st.beat/4,beat=data.pulse.heart.beats[7],brainBeat=data.pulse[st.arm].beats[7];
    scene.update({heart:heart[i],brain:brainBeat.samples[i],phase:st.beat/840,beat:8,period_ms:840,
      events:beat.events,heartBeat:beat,brainBeat});
    host.dataset.timeMs=String(st.beat);host.dataset.arm=st.arm;
    $("p-ao").textContent=heart[i].ao_mmhg.toFixed(2);
    $("p-lo").textContent=low[i].bed_mmhg.toFixed(2);
    $("p-hi").textContent=high[i].bed_mmhg.toFixed(2);
    scrub.value=i;scrub.setAttribute("aria-valuetext",st.beat+" milliseconds");
    $("pair-time").textContent=st.beat+" ms";
    $("pair-back").disabled=i===0;$("pair-next").disabled=i===210;
    plot.draw(i);
    if(lastArm!==st.arm || $("path-note").textContent.startsWith("Native event"))selectArm(st);
    const m=data.marks[st.arm];
    [m.openSampleMs,m.aoPeakMs,m.bedPeakMs].forEach((n,j)=>pressed(buttons[j],st.beat===n));
  }
  function seek(ms,arm=st.arm){
    stopTour();actions.seek(ms,arm);
  }
  function stopTour(completed=false){
    if(!completed && segment>=0){
      $("chapter").textContent=intro;$("description").textContent=summary;segment=-1;
    }
    if(raf){
      cancelAnimationFrame(raf);raf=0;
      tour.textContent="Follow pulse";actions.stop();
    }
  }
  function chapter(now){
    elapsed=Math.max(0,now-started);
    const k=Math.min(5,Math.floor(elapsed/3000));
    const m=data.marks[st.arm],times=[0,m.openSampleMs,m.aoPeakMs,m.aoPeakMs,m.bedPeakMs,m.bedPeakMs];
    if(k!==segment){
      const [mode,title,desc]=segments[k];
      $("chapter").textContent=`${k+1} / 6 · ${title}`;
      $("description").textContent=desc||`The selected response peaks at ${m.bedPeakMs} ms, ${m.peakLagMs} ms after the aorta.`;
      camera(mode);segment=k;
    }
    const start=times[Math.max(0,k-1)],end=times[k],fraction=Math.min(1,(elapsed-k*3000)/1750);
    const ms=4*Math.round((start+(end-start)*fraction)/4);
    if(st.beat!==ms)actions.frame(ms);
    if(elapsed>=18000){stopTour(true);return;}
    raf=requestAnimationFrame(chapter);
  }
  tour.onclick=()=>{
    if(raf){stopTour();return;}
    actions.pause();
    if(compact.matches)band.scrollIntoView({block:"start"});
    else if(stage.getBoundingClientRect().top<0 || band.getBoundingClientRect().bottom>innerHeight){
      band.scrollIntoView({block:"end"});
    }
    segment=-1;started=performance.now();tour.textContent="Stop tour";raf=requestAnimationFrame(chapter);
  };
  scrub.oninput=()=>seek(+scrub.value*4);
  scrub.onpointerdown=()=>{stopTour();actions.pause();};
  $("pair-next").onclick=()=>seek(Math.min(840,st.beat+4));
  $("pair-back").onclick=()=>seek(Math.max(0,st.beat-4));
  for(const b of arms)b.onclick=()=>seek(st.beat,b.dataset.arm);
  for(const b of cameras)b.onclick=()=>{stopTour();camera(b.dataset.camera);};
  buttons.forEach((b,i)=>b.onclick=()=>{
    const m=data.marks[st.arm];
    seek([m.openSampleMs,m.aoPeakMs,m.bedPeakMs][i]);
    camera(["valve","heart","brain"][i]);
    if(i===0)$("path-note").textContent="Native event at "+m.openMs+" ms. The first 4 ms sample after opening is at "+m.openSampleMs+" ms.";
    else selectArm(st);
  });
  $("reveal").onclick=()=>{
    reveal=!reveal;scene.setReveal(reveal);
    $("reveal").textContent=reveal?"Show surface":"Reveal vessels";
    pressed($("reveal"),reveal);
  };
  update(st);
  return {update,stopTour,reset(){stopTour();camera("both");reveal=true;scene.setReveal(true);
    if(context.getAttribute("aria-pressed")!=="true")context.click();
    $("reveal").textContent="Show surface";pressed($("reveal"),true);},
    target(){return view==="heart"||view==="valve"?"heart":"brain";},
    csv(){
      return ["beat,time_ms,aorta_mmhg,brain_008_mmhg,brain_032_mmhg,heart_worker,brain_008_worker,brain_032_worker",
        ...heart.map((r,i)=>[8,r.time_ms,r.ao_mmhg,low[i].bed_mmhg,high[i].bed_mmhg,
          data.pulse.heart.receipt.worker_pid,data.pulse.low.receipt.worker_pid,data.pulse.high.receipt.worker_pid].join(","))].join("\n")+"\n";
    }};
}
