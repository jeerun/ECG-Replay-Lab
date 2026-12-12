import {channels,lungRouting} from "./organ-data.js";

const $=id=>document.getElementById(id);
const text=(id,value)=>{$(id).textContent=value;};
const colors={symmetric:"#73d5ef",obstructed:"#ffb182"};

// Both recorded breaths have the same right volume at every step. Show how
// the left-side response changed, separately from the right readout under test.
function leftChart(runs){
  const svg=$("binding-grid");
  function shape(tag,attrs){
    const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    svg.append(el);return el;
  }
  const all=Object.values(runs).flatMap(run=>run.samples.map(r=>r.left_ml));
  const ceil=Math.max(...all)*1.09;
  const y=v=>117-114*v/ceil,x=i=>500*i/(runs.obstructed.samples.length-1);
  for(let i=0;i<=10;i++)shape("path",{d:"M"+(50*i)+" 0V120",stroke:"#193440"});
  for(let i=0;i<=4;i++)shape("path",{d:"M0 "+(i*30)+"H500",stroke:"#23414b"});
  const points=Object.entries(colors).map(([key,color])=>{
    const rows=runs[key].samples;
    const d=rows.map((r,i)=>(i?"L":"M")+x(i)+" "+y(r.left_ml).toFixed(3)).join("");
    shape("path",{d:d+"V120H0Z",fill:color,opacity:".055"});
    shape("path",{d,stroke:color,"stroke-width":2,fill:"none","vector-effect":"non-scaling-stroke"});
    const dot=shape("circle",{r:4.5,fill:color,stroke:"#051721","stroke-width":2});
    return i=>{dot.setAttribute("cx",x(i));dot.setAttribute("cy",y(rows[i].left_ml));};
  });
  const line=shape("path",{stroke:"#d8f8f7","stroke-dasharray":"3 3",fill:"none"});
  return i=>{
    line.setAttribute("d","M"+x(i)+" 0V120");
    for(const mark of points)mark(i);
  };
}

