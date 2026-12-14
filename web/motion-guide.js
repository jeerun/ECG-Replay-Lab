// The short case and the inspector share the actual motion transactions.
// A reply can carry the expected frame number even when its sender is wrong.
import {organNames,routeFrame} from "./motion-data.js";

const $=id=>document.getElementById("mv-"+id);
const text=(id,value)=>{const e=$(id);if(e.textContent!==value)e.textContent=value;};
const amount=n=>(n/100).toFixed(2);
const arrow='<svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M2 9h13m-5-5 5 5-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function guideState(batch,frame,rejected){
  const a=batch.rejected,b=batch.retry;
  const step=frame!==routeFrame?1:rejected?2:3;
  const difference=amount(b.value-a.value);
  const rows=[a,b].map(t=>({
    name:organNames[t.via],pid:t.w.pid,value:amount(t.value),
    ratio:Math.abs(t.value)/Math.max(1,Math.abs(a.value),Math.abs(b.value)),
    result:t.accepted?"Accepted":"Rejected",line:t.trace.start.line
  }));
  const [title,description]=[
    ["Which lung will answer?","Our test deliberately sends a right lung request to the left process at frame "+routeFrame+"."],
    ["The left lung replied","The app asked for the right lung. Checking the frame alone would miss a "+difference+" mL error."],
    ["The retry reached the right lung","The app checked the sender and tried again. Both replies carry frame "+routeFrame+"."]
  ][step-1];
  return {step,title,description,rows,difference};
}

const guideLayout=`<section id="mv-guide" aria-label="Wrong reply case guide" hidden>
  <div class="mg-top">
    <strong>Case guide</strong>
    <button type="button" id="mv-run-guide"></button>
    <button type="button" id="mv-full-trace">Full trace ${arrow}</button>
  </div>
  <div id="mv-steps" role="group" aria-label="Jump to a step in the recorded test">
    ${["Request","Wrong reply","Retry"].map((v,i)=>`<button type="button" data-guide-step="${i+1}"><b>${i+1}</b>${v}</button>`).join("")}
  </div>
  <div class="mg-summary" aria-live="polite" aria-atomic="true">
    <h2 id="mv-guide-title"></h2><p id="mv-guide-text"></p>
  </div>
  <div class="mg-compare">
    <div class="mg-axis"><strong>Lung volume change</strong><span>Frame ${routeFrame}</span></div>
    ${["first","retry"].map((id,i)=>`<button type="button" class="mg-row" id="mv-g-${id}" data-guide-step="${i+2}">
      <span class="mg-name"><b id="mv-g-${id}-organ"></b><small id="mv-g-${id}-pid"></small></span>
      <span class="mg-track" aria-hidden="true"><i></i></span>
      <strong><span id="mv-g-${id}-value"></span> <small>mL</small></strong>
      <span class="mg-result" id="mv-g-${id}-result"></span>
    </button>`).join("")}
    <div class="mg-gap"><span>Difference</span><b id="mv-g-gap"></b></div>
  </div>
  <div class="mg-message">
    <div><strong>What QNX did</strong><span id="mv-g-time"></span></div>
    <p id="mv-g-message"></p>
  </div>
  <div class="mg-bottom">
    <button type="button" id="mv-g-code" aria-haspopup="dialog">Step through C</button>
    <button type="button" id="mv-g-ask" aria-haspopup="dialog">Ask Copilot</button>
    <button type="button" id="mv-g-next"><span></span> ${arrow}</button>
  </div>
</section>`;

export function mountGuide({change,run,inspect,ask}){
  const dock=$("dock");
  dock.insertAdjacentHTML("beforeend",guideLayout);
  const group=$("guide"),seek=group.querySelectorAll("[data-guide-step]");
  let step=0,source=null;
  function mode(brief){
    if(group.hidden===!brief)return;
    group.hidden=!brief;
    dock.dataset.guide=brief?"on":"off";
    if(!brief){step=0;source=null;}
  }
  const select=n=>{
    change(n);
    const button=n===-1?$("case-guide"):$("steps").children[step-1];
    button?.focus({preventScroll:true});
  };
  for(const item of seek)item.onclick=()=>select(+item.dataset.guideStep);
  $("case-guide").onclick=()=>select(0);
  $("full-trace").onclick=()=>select(-1);
  $("run-guide").onclick=run;
  $("g-next").onclick=()=>step===3?inspect("kernel"):select(step+1);
  $("g-code").onclick=()=>inspect("step");
  $("g-ask").onclick=ask;
  function paint(c){
    const {guide,batch,f,unsafe,t,walk}=c;
    mode(guide);
    if(!guide)return;
    const playing=!!walk;
    text("run-guide",playing?"Pause":c.resume?"Continue":"Replay");
    const current=f.seq!==routeFrame?1:unsafe?2:3;
    if(source!==batch||step!==current){
      const view=guideState(batch,f.seq,unsafe);
      step=view.step;source=batch;group.dataset.step=String(step);
      text("guide-title",view.title);text("guide-text",view.description);
      for(const item of seek)item.setAttribute("aria-pressed",String(+item.dataset.guideStep===step));
      for(const [i,r] of view.rows.entries()){
        const k=i?"g-retry":"g-first";
        text(k+"-organ",r.name);text(k+"-pid","Process "+r.pid);
        text(k+"-value",r.value);text(k+"-result",r.result);
        $(k).style.setProperty("--fraction",String(r.ratio));
        $(k).title="Show "+r.name.toLowerCase()+" reply at frame "+routeFrame;
      }
      text("g-gap",view.difference+" mL");
      $("g-next").setAttribute("aria-controls",step===3?"mv-proof":"mv-guide-title");
      $("g-next").setAttribute("aria-haspopup",step===3?"dialog":"false");
      $("g-time").title=step===1?"Current model frame":"Time from send to reply in the QNX kernel trace, in microseconds";
      $("g-next").firstElementChild.textContent=["See reply","See retry","See proof"][step-1];
    }
    text("g-time",step===1?"Frame "+f.seq:"Send to reply · "+(t.trace.span/1000).toFixed(3)+" µs");
    text("g-message",step===1?"QNX delivers messages to the process the app selects. Each lung runs in its own process.":
      "QNX delivered the request to process "+t.w.pid+". The app "+(t.accepted?"accepted":"rejected")+" its reply.");
  }
  return {paint,hide:()=>mode(false)};
}
