import {startTour,setTourButton,tourLink} from "./lab-tour.js";

const id=name=>document.getElementById(name);
const pressed=button=>button?.getAttribute("aria-pressed")==="true";

export function replayTour({model,peak,seek,reveal}){
  const start=id("tour-start"),menu=id("study-tour");
  if(!start||!menu)return;
  const {points,first,repeat}=model;
  const opening=first??0,chosen=points[opening],worst=points[peak];
  const failed=points.reduce((n,p)=>n+Number(!p.budgetPass)+Number(!p.relativePass),0);
  const repeatNote=repeat?
    (repeat.compared_values-repeat.differing_values).toLocaleString("en-US")+" of "+
    repeat.compared_values.toLocaleString("en-US")+" values matched on a separate run.":
    "This control has no separate repeat.";
  const matches=first===null;
  const nextSample=opening<points.length-1;
  const adjacent=nextSample?opening+1:Math.max(0,opening-1);
  const difference=Math.abs(chosen.new-chosen.previous)/1e8;
  function study(){
    const range=id("theatre-range");
    const wasPlaying=pressed(id("theatre-play"));
    const previous=Math.max(0,points.findIndex(p=>p.ms===range.valueAsNumber));
    const mode=document.querySelector(".theatre-view-group [aria-pressed=true]");
    const vessels=id("theatre-vessels");
    const jump=matches?(nextSample?"back":"forward"):"first";
    const hasAtlas=!vessels.disabled;
    const steps=[
      {target:hasAtlas?vessels:".theatre-view-group",context:".theatre-pair",press:hasAtlas,
        title:"Compare the same anatomy",
        note:hasAtlas?"Select Vessels to see both artery maps. The model stays the same. The two QNX runs use different inputs.":
          "Surface, section and vessel views share a camera. The recorded values are available even while the atlas loads."},
      {target:nextSample?"#theatre-forward":"#theatre-back",context:".theatre-transport",press:points.length>1,
        title:"Read one sample at a time",
        note:"Use the arrow beside Play. Both readouts move "+Math.abs(points[adjacent].ms-chosen.ms)+" ms together. Play advances continuously."},
      {target:"#theatre-"+jump,context:".theatre-transport",press:points.length>1,
        title:matches?"Check the passing control":"Find the first warning",
        note:matches?"First failure is disabled because every sample passed. Use the arrow to return to the starting sample.":
          "Select First failure to jump to "+chosen.ms+" ms. The warning marks a software check on this replay."},
      {target:".theatre-scrub",title:matches?"Follow the two traces":"Read the failed check",
        note:(matches?"Both checks pass.":(chosen.budgetPass?"Within budget, but the new gap grew by "+difference.toFixed(8)+" U.":"The gap exceeds the budget."))+
          " Drag the clock to compare samples. Next jumps to "+worst.ms+" ms."},
      {target:"#theatre-next-source",context:".theatre-new .theatre-readout",press:true,blockLink:true,title:"Find the QNX record",
        note:"At "+worst.ms+" ms, choose the PID and line below New input. They identify the worker and output row behind this reading."},
      {target:()=>[...document.querySelectorAll("#review-native tr")].find(row=>row.textContent.includes(id("theatre-next-source").textContent))||"#review-native tr:last-child",title:"Match the original value",
        note:()=>id("theatre-next-source").textContent+" contains "+id("theatre-next-value").textContent+" U. The highlighted values come from four worker logs."},
      {target:"#theatre-ask",title:"Ask about a sample",
        note:"Ask this replay follows the selected time. Local AI works without a key. This tour sends no questions and leaves the conversation alone."},
      {target:()=>innerWidth<620?"#job-summary>div:nth-child(2)":"#job-summary",title:failed?"A repeatable failure":"All checks pass",
        note:(failed?failed+" of "+(points.length*2)+" checks failed. ":"All "+(points.length*2)+" checks passed. ")+repeatNote}
    ];
    reveal();
    startTour({subject:"Replay studio",launcher:start,steps,
      prepare(n){
        seek(n<2?opening:n===2?adjacent:n===3?opening:peak);
        if(hasAtlas){
          const view=n?vessels:mode;
          if(view&&!pressed(view))view.click();
        }
      },
      restore(reason){
        if(reason==="leave")return;
        seek(previous);
        if(mode&&!pressed(mode))mode.click();
        if(wasPlaying&&!pressed(id("theatre-play"))&&!document.hidden)id("theatre-play").click();
      },
      more:{href:tourLink("race"),label:"Try Debug C"}
    });
  }
  setTourButton(start,"Take a tour");
  id("tour-organs").href=tourLink("organs");
  id("tour-race").href=tourLink("race");
  function open(){
    if(menu.open||document.querySelector("dialog[open],#lab-guide"))return;
    menu.showModal();
  }
  start.addEventListener("click",open);
  id("tour-dismiss").addEventListener("click",()=>menu.close());
  id("tour-study").addEventListener("click",()=>{menu.close();study();});
  menu.addEventListener("click",event=>{
    if(event.target!==menu)return;
    const r=menu.getBoundingClientRect();
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)menu.close();
  });
  document.addEventListener("keydown",event=>{
    if(event.key!=="?"||event.ctrlKey||event.altKey||event.metaKey||event.isComposing||
       event.target.closest("textarea,input,select,[contenteditable]"))return;
    open();
  });
  const route=new URLSearchParams(location.search).get("tour");
  if(route==="menu"||route==="1")open();
  if(route==="studio"&&!document.querySelector("dialog[open]"))study();
}