export function workerTest(data,download,baseURL,setLocation){
  const dialog=$("routing"),slider=$("binding-scrub"),step=channels.lungs.step;
  const runs=data.ventilation;
  let report,cursor,index,swapped,model,pending,sample,link,revision=0;
  const play=$("binding-play");
  let feedback,animation=0,anchor;
  const short=r=>"PID "+r.pid+" · "+r.waveform.slice(0,12)+"…";
  function inform(){
    const {count,detected,identical,different,clean,passed}=report;
    text("binding-agree",identical+" of "+count+" right samples match at full precision. Left volume differs at "+different+" points.");
    text("routing-result",detected+" / "+count+" wrong sources detected");
    text("routing-clean",clean+" of "+count+" correct controls passed · 20 ms steps");
    $("routing-result").classList.toggle("alert",!passed);
  }
  function drawModel(){
    const preset=swapped?"symmetric":"obstructed";
    model?.seek(runs[preset].samples[index],preset);
    $("bound-model").dataset.preset=preset;
  }
  function paintFrame(){
    const batch=swapped?report.swapped:report.matched;
    sample=batch.trace.observations[index];
    const time=sample.requested_ms+" ms";
    slider.value=index;slider.setAttribute("aria-valuetext",time);
    text("bound-readout",sample.text);
    text("bound-value",sample.shown.value.toFixed(6));
    text("binding-time",time+" · Row "+index);
    text("left-one",runs.symmetric.samples[index].left_ml.toFixed(1)+" mL");
    text("left-four",runs.obstructed.samples[index].left_ml.toFixed(1)+" mL");
    cursor(index);drawModel();
  }
  function update(){
    paintFrame();
    const {expected,shown,passed}=(swapped?report.swapped:report.matched).results[index];
    dialog.classList.toggle("misrouted",!passed);
    text("binding-status",passed?"PASS · Correct QNX worker":"FAIL · Wrong QNX worker");
    text("binding-why",passed?"Time, right volume and both source identifiers match.":
      "Time and right volume match. The process ID and waveform hash differ.");
    text("bound-origin",(swapped?"1×":"4×")+" left resistance");
    text("binding-delivery","Displayed · "+(swapped?"1×":"4×")+" left resistance");
    text("binding-needed",short(expected));text("binding-got",short(shown));
    text("routing-expected",expected.waveform);text("routing-shown",shown.waveform);
    text("swap-worker",swapped?"Restore routing":"Swap workers");
    $("routing-link").hidden=true;
    text("copy-routing","Copy link");clearTimeout(feedback);
    link=new URL("/organ-lab",baseURL);
    link.searchParams.set("test","routing");
    link.searchParams.set("at",expected.time_ms);
    if(!swapped)link.searchParams.set("source","matched");
    ++revision;
    setLocation(link);
  }
  function setPlaying(on){
    play.querySelector("span").textContent=on?"Pause":"Play breath";
    play.querySelector("use").setAttribute("href",on?"#pause":"#play");
    play.setAttribute("aria-pressed",String(on));
  }
  function stop(){
    if(!animation)return;
    cancelAnimationFrame(animation);animation=0;
    setPlaying(false);
  }
  function tick(now){
    if(!dialog.open){stop();return;}
    const next=Math.min(report.count-1,Math.floor(Math.max(0,now-anchor)/step));
    if(index!==next){index=next;paintFrame();}
    if(next===report.count-1){stop();update();return;}
    animation=requestAnimationFrame(tick);
  }
  play.onclick=()=>{
    if(animation){stop();update();return;}
    if(index===report.count-1)index=0;
    update();setPlaying(true);
    anchor=performance.now()-index*step;
    animation=requestAnimationFrame(tick);
  };
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden && animation && dialog.open){stop();update();}
  });
  $("close-routing").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{
    stop();++revision;clearTimeout(feedback);
    setLocation(null);
  });
  $("bound-reset").onclick=()=>model?.reset();
  $("swap-worker").onclick=()=>{stop();swapped=!swapped;update();};
  slider.oninput=()=>{stop();index=Number(slider.value);paintFrame();};
  slider.onchange=update;
  $("binding-peak").onclick=()=>{stop();index=data.marks.volumeGap/step;update();};
  $("save-routing").onclick=()=>{
    if(animation){stop();update();}
    const readout={...sample,text:$("bound-readout").textContent};
    const trace={schema:"ecg-organ-observations/v1",observations:[readout]};
    download(JSON.stringify(trace,null,2)+"\n","routing.json","application/json");
  };
  $("copy-routing").onclick=async()=>{
    stop();update();
    const id=revision;
    try{
      await navigator.clipboard.writeText(link.href);
      if(id!==revision)return;
      text("copy-routing","Copied");
      feedback=setTimeout(()=>text("copy-routing","Copy link"),1800);
    }catch{
      if(id!==revision)return;
      $("routing-link").hidden=false;
      $("routing-address").value=link.href;$("routing-address").select();
    }
  };
  return (params=new URLSearchParams())=>{
    if(!report){
      report=lungRouting(data);
      cursor=leftChart(runs);
      slider.max=report.count-1;
      inform();
    }
    const ms=params.get("at"),i=Number(ms)/step;
    index=/^\d{1,4}$/.test(ms) && Number.isInteger(i) && i<report.count?i:data.marks.volumeGap/step;
    swapped=params.get("source")!=="matched";
    dialog.querySelector("details").open=false;
    dialog.showModal();dialog.scrollTop=0;
    model?.reset();update();
    if(!pending){
      pending=import("./organ-lungs.js").then(m=>m.mountLungs($("bound-model")))
        .then(renderer=>{model=renderer;drawModel();})
        .catch(()=>{text("bound-model","3D preview unavailable.");$("bound-reset").disabled=true;});
    }
  };
}
