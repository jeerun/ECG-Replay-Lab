// One unbroken walk from the synthetic signal to the irreducible failure.
// Scene changes use the measured run, never a synthesized timer result.
export const guideDuration=35000;
const chapters=[
  [0,0,"shared",24,84,1,"Follow the packet","The display holds 00279 until the server replies with 00280. A timer shares the busy handler."],
  [11750,0,"separate",24,84,1,"Give the timer a thread","Both receivers watch the same request. The second can check the pulse before the handler replies."],
  [16200,0,"separate",24,25,1,"Check normal work","At 24 ms the second receiver warns on short controls too. This experiment requires those requests to stay quiet."],
  [20650,0,"separate",36,84,1,"Tune on guest A","36 ms is the earliest recorded deadline to catch every stall with enough warning and no unwanted alerts."],
  [25100,1,"separate",36,84,1,"Test on guest B","Keep 36 ms. The same QNX binary runs on one virtual CPU. All 64 requests pass here too."],
  [29550,2,"separate",36,25,9,"Challenge the result","Repeat C. A 25 ms control stays pending for over 106 ms. Every measured deadline fires. Inspect the smallest counterexample."]
];
export const tripLayout=`
  <div class="wd-walk" hidden id="wd-walk">
    <div class="wd-guide-row">
      <button class="primary" id="wd-guide-play">Pause</button>
      <div class="wd-guide-buttons">
        <button id="wd-guide-prev" aria-label="Previous chapter">‹</button>
        <button id="wd-guide-next" aria-label="Next chapter">›</button>
      </div>
      <div class="wd-guide-heading" aria-live="polite">
        <span id="wd-guide-number"></span>
        <strong id="wd-guide-title"></strong>
      </div>
      <button id="wd-guide-exit">Exit tour</button>
    </div>
    <div id="wd-guide-details"></div>
    <div class="wd-guide-track">
      <input type="range" id="wd-guide-time" min="0" max="${guideDuration}" step="1" value="0" aria-label="Guided replay position">
      <output id="wd-guide-clock"></output>
    </div>
  </div>`;

export const scoreLayout=`
  <div class="wd-guide-score">
    <div id="wd-guide-guest"></div>
    <strong id="wd-guide-result"></strong>
    <div class="wd-score-line"><span>Receiver</span><b id="wd-guide-lane"></b></div>
    <div class="wd-score-line"><span>Deadline</span><b id="wd-guide-delay"></b></div>
    <div class="wd-score-line"><span>Timely alerts</span><b id="wd-guide-on"></b></div>
    <div class="wd-score-line"><span>Unwanted</span><b id="wd-guide-extras"></b></div>
    <div class="wd-score-blocks" id="wd-guide-bars" aria-hidden="true"></div>
  </div>`;

export function guidedReplay({begin,choose,draw,done}){
  const $=id=>document.getElementById("wd-guide-"+id);
  let index=-1,time=0,frame=0,base=0;
  const open=()=>index>=0;
  function show(value){
    time=Math.round(Math.min(guideDuration,Math.max(0,value)));
    const i=chapters.findLastIndex(([start])=>time>=start);
    const [start,guest,lane,budget,hold,run,title,text]=chapters[i];
    if(i!==index){
      index=i;
      const grade=choose(guest,lane,budget,hold,run);
      $("number").textContent=`${i+1} / ${chapters.length}`;
      $("title").textContent=title;
      $("details").textContent=text;
      $("guest").textContent=(guest===2?"Repeat C":"Guest "+grade.capture.id)+" · "+grade.capture.cpus+" vCPU";
      $("result").textContent=grade.passed+"/64 passed";
      $("result").className=grade.ok?"wd-all":"";
      $("lane").textContent=lane==="shared"?"Shared":"Separate";
      $("delay").textContent=budget+" ms";
      $("on").textContent=grade.counts.warn+"/16";
      $("extras").textContent=grade.counts.extra+"/48";
      $("bars").innerHTML=grade.results.map(r=>`<i data-ok="${r.ok}"></i>`).join("");
      $("prev").disabled=i===0;
      $("next").setAttribute("aria-label",i===chapters.length-1?"Inspect the counterexample":"Next chapter");
      $("exit").textContent=i===chapters.length-1?"See proof":"Exit tour";
    }
    const duration=(chapters[i+1]?.[0]??guideDuration)-start;
    const progress=(time-start)/duration;
    // Later chapters replay only the measured part of a new request.
    draw(i,progress,time);
    $("time").value=time;
    $("time").setAttribute("aria-valuetext",`${(time/1000).toFixed(1)} seconds. ${title}`);
    $("clock").textContent=`${(time/1000).toFixed(1)} / 35 s`;
  }
  function pause(){
    cancelAnimationFrame(frame);frame=0;$("play").textContent="Resume";
  }
  function close(proof=false){
    if(!open())return;
    pause();index=-1;done(proof);
  }
  function step(now){
    if(!frame)return;
    show(now-base);
    if(time>=guideDuration)close(true);
    else frame=requestAnimationFrame(step);
  }
  function play(){
    base=performance.now()-time;frame=requestAnimationFrame(step);$("play").textContent="Pause";
  }
  function skip(delta){
    const target=index+delta;
    if(target>=chapters.length){close(true);return;}
    show(chapters[Math.max(target,0)][0]);
    base=performance.now()-time;
  }
  $("prev").onclick=()=>skip(-1);$("next").onclick=()=>skip(1);
  $("exit").onclick=()=>close(index===chapters.length-1);
  $("time").oninput=()=>{pause();show(Number($("time").value));};
  $("play").onclick=()=>{if(frame)pause();else play();};
  document.addEventListener("visibilitychange",()=>{if(document.hidden&&open())pause();});
  window.addEventListener("pagehide",pause);
  return {open,close,pause,start(){
    if(open())return;
    begin();show(0);play();$("play").focus({preventScroll:true});
  }};
}
